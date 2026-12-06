import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { getPersonaConfig } from '../config/personas';
import { getDataDir, getCtxHook, getVisualStyle, saveCtxHook, saveVisualStyle } from '../db/index';
import type { JobStage, PersonaId, VideoRecord } from '../types';
import { validateCtxCode } from './ctxSandbox';
import { GeminiService } from './geminiClient';
import { buildSelfModel, formatSelfModelPrompt } from './selfModel';
import { getSettings } from './settingsService';
import { applyStyleProposal } from './styleBounds';
import { concatenateWavFiles, synthesizeSceneAudio } from './ttsService';
import { renderVideoMp4, type TimedScene } from './videoRenderer';

export interface GeneratePipelineResult {
  videoId: string;
  brainRunId: number;
  title: string;
  durationSec: number;
  status: VideoRecord['status'];
  ttsProvider: string;
  filePath: string;
}

export async function runVideoGenerationPipeline(params: {
  db: Database.Database;
  gemini: GeminiService;
  personaId: PersonaId;
  mode: 'video' | 'reaction';
  onProgress?: (update: { stage: JobStage; detail: string; progressPct: number }) => void;
  reactionTarget?: {
    videoId: string;
    siblingId: PersonaId;
    siblingName: string;
    videoTitle: string;
    videoTopic: string;
    videoViews: number;
    chainDepth: number;
  };
}): Promise<GeneratePipelineResult> {
  const { db, gemini, personaId, mode, reactionTarget, onProgress } = params;
  const persona = getPersonaConfig(personaId);

  onProgress?.({
    stage: 'self_model',
    detail: `Gathering ${persona.name}'s memories, analytics, mailbox, and sibling metrics...`,
    progressPct: 10,
  });

  const selfModel = buildSelfModel(db, personaId);
  const promptText = formatSelfModelPrompt(
    selfModel,
    mode,
    reactionTarget
      ? {
          siblingName: reactionTarget.siblingName,
          videoTitle: reactionTarget.videoTitle,
          videoTopic: reactionTarget.videoTopic,
          videoViews: reactionTarget.videoViews,
        }
      : undefined
  );

  const systemInstruction = `You are ${persona.name}. Return valid JSON matching the schema. Be respectful and cordial, but do not resort to flattery or empty praise. Stay strictly truthful to SELF_MODEL_JSON.`;

  onProgress?.({
    stage: 'scripting',
    detail: `Calling Gemini to write ${mode === 'reaction' ? 'reaction script' : 'episode script'} & private inner monologue...`,
    progressPct: 24,
  });

  const { brainRunId, script } = await gemini.generateStructuredScript({
    personaId,
    runKind: mode,
    systemInstruction,
    promptText,
  });

  onProgress?.({
    stage: 'evolving',
    detail: `Applying validated style evolution, Canvas ctx hooks, and saving memory for "${script.title.slice(0, 48)}"...`,
    progressPct: 40,
  });

  const settings = getSettings(db);

  // Apply gradual validated style evolution if proposed
  const currentStyle = getVisualStyle(db, personaId);
  const { nextStyle, changes } = applyStyleProposal(currentStyle, persona.styleBounds, script.styleProposal);
  if (changes.length > 0) {
    saveVisualStyle(db, personaId, nextStyle);
    const insertChange = db.prepare(
      `INSERT INTO style_changelog (persona_id, brain_run_id, field, old_value, new_value, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const now = new Date().toISOString();
    for (const diff of changes) {
      insertChange.run(personaId, brainRunId, diff.field, diff.oldValue, diff.newValue, diff.reason, now);
    }
  }

  // Apply validated Canvas ctx hook if proposed and enabled in Settings
  let activeCtxHook = getCtxHook(db, personaId);
  if (settings.allowCustomCtx && script.ctxHook && typeof script.ctxHook.code === 'string') {
    const proposedCode = script.ctxHook.code.trim();
    const proposedLayer = script.ctxHook.layer === 'overlay' ? 'overlay' : 'background';
    if (!proposedCode) {
      if (activeCtxHook.code) {
        saveCtxHook(db, personaId, null, 'background');
        db.prepare(
          `INSERT INTO style_changelog (persona_id, brain_run_id, field, old_value, new_value, reason, created_at)
           VALUES (?, ?, 'customCtxCode', ?, '(cleared)', ?, ?)`
        ).run(personaId, brainRunId, activeCtxHook.code.slice(0, 120), script.ctxHook.reason || 'Cleared ctx hook', new Date().toISOString());
        activeCtxHook = { code: null, layer: 'background' };
      }
    } else {
      const check = validateCtxCode(proposedCode);
      if (check.valid) {
        if (proposedCode !== activeCtxHook.code || proposedLayer !== activeCtxHook.layer) {
          db.prepare(
            `INSERT INTO style_changelog (persona_id, brain_run_id, field, old_value, new_value, reason, created_at)
             VALUES (?, ?, 'customCtxCode', ?, ?, ?, ?)`
          ).run(
            personaId,
            brainRunId,
            (activeCtxHook.code || '(none)').slice(0, 120),
            `[${proposedLayer}] ${proposedCode.slice(0, 120)}`,
            (script.ctxHook.reason || 'Bot mutated Canvas 2D ctx hook').slice(0, 240),
            new Date().toISOString()
          );
          saveCtxHook(db, personaId, proposedCode, proposedLayer);
          activeCtxHook = { code: proposedCode, layer: proposedLayer };
        }
      } else {
        db.prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'ctx_hook_error', 'warn', ?, ?)`
        ).run(personaId, `Rejected unsafe/invalid ctx hook: ${check.reason}`, new Date().toISOString());
      }
    }
  }

  // Record memory & mark unread mailbox read
  db.prepare(`INSERT INTO memories (persona_id, kind, topic, summary, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    personaId,
    mode === 'reaction' ? 'reaction' : 'episode',
    script.topic || script.title,
    script.summary || script.title,
    new Date().toISOString()
  );

  if (selfModel.unreadMailbox.length > 0) {
    const markRead = db.prepare(`UPDATE mailbox SET is_read = 1 WHERE id = ?`);
    for (const msg of selfModel.unreadMailbox) {
      markRead.run(msg.id);
    }
  }

  // Send optional sibling mail
  if (
    script.siblingMail &&
    script.siblingMail.toPersonaId !== personaId &&
    (['charlotte', 'james', 'milo'] as string[]).includes(script.siblingMail.toPersonaId)
  ) {
    db.prepare(
      `INSERT INTO mailbox (from_persona_id, to_persona_id, subject, body, is_read, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`
    ).run(
      personaId,
      script.siblingMail.toPersonaId,
      script.siblingMail.subject.slice(0, 120),
      script.siblingMail.body.slice(0, 600),
      new Date().toISOString()
    );
  }

  // Prepare paths inside data/videos
  const videoId = `vid-${personaId}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const videosDir = path.join(getDataDir(), 'videos');
  const tmpDir = path.join(getDataDir(), 'tmp', videoId);
  fs.mkdirSync(tmpDir, { recursive: true });

  const outMp4Path = path.join(videosDir, `${videoId}.mp4`);
  const outSrtPath = path.join(videosDir, `${videoId}.srt`);
  const mergedWavPath = path.join(tmpDir, 'voiceover.wav');

  try {
    // Synthesize TTS per scene for exact timing sync
    const timedScenes: TimedScene[] = [];
    const wavPaths: string[] = [];
    const providers = new Set<string>();
    let cursorSec = 0;

    const rawScenes = script.scenes.slice(0, 6);
    let skipGeminiTts = false;
    let loggedFallback = false;
    for (let i = 0; i < rawScenes.length; i++) {
      const s = rawScenes[i];
      const ttsPct = 45 + Math.round((i / Math.max(1, rawScenes.length)) * 20);
      onProgress?.({
        stage: 'tts',
        detail: `Synthesizing voiceover for scene ${i + 1} of ${rawScenes.length}${skipGeminiTts ? ' (using local speech fallback)' : ''}...`,
        progressPct: ttsPct,
      });
      const sceneWav = path.join(tmpDir, `scene-${i}.wav`);
      const targetDur = mode === 'reaction' ? Math.min(9, Math.max(4, s.durationSec)) : Math.min(18, Math.max(5, s.durationSec));
      const seg = await synthesizeSceneAudio({
        gemini,
        persona,
        text: s.narration,
        targetDurationSec: targetDur,
        outPath: sceneWav,
        piperBin: settings.piperBin,
        piperModel: settings.piperModel,
        skipGeminiTts,
      });
      if (seg.geminiQuotaHit) {
        skipGeminiTts = true;
      }
      if (seg.provider !== 'gemini' && !loggedFallback) {
        loggedFallback = true;
        db.prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'tts_fallback', 'warn', ?, ?)`
        ).run(
          personaId,
          `Gemini TTS fell back to ${seg.provider}: ${(seg.geminiError || 'unavailable/quota exhausted').slice(0, 180)}`,
          new Date().toISOString()
        );
      }
      wavPaths.push(seg.wavPath);
      providers.add(seg.provider);
      timedScenes.push({
        ...s,
        durationSec: seg.durationSec,
        startSec: cursorSec,
        endSec: cursorSec + seg.durationSec,
      });
      cursorSec += seg.durationSec;
    }

    // Clamp reaction videos strictly under 30s if needed
    if (mode === 'reaction' && cursorSec >= 29.5 && timedScenes.length > 0) {
      const ratio = 27.5 / cursorSec;
      let nextCursor = 0;
      for (const ts of timedScenes) {
        ts.durationSec = Number((ts.durationSec * ratio).toFixed(2));
        ts.startSec = nextCursor;
        ts.endSec = nextCursor + ts.durationSec;
        nextCursor = ts.endSec;
      }
      cursorSec = nextCursor;
    }

    onProgress?.({
      stage: 'tts',
      detail: `Merging ${wavPaths.length} scene audio tracks (${Array.from(providers).join('+')})...`,
      progressPct: 68,
    });
    await concatenateWavFiles(wavPaths, mergedWavPath);

    onProgress?.({
      stage: 'rendering',
      detail: `Rendering Canvas frames & encoding MP4 with ffmpeg...`,
      progressPct: 70,
    });

    const renderedDur = await renderVideoMp4({
      persona,
      style: nextStyle,
      title: script.title,
      scenes: timedScenes,
      audioWavPath: mergedWavPath,
      outMp4Path,
      outSrtPath,
      ctxHook: settings.allowCustomCtx ? activeCtxHook : undefined,
      onCtxError: (msg) => {
        db.prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'ctx_hook_error', 'warn', ?, ?)`
        ).run(personaId, `Runtime ctx hook error: ${msg}`, new Date().toISOString());
      },
      onRenderProgress: ({ frame, totalFrames, pct }) => {
        const mappedPct = 70 + Math.round((pct / 100) * 24);
        onProgress?.({
          stage: 'rendering',
          detail: `Rendering Canvas frames & encoding MP4 (${frame}/${totalFrames} frames · ${pct}%)...`,
          progressPct: mappedPct,
        });
      },
    });

    onProgress?.({
      stage: 'finalizing',
      detail: `Finalizing MP4, writing captions, and queuing "${script.title.slice(0, 48)}"...`,
      progressPct: 96,
    });

    const autoApprove = settings.autoApproveUploads;
    const initialStatus: VideoRecord['status'] = autoApprove ? 'approved' : 'pending_approval';
    const ttsProvider = Array.from(providers).join('+');
    const relPath = `videos/${videoId}.mp4`;

    db.prepare(
      `INSERT INTO videos (
        id, persona_id, brain_run_id, title, description, topic, script_json, duration_sec,
        is_reaction, in_reply_to_video_id, reaction_chain_depth, file_path, tts_provider,
        status, approved_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      videoId,
      personaId,
      brainRunId,
      script.title.slice(0, 140),
      script.description.slice(0, 1000),
      script.topic.slice(0, 140),
      JSON.stringify(script),
      Number(renderedDur.toFixed(2)),
      mode === 'reaction' ? 1 : 0,
      reactionTarget ? reactionTarget.videoId : null,
      reactionTarget ? reactionTarget.chainDepth + 1 : 0,
      relPath,
      ttsProvider,
      initialStatus,
      autoApprove ? 'auto-scheduler' : null,
      new Date().toISOString()
    );

    if (autoApprove) {
      db.prepare(
        `INSERT INTO approval_logs (video_id, persona_id, decision, reviewer, note, created_at)
         VALUES (?, ?, 'approved', 'auto-scheduler', 'AUTO_APPROVE_UPLOADS=true', ?)`
      ).run(videoId, personaId, new Date().toISOString());
    }

    return {
      videoId,
      brainRunId,
      title: script.title,
      durationSec: renderedDur,
      status: initialStatus,
      ttsProvider,
      filePath: relPath,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
