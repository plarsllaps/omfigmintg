import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { loadPersonaConfigs } from '../config/personas';
import { getCtxHook, getDataDir, getVisualStyle } from '../db/index';
import type { GeminiService } from '../services/geminiClient';
import type { GeminiKeyPool } from '../services/keyPool';
import type { JobScheduler } from '../services/scheduler';
import { buildSelfModel } from '../services/selfModel';
import { getSettings, validateAndSaveSettings } from '../services/settingsService';
import type { YouTubeService } from '../services/youtubeService';
import type { AppSettings, JobRecord, PersonaId } from '../types';

const VALID_PERSONAS: PersonaId[] = ['charlotte', 'james', 'milo'];

function assertPersonaId(raw: string): PersonaId {
  if (!VALID_PERSONAS.includes(raw as PersonaId)) {
    throw new Error(`Invalid personaId: ${raw}`);
  }
  return raw as PersonaId;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function registerApiRoutes(
  app: FastifyInstance,
  deps: {
    db: Database.Database;
    keyPool: GeminiKeyPool;
    gemini: GeminiService;
    youtube: YouTubeService;
    scheduler: JobScheduler;
  }
): void {
  const { db, keyPool, gemini, youtube, scheduler } = deps;

  app.get('/api/health', async () => {
    return { ok: true, service: 'three-minds', timestamp: new Date().toISOString() };
  });

  app.get('/api/overview', async () => {
    const configs = loadPersonaConfigs();
    const settings = getSettings(db);
    const personas = VALID_PERSONAS.map((id) => {
      const cfg = configs.get(id)!;
      const state = db
        .prepare(`SELECT channel_id AS channelId, channel_title AS channelTitle, total_subscribers AS totalSubscribers FROM personas_state WHERE persona_id = ?`)
        .get(id) as { channelId: string | null; channelTitle: string | null; totalSubscribers: number } | undefined;

      const stats = db
        .prepare(
          `SELECT COUNT(*) AS totalVideos,
                  SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS publishedVideos,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN views ELSE 0 END), 0) AS totalViews,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN watch_minutes ELSE 0 END), 0) AS watchMinutes,
                  COALESCE(AVG(CASE WHEN status = 'published' AND retention_pct > 0 THEN retention_pct END), 0) AS avgRetentionPct
           FROM videos WHERE persona_id = ?`
        )
        .get(id) as {
        totalVideos: number;
        publishedVideos: number;
        totalViews: number;
        watchMinutes: number;
        avgRetentionPct: number;
      };

      return {
        id: cfg.id,
        name: cfg.name,
        trope: cfg.trope,
        channelTitle: state?.channelTitle ?? cfg.name,
        totalSubscribers: state?.totalSubscribers ?? 0,
        totalVideos: stats.totalVideos,
        publishedVideos: stats.publishedVideos ?? 0,
        totalViews: stats.totalViews ?? 0,
        watchMinutes: Number((stats.watchMinutes ?? 0).toFixed(1)),
        avgRetentionPct: Number((stats.avgRetentionPct ?? 0).toFixed(1)),
        currentStyle: getVisualStyle(db, id),
        ctxHook: getCtxHook(db, id),
        schedule: settings.schedules[id],
        youtubeConfigured: youtube.getChannelTokenStatus(id),
      };
    });

    const pendingApprovals = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM videos WHERE status = 'pending_approval'`).get() as { cnt: number }
    ).cnt;
    const pendingComments = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM comments WHERE reply_status = 'pending_approval'`).get() as { cnt: number }
    ).cnt;
    const activeJobs = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM jobs WHERE status IN ('pending', 'running')`).get() as { cnt: number }
    ).cnt;

    const activeGenerationJobs = db
      .prepare(
        `SELECT id, persona_id AS personaId, job_type AS jobType, status,
                stage, stage_detail AS stageDetail, progress_pct AS progressPct,
                result_video_id AS resultVideoId, attempts, max_attempts AS maxAttempts,
                last_error AS lastError, created_at AS createdAt, updated_at AS updatedAt
         FROM jobs
         WHERE status IN ('pending', 'running') AND job_type IN ('generate_video', 'check_reactions')
         ORDER BY created_at DESC
         LIMIT 5`
      )
      .all();

    return {
      personas,
      queues: { pendingApprovals, pendingComments, activeJobs },
      activeGenerationJobs,
      keyPoolCount: keyPool.listKeyStatuses().length,
    };
  });

  app.get('/api/personas/:id/brain', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const personaId = assertPersonaId(id);
      const cfg = loadPersonaConfigs().get(personaId)!;
      const settings = getSettings(db);
      const selfModel = buildSelfModel(db, personaId);

      const brainRuns = db
        .prepare(
          `SELECT id, persona_id AS personaId, run_kind AS runKind, model, key_label AS keyLabel,
                  prompt_text AS promptText, raw_response AS rawResponse, parsed_json AS parsedJson,
                  inner_monologue AS innerMonologue, prompt_tokens AS promptTokens,
                  output_tokens AS outputTokens, latency_ms AS latencyMs, status,
                  error_message AS errorMessage, created_at AS createdAt
           FROM brain_runs
           WHERE persona_id = ?
           ORDER BY created_at DESC
           LIMIT 25`
        )
        .all(personaId);

      const memories = db
        .prepare(
          `SELECT id, kind, topic, summary, created_at AS createdAt
           FROM memories
           WHERE persona_id = ?
           ORDER BY created_at DESC
           LIMIT 30`
        )
        .all(personaId);

      const mailbox = db
        .prepare(
          `SELECT id, from_persona_id AS fromPersonaId, to_persona_id AS toPersonaId,
                  subject, body, is_read AS isRead, created_at AS createdAt
           FROM mailbox
           WHERE to_persona_id = ? OR from_persona_id = ?
           ORDER BY created_at DESC
           LIMIT 25`
        )
        .all(personaId, personaId);

      const styleChangelog = db
        .prepare(
          `SELECT id, brain_run_id AS brainRunId, field, old_value AS oldValue, new_value AS newValue,
                  reason, created_at AS createdAt
           FROM style_changelog
           WHERE persona_id = ?
           ORDER BY created_at DESC
           LIMIT 30`
        )
        .all(personaId);

      const videos = db
        .prepare(
          `SELECT id, brain_run_id AS brainRunId, title, status, duration_sec AS durationSec,
                  is_reaction AS isReaction, file_path AS filePath, tts_provider AS ttsProvider,
                  views, retention_pct AS retentionPct, created_at AS createdAt
           FROM videos
           WHERE persona_id = ?
           ORDER BY created_at DESC
           LIMIT 20`
        )
        .all(personaId);

      return {
        config: { ...cfg, schedule: settings.schedules[personaId] },
        currentStyle: getVisualStyle(db, personaId),
        currentCtxHook: getCtxHook(db, personaId),
        selfModel,
        brainRuns,
        memories,
        mailbox,
        styleChangelog,
        videos,
      };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid request' });
    }
  });

  app.get('/api/analytics', async () => {
    const configs = loadPersonaConfigs();
    const channels = VALID_PERSONAS.map((id) => {
      const cfg = configs.get(id)!;
      const state = db
        .prepare(`SELECT channel_title AS channelTitle, total_subscribers AS totalSubscribers FROM personas_state WHERE persona_id = ?`)
        .get(id) as { channelTitle: string | null; totalSubscribers: number } | undefined;

      const agg = db
        .prepare(
          `SELECT COUNT(*) AS totalVideos,
                  SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS publishedVideos,
                  SUM(CASE WHEN status = 'published' AND views < 10 THEN 1 ELSE 0 END) AS zeroTrafficVideos,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN views ELSE 0 END), 0) AS views,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN watch_minutes ELSE 0 END), 0) AS watchMinutes,
                  COALESCE(AVG(CASE WHEN status = 'published' AND retention_pct > 0 THEN retention_pct END), 0) AS avgRetentionPct,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN likes ELSE 0 END), 0) AS likes,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN comments_count ELSE 0 END), 0) AS comments,
                  COALESCE(SUM(CASE WHEN status = 'published' THEN subscribers_delta ELSE 0 END), 0) AS subscribersDelta
           FROM videos WHERE persona_id = ?`
        )
        .get(id) as Record<string, number>;

      return {
        personaId: id,
        name: cfg.name,
        trope: cfg.trope,
        accentColor: cfg.visualStyle.accentColor,
        channelTitle: state?.channelTitle ?? cfg.name,
        totalSubscribers: state?.totalSubscribers ?? 0,
        totalVideos: agg.totalVideos ?? 0,
        publishedVideos: agg.publishedVideos ?? 0,
        zeroTrafficVideos: agg.zeroTrafficVideos ?? 0,
        views: agg.views ?? 0,
        watchMinutes: Number((agg.watchMinutes ?? 0).toFixed(1)),
        avgRetentionPct: Number((agg.avgRetentionPct ?? 0).toFixed(1)),
        likes: agg.likes ?? 0,
        comments: agg.comments ?? 0,
        subscribersDelta: agg.subscribersDelta ?? 0,
      };
    });

    const timeseries = db
      .prepare(
        `SELECT persona_id AS personaId, snapshot_date AS date, views, watch_minutes AS watchMinutes,
                avg_retention_pct AS avgRetentionPct, likes, comments_count AS commentsCount,
                subscribers_delta AS subscribersDelta
         FROM analytics_snapshots
         ORDER BY snapshot_date ASC`
      )
      .all();

    const videos = db
      .prepare(
        `SELECT id, persona_id AS personaId, title, topic, duration_sec AS durationSec,
                is_reaction AS isReaction, file_path AS filePath, tts_provider AS ttsProvider,
                status, youtube_video_id AS youtubeVideoId, approved_by AS approvedBy,
                rejection_reason AS rejectionReason, views, watch_minutes AS watchMinutes,
                retention_pct AS retentionPct, likes, comments_count AS commentsCount,
                subscribers_delta AS subscribersDelta, created_at AS createdAt, published_at AS publishedAt
         FROM videos
         ORDER BY created_at DESC`
      )
      .all();

    return { channels, timeseries, videos };
  });

  app.get('/api/ops', async () => {
    const configs = loadPersonaConfigs();
    const approvalQueue = db
      .prepare(
        `SELECT id, persona_id AS personaId, title, description, topic, duration_sec AS durationSec,
                is_reaction AS isReaction, in_reply_to_video_id AS inReplyToVideoId,
                file_path AS filePath, tts_provider AS ttsProvider, status, approved_by AS approvedBy,
                rejection_reason AS rejectionReason, created_at AS createdAt
         FROM videos
         ORDER BY CASE WHEN status = 'pending_approval' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 30`
      )
      .all();

    const approvalLogs = db
      .prepare(
        `SELECT a.id, a.video_id AS videoId, v.title AS videoTitle, a.persona_id AS personaId,
                a.decision, a.reviewer, a.note, a.created_at AS createdAt
         FROM approval_logs a
         LEFT JOIN videos v ON v.id = a.video_id
         ORDER BY a.created_at DESC
         LIMIT 25`
      )
      .all();

    const commentQueue = db
      .prepare(
        `SELECT c.id, c.persona_id AS personaId, c.video_id AS videoId, v.title AS videoTitle,
                c.author, c.text, c.is_spam AS isSpam, c.spam_reason AS spamReason,
                c.sentiment, c.reply_status AS replyStatus, c.proposed_reply AS proposedReply,
                c.reply_error AS replyError, c.created_at AS createdAt, c.replied_at AS repliedAt
         FROM comments c
         LEFT JOIN videos v ON v.id = c.video_id
         ORDER BY CASE WHEN c.reply_status = 'pending_approval' THEN 0 ELSE 1 END, c.created_at DESC
         LIMIT 40`
      )
      .all();

    const jobs = db
      .prepare(
        `SELECT id, persona_id AS personaId, job_type AS jobType, payload_json AS payloadJson,
                status, stage, stage_detail AS stageDetail, progress_pct AS progressPct, result_video_id AS resultVideoId,
                attempts, max_attempts AS maxAttempts, next_run_at AS nextRunAt,
                locked_by AS lockedBy, last_error AS lastError, created_at AS createdAt, updated_at AS updatedAt
         FROM jobs
         ORDER BY created_at DESC
         LIMIT 40`
      )
      .all();

    const locks = db
      .prepare(`SELECT lock_key AS lockKey, locked_by AS lockedBy, locked_at AS lockedAt, expires_at AS expiresAt FROM job_locks`)
      .all();

    const systemEvents = db
      .prepare(
        `SELECT id, persona_id AS personaId, event_type AS eventType, severity, message, created_at AS createdAt
         FROM system_events
         ORDER BY created_at DESC
         LIMIT 40`
      )
      .all();

    const settings = getSettings(db);
    const schedules = VALID_PERSONAS.map((id) => {
      const cfg = configs.get(id)!;
      return {
        personaId: id,
        name: cfg.name,
        trope: cfg.trope,
        schedule: settings.schedules[id],
        youtube: youtube.getChannelTokenStatus(id),
      };
    });

    return {
      operatorName: settings.operatorName,
      approvalQueue,
      approvalLogs,
      commentQueue,
      keys: keyPool.listKeyStatuses(),
      jobs,
      locks,
      systemEvents,
      schedules,
      schedulerEnabled: settings.enableScheduler,
    };
  });

  app.get('/api/interactions', async () => {
    const configs = loadPersonaConfigs();
    const settings = getSettings(db);
    const nameOf = (pid: string) => configs.get(pid as PersonaId)?.name ?? pid;

    interface TimelineItem {
      id: string;
      kind: 'operator_chat' | 'mailbox' | 'reaction_video' | 'comment' | 'approval' | 'system_event';
      timestamp: string;
      personaId: string;
      actor: string;
      target: string | null;
      title: string;
      body: string;
      meta?: string;
    }

    const timeline: TimelineItem[] = [];

    const opMsgs = db
      .prepare(
        `SELECT id, persona_id AS personaId, sender_role AS senderRole, sender_name AS senderName, message, brain_run_id AS brainRunId, created_at AS createdAt
         FROM operator_messages
         ORDER BY created_at DESC
         LIMIT 120`
      )
      .all() as Array<{
      id: number;
      personaId: PersonaId;
      senderRole: 'operator' | 'persona';
      senderName: string;
      message: string;
      brainRunId: number | null;
      createdAt: string;
    }>;

    for (const m of opMsgs) {
      const botName = nameOf(m.personaId);
      timeline.push({
        id: `opmsg-${m.id}`,
        kind: 'operator_chat',
        timestamp: m.createdAt,
        personaId: m.personaId,
        actor: m.senderRole === 'operator' ? m.senderName : botName,
        target: m.senderRole === 'operator' ? botName : settings.operatorName,
        title: m.senderRole === 'operator' ? `Direct message to ${botName}` : `${botName} replied directly`,
        body: m.message,
        meta: m.brainRunId ? `Brain Run #${m.brainRunId}` : undefined,
      });
    }

    const mails = db
      .prepare(
        `SELECT id, from_persona_id AS fromId, to_persona_id AS toId, subject, body, is_read AS isRead, created_at AS createdAt
         FROM mailbox
         ORDER BY created_at DESC
         LIMIT 100`
      )
      .all() as Array<{
      id: number;
      fromId: string;
      toId: string;
      subject: string;
      body: string;
      isRead: number;
      createdAt: string;
    }>;

    for (const mail of mails) {
      timeline.push({
        id: `mail-${mail.id}`,
        kind: 'mailbox',
        timestamp: mail.createdAt,
        personaId: mail.fromId,
        actor: nameOf(mail.fromId),
        target: nameOf(mail.toId),
        title: mail.subject,
        body: mail.body,
        meta: mail.isRead ? 'Read' : 'Unread',
      });
    }

    const reactions = db
      .prepare(
        `SELECT v.id, v.persona_id AS personaId, v.title, v.topic, v.duration_sec AS durationSec, v.status,
                v.created_at AS createdAt, t.persona_id AS targetPersonaId, t.title AS targetTitle
         FROM videos v
         LEFT JOIN videos t ON t.id = v.in_reply_to_video_id
         WHERE v.is_reaction = 1
         ORDER BY v.created_at DESC
         LIMIT 50`
      )
      .all() as Array<{
      id: string;
      personaId: string;
      title: string;
      topic: string;
      durationSec: number;
      status: string;
      createdAt: string;
      targetPersonaId: string | null;
      targetTitle: string | null;
    }>;

    for (const r of reactions) {
      timeline.push({
        id: `react-${r.id}`,
        kind: 'reaction_video',
        timestamp: r.createdAt,
        personaId: r.personaId,
        actor: nameOf(r.personaId),
        target: r.targetPersonaId ? nameOf(r.targetPersonaId) : 'Sibling',
        title: `Reaction video: ${r.title}`,
        body: r.targetTitle ? `Responded to "${r.targetTitle}" (${r.topic})` : r.topic,
        meta: `${r.durationSec.toFixed(1)}s · ${r.status}`,
      });
    }

    const cmts = db
      .prepare(
        `SELECT c.id, c.persona_id AS personaId, c.author, c.text, c.sentiment, c.is_spam AS isSpam,
                c.reply_status AS replyStatus, c.proposed_reply AS proposedReply,
                c.created_at AS createdAt, c.replied_at AS repliedAt, v.title AS videoTitle
         FROM comments c
         LEFT JOIN videos v ON v.id = c.video_id
         ORDER BY c.created_at DESC
         LIMIT 80`
      )
      .all() as Array<{
      id: string;
      personaId: string;
      author: string;
      text: string;
      sentiment: string;
      isSpam: number;
      replyStatus: string;
      proposedReply: string | null;
      createdAt: string;
      repliedAt: string | null;
      videoTitle: string | null;
    }>;

    for (const c of cmts) {
      const botName = nameOf(c.personaId);
      timeline.push({
        id: `cmt-${c.id}`,
        kind: 'comment',
        timestamp: c.createdAt,
        personaId: c.personaId,
        actor: c.author,
        target: botName,
        title: c.videoTitle ? `Comment on "${c.videoTitle}"` : `Comment on ${botName}`,
        body: c.proposedReply && c.replyStatus === 'sent'
          ? `"${c.text}" → ${botName} replied: "${c.proposedReply}"`
          : c.text,
        meta: c.isSpam ? 'Spam filtered' : `${c.sentiment} · ${c.replyStatus}`,
      });
    }

    const approvals = db
      .prepare(
        `SELECT a.id, a.persona_id AS personaId, a.decision, a.reviewer, a.note, a.created_at AS createdAt, v.title AS videoTitle
         FROM approval_logs a
         LEFT JOIN videos v ON v.id = a.video_id
         ORDER BY a.created_at DESC
         LIMIT 80`
      )
      .all() as Array<{
      id: number;
      personaId: string;
      decision: string;
      reviewer: string;
      note: string | null;
      createdAt: string;
      videoTitle: string | null;
    }>;

    for (const a of approvals) {
      timeline.push({
        id: `app-${a.id}`,
        kind: 'approval',
        timestamp: a.createdAt,
        personaId: a.personaId,
        actor: a.reviewer,
        target: nameOf(a.personaId),
        title: `${a.decision.toUpperCase()}: ${a.videoTitle || 'Video'}`,
        body: a.note || `Recorded ${a.decision} decision.`,
        meta: a.decision,
      });
    }

    const events = db
      .prepare(
        `SELECT id, persona_id AS personaId, event_type AS eventType, severity, message, created_at AS createdAt
         FROM system_events
         ORDER BY created_at DESC
         LIMIT 60`
      )
      .all() as Array<{
      id: number;
      personaId: string;
      eventType: string;
      severity: string;
      message: string;
      createdAt: string;
    }>;

    for (const ev of events) {
      timeline.push({
        id: `ev-${ev.id}`,
        kind: 'system_event',
        timestamp: ev.createdAt,
        personaId: ev.personaId,
        actor: ev.personaId === 'system' ? 'System' : nameOf(ev.personaId),
        target: null,
        title: `Event: ${ev.eventType}`,
        body: ev.message,
        meta: ev.severity,
      });
    }

    timeline.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    return {
      operatorName: settings.operatorName,
      operatorMessages: opMsgs,
      timeline,
    };
  });

  app.post('/api/interactions/message', async (req, reply) => {
    const body = (req.body ?? {}) as { personaId?: string; operatorName?: string; message?: string };
    const rawMsg = String(body.message ?? '').trim();
    if (!rawMsg) {
      return reply.code(400).send({ error: 'Message cannot be empty.' });
    }
    if (rawMsg.length > 1000) {
      return reply.code(400).send({ error: 'Message exceeds 1000 character limit.' });
    }

    if (typeof body.operatorName === 'string' && body.operatorName.trim()) {
      validateAndSaveSettings(db, { operatorName: body.operatorName.trim() });
    }

    const settings = getSettings(db);
    const operatorName = settings.operatorName;

    let targets: PersonaId[];
    if (body.personaId === 'all') {
      targets = [...VALID_PERSONAS];
    } else {
      try {
        targets = [assertPersonaId(String(body.personaId || ''))];
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid personaId' });
      }
    }

    const configs = loadPersonaConfigs();
    const results: Array<{
      personaId: PersonaId;
      personaName: string;
      replyText: string | null;
      error?: string;
    }> = [];

    for (const pid of targets) {
      const cfg = configs.get(pid)!;
      const nowIso = new Date().toISOString();

      db.prepare(
        `INSERT INTO operator_messages (persona_id, sender_role, sender_name, message, brain_run_id, created_at)
         VALUES (?, 'operator', ?, ?, NULL, ?)`
      ).run(pid, operatorName, rawMsg, nowIso);

      db.prepare(
        `INSERT INTO memories (persona_id, kind, topic, summary, created_at)
         VALUES (?, 'operator_chat', ?, ?, ?)`
      ).run(pid, `Direct chat from ${operatorName}`, `${operatorName} said: "${rawMsg.slice(0, 220)}"`, nowIso);

      const selfModel = buildSelfModel(db, pid);
      const promptText = [
        `You are ${cfg.name} (${cfg.trope}).`,
        `Your human operator "${operatorName}" is speaking to you directly in the studio console.`,
        `Message from ${operatorName}: "${rawMsg}"`,
        `Respond directly to ${operatorName} in 2-4 concise sentences, strictly in character. Cite ONLY real facts from SELF_MODEL_JSON if you reference metrics or past events.`,
        `Also provide a private "innerMonologue" reflecting how you honestly feel about ${operatorName}'s message.`,
        `SELF_MODEL_JSON:\n${JSON.stringify(selfModel, null, 2)}`,
      ].join('\n\n');

      try {
        const res = await gemini.generateOperatorReply({
          personaId: pid,
          systemInstruction: `Stay strictly in character as ${cfg.name} (${cfg.trope}). Return JSON {replyText, innerMonologue}.`,
          promptText,
        });

        const replyIso = new Date().toISOString();
        db.prepare(
          `INSERT INTO operator_messages (persona_id, sender_role, sender_name, message, brain_run_id, created_at)
           VALUES (?, 'persona', ?, ?, ?, ?)`
        ).run(pid, cfg.name, res.replyText, res.brainRunId, replyIso);

        db.prepare(
          `INSERT INTO memories (persona_id, kind, topic, summary, created_at)
           VALUES (?, 'operator_chat', ?, ?, ?)`
        ).run(pid, `Replied to ${operatorName}`, `Told ${operatorName}: "${res.replyText.slice(0, 220)}"`, replyIso);

        results.push({ personaId: pid, personaName: cfg.name, replyText: res.replyText });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        results.push({ personaId: pid, personaName: cfg.name, replyText: null, error: errMsg });
      }
    }

    return { ok: true, operatorName, results };
  });

  app.get('/api/settings', async () => {
    return getSettings(db);
  });

  app.put('/api/settings', async (req, reply) => {
    try {
      const patch = (req.body ?? {}) as Partial<AppSettings>;
      const updated = validateAndSaveSettings(db, patch);
      scheduler.reloadSchedules();
      return { ok: true, settings: updated };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid settings payload' });
    }
  });

  app.post('/api/ops/videos/:id/decision', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { decision?: string; reviewer?: string; note?: string };
    const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : null;
    if (!decision) {
      return reply.code(400).send({ error: 'decision must be "approved" or "rejected"' });
    }
    const reviewer = (body.reviewer || 'operator').trim().slice(0, 60);
    const note = (body.note || '').trim().slice(0, 300) || null;

    const existing = db
      .prepare(`SELECT id, persona_id AS personaId, file_path AS filePath FROM videos WHERE id = ?`)
      .get(id) as { id: string; personaId: PersonaId; filePath: string | null } | undefined;

    if (!existing) {
      return reply.code(404).send({ error: 'Video not found' });
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE videos SET status = ?, approved_by = ?, rejection_reason = ? WHERE id = ?`
    ).run(decision, reviewer, decision === 'rejected' ? note : null, id);

    db.prepare(
      `INSERT INTO approval_logs (video_id, persona_id, decision, reviewer, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, existing.personaId, decision, reviewer, note, now);

    let uploadEnqueued = false;
    if (decision === 'approved' && existing.filePath) {
      const ytStatus = youtube.getChannelTokenStatus(existing.personaId);
      if (ytStatus.oauthClientConfigured && ytStatus.refreshTokenConfigured) {
        scheduler.enqueueJob({
          personaId: existing.personaId,
          jobType: 'upload_video',
          payload: { videoId: id },
        });
        uploadEnqueued = true;
      } else {
        db.prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'youtube_not_configured', 'info', ?, ?)`
        ).run(
          existing.personaId,
          `Video ${id} approved by ${reviewer}; YouTube upload skipped until ${ytStatus.envVarName} is configured.`,
          now
        );
      }
    }

    return { ok: true, id, decision, reviewer, uploadEnqueued };
  });

  app.post('/api/ops/comments/:id/decision', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { action?: string; replyText?: string };
    if (body.action === 'reject') {
      db.prepare(`UPDATE comments SET reply_status = 'rejected' WHERE id = ?`).run(id);
      return { ok: true, status: 'rejected' };
    }
    if (body.action === 'send') {
      try {
        const res = await youtube.sendCommentReply(id, body.replyText);
        return { ok: true, status: 'sent', ...res };
      } catch (err) {
        return reply.code(500).send({ error: err instanceof Error ? err.message : 'Failed to send reply' });
      }
    }
    if (body.action === 'redraft') {
      const row = db
        .prepare(`SELECT persona_id AS personaId, author, text FROM comments WHERE id = ?`)
        .get(id) as { personaId: PersonaId; author: string; text: string } | undefined;
      if (!row) return reply.code(404).send({ error: 'Comment not found' });
      const cfg = loadPersonaConfigs().get(row.personaId)!;
      try {
        const draft = await gemini.generateCommentReply({
          personaId: row.personaId,
          systemInstruction: `Stay in character as ${cfg.name} (${cfg.trope}).`,
          promptText: `Draft a witty, grounded 1-2 sentence reply to ${row.author}'s comment: "${row.text}".`,
        });
        db.prepare(`UPDATE comments SET proposed_reply = ?, reply_status = 'pending_approval' WHERE id = ?`).run(
          draft.replyText,
          id
        );
        return { ok: true, proposedReply: draft.replyText };
      } catch (err) {
        return reply.code(500).send({ error: err instanceof Error ? err.message : 'Gemini redraft failed' });
      }
    }
    return reply.code(400).send({ error: 'action must be send, reject, or redraft' });
  });

  app.post('/api/ops/trigger', async (req, reply) => {
    const body = (req.body ?? {}) as { personaId?: string; jobType?: string };
    try {
      const personaId = assertPersonaId(String(body.personaId || ''));
      const allowedTypes: JobRecord['jobType'][] = [
        'generate_video',
        'check_reactions',
        'fetch_comments',
        'sync_analytics',
      ];
      if (!allowedTypes.includes(body.jobType as JobRecord['jobType'])) {
        return reply.code(400).send({ error: 'Invalid jobType' });
      }
      const job = scheduler.enqueueJob({
        personaId,
        jobType: body.jobType as JobRecord['jobType'],
      });
      return { ok: true, job };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid trigger request' });
    }
  });

  app.get('/api/ops/jobs/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const job = db
      .prepare(
        `SELECT id, persona_id AS personaId, job_type AS jobType, payload_json AS payloadJson,
                status, stage, stage_detail AS stageDetail, progress_pct AS progressPct,
                result_video_id AS resultVideoId, attempts, max_attempts AS maxAttempts,
                next_run_at AS nextRunAt, locked_by AS lockedBy, last_error AS lastError,
                created_at AS createdAt, updated_at AS updatedAt
         FROM jobs WHERE id = ?`
      )
      .get(id) as JobRecord | undefined;

    if (!job) {
      return reply.code(404).send({ error: 'Job not found' });
    }

    let video: {
      id: string;
      title: string;
      status: string;
      durationSec: number;
      ttsProvider: string;
      filePath: string | null;
    } | null = null;

    if (job.resultVideoId) {
      video =
        (db
          .prepare(
            `SELECT id, title, status, duration_sec AS durationSec, tts_provider AS ttsProvider, file_path AS filePath
             FROM videos WHERE id = ?`
          )
          .get(job.resultVideoId) as typeof video) ?? null;
    }

    return { job, video };
  });

  app.get('/api/videos/:id/stream', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = db
      .prepare(`SELECT file_path AS filePath FROM videos WHERE id = ?`)
      .get(id) as { filePath: string | null } | undefined;

    if (!row?.filePath) {
      return reply.code(404).send({ error: 'No rendered MP4 available for this video entry' });
    }

    const dataDir = getDataDir();
    const videosDir = path.resolve(dataDir, 'videos');
    const resolved = path.resolve(dataDir, row.filePath);
    if (!resolved.startsWith(videosDir + path.sep) || !fs.existsSync(resolved)) {
      return reply.code(404).send({ error: 'Video file not found on disk' });
    }

    const stat = fs.statSync(resolved);
    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      const chunkSize = end - start + 1;
      reply.code(206);
      reply.header('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      reply.header('Accept-Ranges', 'bytes');
      reply.header('Content-Length', chunkSize);
      reply.header('Content-Type', 'video/mp4');
      return reply.send(fs.createReadStream(resolved, { start, end }));
    }

    reply.header('Content-Length', stat.size);
    reply.header('Content-Type', 'video/mp4');
    return reply.send(fs.createReadStream(resolved));
  });

  app.get('/api/oauth/youtube/url', async (req, reply) => {
    const query = req.query as { personaId?: string; redirectUri?: string };
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    try {
      const personaId = assertPersonaId(String(query.personaId || ''));
      const { url, redirectUri } = youtube.buildOAuthConsentUrl(personaId, query.redirectUri, reqHost);
      return { ok: true, url, redirectUri };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'OAuth config error';
      return reply.code(400).send({
        error: message,
        setupRequired: !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET,
        callbackPath: '/api/oauth/youtube/callback',
      });
    }
  });

  app.get('/api/oauth/youtube/start', async (req, reply) => {
    const query = req.query as { personaId?: string; redirectUri?: string };
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    try {
      const personaId = assertPersonaId(String(query.personaId || ''));
      const { url } = youtube.buildOAuthConsentUrl(personaId, query.redirectUri, reqHost);
      return reply.redirect(url);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'OAuth config error' });
    }
  });

  const handleOAuthCallback = async (
    req: { query: unknown },
    reply: { code: (n: number) => typeof reply; type: (t: string) => typeof reply; send: (b: unknown) => unknown }
  ) => {
    const query = (req.query ?? {}) as { code?: string; state?: string; error?: string };
    const renderPopupPage = (payload: Record<string, unknown>, heading: string, detail: string) => {
      const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
      return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>YouTube OAuth2 — Three Minds</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 32px; background: #020617; color: #f1f5f9; }
      .card { max-width: 440px; margin: 40px auto; background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 24px; }
      h1 { font-size: 16px; margin: 0 0 8px; color: #f8fafc; }
      p { font-size: 13px; color: #94a3b8; line-height: 1.5; margin: 0 0 16px; }
      a { color: #f8fafc; font-size: 13px; font-weight: 600; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapeHtml(heading)}</h1>
      <p>${escapeHtml(detail)}</p>
      <a href="/">Return to Three Minds Studio</a>
    </div>
    <script>
      (function () {
        var payload = ${serialized};
        if (window.opener && typeof window.opener.postMessage === 'function') {
          window.opener.postMessage(payload, '*');
          setTimeout(function () { window.close(); }, 300);
        }
      })();
    </script>
  </body>
</html>`;
    };

    if (query.error) {
      return reply
        .code(400)
        .type('text/html')
        .send(
          renderPopupPage(
            { type: 'YOUTUBE_OAUTH_ERROR', error: `Google OAuth denied: ${query.error}` },
            'Authorization Cancelled',
            `Google returned: ${query.error}. You can close this window.`
          )
        );
    }

    if (!query.code || !query.state) {
      return reply
        .code(400)
        .type('text/html')
        .send(
          renderPopupPage(
            { type: 'YOUTUBE_OAUTH_ERROR', error: 'Missing authorization code or state.' },
            'Invalid OAuth Callback',
            'Missing authorization code or state parameter.'
          )
        );
    }

    try {
      const completed = await youtube.completeOAuthCallback({
        code: query.code,
        state: query.state,
      });
      return reply
        .type('text/html')
        .send(
          renderPopupPage(
            {
              type: 'YOUTUBE_OAUTH_SUCCESS',
              personaId: completed.personaId,
              personaName: completed.personaName,
              channelTitle: completed.channelTitle,
            },
            `Connected ${completed.personaName}`,
            `Saved YouTube OAuth2 refresh token${completed.channelTitle ? ` for "${completed.channelTitle}"` : ''} into SQLite. This window will close automatically.`
          )
        );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth callback error';
      return reply
        .code(500)
        .type('text/html')
        .send(renderPopupPage({ type: 'YOUTUBE_OAUTH_ERROR', error: msg }, 'YouTube OAuth Error', msg));
    }
  };

  app.get('/api/oauth/youtube/callback', handleOAuthCallback);
  app.get('/api/oauth/youtube/callback/', handleOAuthCallback);

  app.post('/api/oauth/youtube/refresh', async (req, reply) => {
    const body = (req.body ?? {}) as { personaId?: string };
    try {
      const personaId = assertPersonaId(String(body.personaId || ''));
      const status = await youtube.refreshChannelToken(personaId);
      return { ok: true, status };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token refresh failed';
      return reply.code(400).send({ error: msg });
    }
  });

  app.delete('/api/oauth/youtube/:personaId', async (req, reply) => {
    const { personaId: rawId } = req.params as { personaId: string };
    try {
      const personaId = assertPersonaId(rawId);
      const status = youtube.clearChannelRefreshToken(personaId);
      return { ok: true, status };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Disconnect failed' });
    }
  });
}
