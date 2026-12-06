import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import cron from 'node-cron';
import { getPersonaConfig, loadPersonaConfigs } from '../config/personas';
import type { JobRecord, PersonaId } from '../types';
import { canReactToSibling } from './commentFilter';
import { GeminiService } from './geminiClient';
import { calculateBackoffMs } from './keyPool';
import { runVideoGenerationPipeline } from './pipeline';
import { getSettings } from './settingsService';
import { YouTubeService } from './youtubeService';

const WORKER_ID = `worker-${process.pid}-${crypto.randomBytes(2).toString('hex')}`;

export class JobScheduler {
  private timer: NodeJS.Timeout | null = null;
  private cronTasks: Array<ReturnType<typeof cron.schedule>> = [];
  private isTicking = false;

  constructor(
    private readonly db: Database.Database,
    private readonly gemini: GeminiService,
    private readonly youtube: YouTubeService
  ) {}

  enqueueJob(params: {
    personaId: PersonaId | 'system';
    jobType: JobRecord['jobType'];
    payload?: Record<string, unknown>;
    maxAttempts?: number;
  }): JobRecord {
    const id = `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify(params.payload ?? {});
    const maxAttempts = params.maxAttempts ?? 3;

    this.db
      .prepare(
        `INSERT INTO jobs (id, persona_id, job_type, payload_json, status, stage, stage_detail, progress_pct, result_video_id, attempts, max_attempts, next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 'queued', ?, 0, NULL, 0, ?, ?, ?, ?)`
      )
      .run(id, params.personaId, params.jobType, payloadJson, 'Queued — waiting for worker pickup...', maxAttempts, now, now, now);

    return this.db
      .prepare(
        `SELECT id, persona_id AS personaId, job_type AS jobType, payload_json AS payloadJson, status,
                stage, stage_detail AS stageDetail, progress_pct AS progressPct, result_video_id AS resultVideoId,
                attempts, max_attempts AS maxAttempts, next_run_at AS nextRunAt, locked_by AS lockedBy,
                last_error AS lastError, created_at AS createdAt, updated_at AS updatedAt
         FROM jobs WHERE id = ?`
      )
      .get(id) as JobRecord;
  }

  private updateJobProgress(
    jobId: string,
    stage: NonNullable<JobRecord['stage']>,
    detail: string,
    progressPct: number,
    resultVideoId?: string | null
  ): void {
    const clampedPct = Math.max(0, Math.min(100, Math.round(progressPct)));
    const now = new Date().toISOString();
    if (resultVideoId !== undefined) {
      this.db
        .prepare(
          `UPDATE jobs SET stage = ?, stage_detail = ?, progress_pct = ?, result_video_id = ?, updated_at = ? WHERE id = ?`
        )
        .run(stage, detail.slice(0, 300), clampedPct, resultVideoId, now, jobId);
    } else {
      this.db
        .prepare(`UPDATE jobs SET stage = ?, stage_detail = ?, progress_pct = ?, updated_at = ? WHERE id = ?`)
        .run(stage, detail.slice(0, 300), clampedPct, now, jobId);
    }
  }

  private acquireLock(lockKey: string, ttlMs = 180_000): boolean {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    this.db.prepare(`DELETE FROM job_locks WHERE expires_at < ?`).run(now.toISOString());

    try {
      this.db
        .prepare(`INSERT INTO job_locks (lock_key, locked_by, locked_at, expires_at) VALUES (?, ?, ?, ?)`)
        .run(lockKey, WORKER_ID, now.toISOString(), expiresAt);
      return true;
    } catch {
      return false;
    }
  }

  private releaseLock(lockKey: string): void {
    this.db.prepare(`DELETE FROM job_locks WHERE lock_key = ? AND locked_by = ?`).run(lockKey, WORKER_ID);
  }

  async processNextReadyJob(): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const candidate = this.db
      .prepare(
        `SELECT id, persona_id AS personaId, job_type AS jobType, payload_json AS payloadJson,
                attempts, max_attempts AS maxAttempts
         FROM jobs
         WHERE status = 'pending' AND next_run_at <= ?
         ORDER BY created_at ASC
         LIMIT 1`
      )
      .get(nowIso) as
      | {
          id: string;
          personaId: PersonaId | 'system';
          jobType: JobRecord['jobType'];
          payloadJson: string;
          attempts: number;
          maxAttempts: number;
        }
      | undefined;

    if (!candidate) return false;

    const lockKey = `${candidate.personaId}:${candidate.jobType}`;
    if (!this.acquireLock(lockKey)) {
      return false;
    }

    const startedAt = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE jobs SET status = 'running', stage = 'self_model', stage_detail = 'Starting worker execution...', progress_pct = 5, attempts = attempts + 1, locked_by = ?, updated_at = ? WHERE id = ?`
      )
      .run(WORKER_ID, startedAt, candidate.id);

    try {
      const payload = JSON.parse(candidate.payloadJson || '{}') as Record<string, unknown>;
      const completion = await this.executeJob(candidate.id, candidate.personaId, candidate.jobType, payload);

      this.db
        .prepare(
          `UPDATE jobs SET status = 'completed', stage = 'completed', stage_detail = ?, progress_pct = 100, result_video_id = COALESCE(?, result_video_id), locked_by = NULL, updated_at = ? WHERE id = ?`
        )
        .run(
          completion?.detail?.slice(0, 300) ?? 'Completed successfully.',
          completion?.resultVideoId ?? null,
          new Date().toISOString(),
          candidate.id
        );
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      let readableErr = rawMsg;
      try {
        const parsed = JSON.parse(rawMsg) as { error?: { message?: string } };
        if (parsed?.error?.message) {
          readableErr = parsed.error.message;
        }
      } catch {
        // Keep rawMsg if not JSON
      }
      const nextAttempts = candidate.attempts + 1;
      const exhausted = nextAttempts >= candidate.maxAttempts;
      const backoffMs = calculateBackoffMs(nextAttempts, 10_000, 300_000);
      const nextRunAt = new Date(Date.now() + backoffMs).toISOString();
      const waitSec = Math.round(backoffMs / 1000);

      this.db
        .prepare(
          `UPDATE jobs
           SET status = ?, stage = ?, stage_detail = ?, progress_pct = ?, locked_by = NULL, last_error = ?, next_run_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          exhausted ? 'dead_letter' : 'pending',
          exhausted ? 'failed' : 'queued',
          exhausted
            ? `Failed after ${nextAttempts} attempts: ${readableErr.slice(0, 200)}`
            : `Transient error — retrying in ~${waitSec}s (attempt ${nextAttempts}/${candidate.maxAttempts}): ${readableErr.slice(0, 180)}`,
          0,
          readableErr.slice(0, 500),
          nextRunAt,
          new Date().toISOString(),
          candidate.id
        );

      this.db
        .prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'job_error', ?, ?, ?)`
        )
        .run(
          candidate.personaId,
          exhausted ? 'error' : 'warn',
          `${candidate.jobType} failed (attempt ${nextAttempts}/${candidate.maxAttempts}): ${readableErr.slice(0, 200)}`,
          new Date().toISOString()
        );
    } finally {
      this.releaseLock(lockKey);
    }

    return true;
  }

  private async executeJob(
    jobId: string,
    personaId: PersonaId | 'system',
    jobType: JobRecord['jobType'],
    payload: Record<string, unknown>
  ): Promise<{ detail: string; resultVideoId?: string | null } | void> {
    if (personaId === 'system') return;

    if (jobType === 'generate_video') {
      const res = await runVideoGenerationPipeline({
        db: this.db,
        gemini: this.gemini,
        personaId,
        mode: 'video',
        onProgress: ({ stage, detail, progressPct }) => {
          this.updateJobProgress(jobId, stage, detail, progressPct);
        },
      });
      return {
        detail: `Episode ready: "${res.title}" (${res.durationSec.toFixed(1)}s · TTS: ${res.ttsProvider} · ${res.status})`,
        resultVideoId: res.videoId,
      };
    }

    if (jobType === 'upload_video') {
      const videoId = String(payload.videoId || '');
      if (!videoId) throw new Error('upload_video job missing videoId');
      this.updateJobProgress(jobId, 'finalizing', `Uploading ${videoId} to YouTube...`, 50, videoId);
      const up = await this.youtube.uploadApprovedVideo(videoId);
      return {
        detail: `Uploaded to YouTube (video ID: ${up.youtubeVideoId})`,
        resultVideoId: videoId,
      };
    }

    if (jobType === 'sync_analytics') {
      this.updateJobProgress(jobId, 'finalizing', 'Syncing YouTube channel & analytics snapshots...', 50);
      const res = await this.youtube.syncAnalyticsForPersona(personaId);
      if (!res.synced && res.reason) {
        this.db
          .prepare(
            `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
             VALUES (?, 'analytics_sync_skipped', 'info', ?, ?)`
          )
          .run(personaId, res.reason, new Date().toISOString());
        return { detail: res.reason };
      }
      return { detail: 'Synced YouTube Data & Analytics snapshots.' };
    }

    if (jobType === 'fetch_comments') {
      this.updateJobProgress(jobId, 'finalizing', 'Fetching YouTube comments & drafting replies...', 50);
      const res = await this.youtube.fetchAndDraftComments(personaId, this.gemini);
      return { detail: `Fetched ${res.fetched} comments, drafted ${res.drafted} replies.` };
    }

    if (jobType === 'check_reactions') {
      return await this.handleCheckReactions(jobId, personaId);
    }
  }

  private async handleCheckReactions(
    jobId: string,
    personaId: PersonaId
  ): Promise<{ detail: string; resultVideoId?: string | null }> {
    const settings = getSettings(this.db);
    const cooldownHours = settings.reactionCooldownHours;
    const maxChainDepth = settings.reactionMaxChainDepth;

    const lastReaction = this.db
      .prepare(
        `SELECT created_at AS createdAt FROM videos WHERE persona_id = ? AND is_reaction = 1 ORDER BY created_at DESC LIMIT 1`
      )
      .get(personaId) as { createdAt: string } | undefined;

    const siblingLatest = this.db
      .prepare(
        `SELECT id, persona_id AS siblingId, title, topic, views, reaction_chain_depth AS chainDepth, created_at AS createdAt
         FROM videos
         WHERE persona_id != ? AND status IN ('published', 'pending_approval', 'approved')
         ORDER BY created_at DESC
         LIMIT 3`
      )
      .all(personaId) as Array<{
      id: string;
      siblingId: PersonaId;
      title: string;
      topic: string;
      views: number;
      chainDepth: number;
      createdAt: string;
    }>;

    for (const target of siblingLatest) {
      const alreadyReacted = Boolean(
        this.db
          .prepare(`SELECT id FROM videos WHERE persona_id = ? AND in_reply_to_video_id = ?`)
          .get(personaId, target.id)
      );

      const guard = canReactToSibling({
        targetVideoId: target.id,
        targetChainDepth: target.chainDepth,
        maxChainDepth,
        alreadyReactedToTarget: alreadyReacted,
        lastReactionCreatedAt: lastReaction?.createdAt ?? null,
        cooldownHours,
      });

      if (guard.allowed) {
        const sibCfg = getPersonaConfig(target.siblingId);
        const res = await runVideoGenerationPipeline({
          db: this.db,
          gemini: this.gemini,
          personaId,
          mode: 'reaction',
          onProgress: ({ stage, detail, progressPct }) => {
            this.updateJobProgress(jobId, stage, detail, progressPct);
          },
          reactionTarget: {
            videoId: target.id,
            siblingId: target.siblingId,
            siblingName: sibCfg.name,
            videoTitle: target.title,
            videoTopic: target.topic,
            videoViews: target.views,
            chainDepth: target.chainDepth,
          },
        });
        return {
          detail: `Reaction ready: "${res.title}" (${res.durationSec.toFixed(1)}s · TTS: ${res.ttsProvider})`,
          resultVideoId: res.videoId,
        };
      }
    }

    return { detail: 'No eligible sibling videos to react to (cooldown or already reacted).' };
  }

  private registerCronTasks(): void {
    const settings = getSettings(this.db);
    if (!settings.enableScheduler) return;

    const configs = loadPersonaConfigs();
    for (const [personaId] of configs.entries()) {
      const sched = settings.schedules[personaId];
      if (!sched) continue;

      if (cron.validate(sched.videoCron)) {
        this.cronTasks.push(
          cron.schedule(sched.videoCron, () => {
            this.enqueueJob({ personaId, jobType: 'generate_video' });
          })
        );
      }
      if (cron.validate(sched.commentCron)) {
        this.cronTasks.push(
          cron.schedule(sched.commentCron, () => {
            this.enqueueJob({ personaId, jobType: 'fetch_comments' });
          })
        );
      }
      if (cron.validate(sched.reactionCron)) {
        this.cronTasks.push(
          cron.schedule(sched.reactionCron, () => {
            this.enqueueJob({ personaId, jobType: 'check_reactions' });
          })
        );
      }
      if (cron.validate(sched.analyticsCron)) {
        this.cronTasks.push(
          cron.schedule(sched.analyticsCron, () => {
            this.enqueueJob({ personaId, jobType: 'sync_analytics' });
          })
        );
      }
    }
  }

  reloadSchedules(): void {
    for (const task of this.cronTasks) {
      task.stop();
    }
    this.cronTasks = [];
    this.registerCronTasks();
  }

  start(): void {
    this.registerCronTasks();

    this.timer = setInterval(() => {
      if (this.isTicking) return;
      this.isTicking = true;
      this.processNextReadyJob()
        .catch(() => {
          // Recorded in system_events inside processNextReadyJob
        })
        .finally(() => {
          this.isTicking = false;
        });
    }, 3500);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const task of this.cronTasks) {
      task.stop();
    }
    this.cronTasks = [];
  }
}
