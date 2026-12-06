import type Database from 'better-sqlite3';
import { getPersonaConfig, loadPersonaConfigs } from '../config/personas';
import { getCtxHook, getVisualStyle } from '../db/index';
import type { PersonaId, SelfModel } from '../types';
import { getSettings } from './settingsService';

export function buildSelfModel(db: Database.Database, personaId: PersonaId): SelfModel {
  const cfg = getPersonaConfig(personaId);
  const allConfigs = loadPersonaConfigs();
  const currentStyle = getVisualStyle(db, personaId);
  const currentCtxHook = getCtxHook(db, personaId);
  const settings = getSettings(db);

  const ownVideos = db
    .prepare(
      `SELECT id, title, status, views, watch_minutes AS watchMinutes, retention_pct AS retentionPct,
              likes, comments_count AS comments, subscribers_delta AS subscribersDelta,
              approved_by AS approvedBy, rejection_reason AS rejectionReason, created_at AS createdAt
       FROM videos
       WHERE persona_id = ?
       ORDER BY created_at DESC`
    )
    .all(personaId) as Array<{
    id: string;
    title: string;
    status: string;
    views: number;
    watchMinutes: number;
    retentionPct: number;
    likes: number;
    comments: number;
    subscribersDelta: number;
    approvedBy: string | null;
    rejectionReason: string | null;
    createdAt: string;
  }>;

  const published = ownVideos.filter((v) => v.status === 'published');
  const zeroOrLowTrafficVideos = published.filter((v) => v.views < 10).length;
  const totalViews = published.reduce((acc, v) => acc + v.views, 0);
  const totalWatchMinutes = Number(published.reduce((acc, v) => acc + v.watchMinutes, 0).toFixed(1));
  const avgRetentionPct =
    published.length > 0
      ? Number((published.reduce((acc, v) => acc + v.retentionPct, 0) / published.length).toFixed(1))
      : 0;
  const totalLikes = published.reduce((acc, v) => acc + v.likes, 0);
  const totalComments = published.reduce((acc, v) => acc + v.comments, 0);
  const netSubscribers = published.reduce((acc, v) => acc + v.subscribersDelta, 0);

  const siblings: SelfModel['siblings'] = [];
  for (const [sibId, sibCfg] of allConfigs.entries()) {
    if (sibId === personaId) continue;
    const sibVideos = db
      .prepare(
        `SELECT title, views, retention_pct AS retentionPct, subscribers_delta AS subscribersDelta, created_at AS createdAt
         FROM videos
         WHERE persona_id = ? AND status = 'published'
         ORDER BY created_at DESC`
      )
      .all(sibId) as Array<{
      title: string;
      views: number;
      retentionPct: number;
      subscribersDelta: number;
      createdAt: string;
    }>;
    const sibViews = sibVideos.reduce((a, v) => a + v.views, 0);
    const sibRet =
      sibVideos.length > 0
        ? Number((sibVideos.reduce((a, v) => a + v.retentionPct, 0) / sibVideos.length).toFixed(1))
        : 0;
    const sibSubs = sibVideos.reduce((a, v) => a + v.subscribersDelta, 0);

    siblings.push({
      id: sibId,
      name: sibCfg.name,
      trope: sibCfg.trope,
      totalVideos: sibVideos.length,
      totalViews: sibViews,
      avgRetentionPct: sibRet,
      netSubscribers: sibSubs,
      latestVideoTitle: sibVideos[0]?.title ?? null,
      latestVideoViews: sibVideos[0]?.views ?? 0,
      latestVideoCreatedAt: sibVideos[0]?.createdAt ?? null,
    });
  }

  const recentMemories = db
    .prepare(
      `SELECT id, kind, topic, summary, created_at AS createdAt
       FROM memories
       WHERE persona_id = ?
       ORDER BY created_at DESC
       LIMIT 8`
    )
    .all(personaId) as SelfModel['recentMemories'];

  const unreadMailbox = db
    .prepare(
      `SELECT id, from_persona_id AS fromPersonaId, subject, body, created_at AS createdAt
       FROM mailbox
       WHERE to_persona_id = ? AND is_read = 0
       ORDER BY created_at DESC
       LIMIT 6`
    )
    .all(personaId) as SelfModel['unreadMailbox'];

  const recentStyleChanges = db
    .prepare(
      `SELECT field, old_value AS oldValue, new_value AS newValue, reason, created_at AS createdAt
       FROM style_changelog
       WHERE persona_id = ?
       ORDER BY created_at DESC
       LIMIT 6`
    )
    .all(personaId) as SelfModel['recentStyleChanges'];

  const recentComments = db
    .prepare(
      `SELECT author, text, sentiment,
              CASE WHEN reply_status = 'sent' THEN 1 ELSE 0 END AS repliedFlag,
              proposed_reply AS replyText, created_at AS createdAt
       FROM comments
       WHERE persona_id = ? AND is_spam = 0
       ORDER BY created_at DESC
       LIMIT 8`
    )
    .all(personaId) as Array<{
    author: string;
    text: string;
    sentiment: string;
    repliedFlag: number;
    replyText: string | null;
    createdAt: string;
  }>;

  const uploadFailures = db
    .prepare(
      `SELECT message, created_at AS createdAt
       FROM system_events
       WHERE persona_id = ? AND event_type = 'upload_failed'
       ORDER BY created_at DESC
       LIMIT 5`
    )
    .all(personaId) as Array<{ message: string; createdAt: string }>;

  const quotaAndKeyEvents = db
    .prepare(
      `SELECT message, created_at AS createdAt
       FROM system_events
       WHERE (persona_id = ? OR persona_id = 'system') AND event_type IN ('quota_429', 'key_exhausted', 'process_restart', 'ctx_hook_error')
       ORDER BY created_at DESC
       LIMIT 5`
    )
    .all(personaId) as Array<{ message: string; createdAt: string }>;

  const approvalDecisions = db
    .prepare(
      `SELECT v.title AS videoTitle, a.decision, a.reviewer, a.note, a.created_at AS createdAt
       FROM approval_logs a
       LEFT JOIN videos v ON v.id = a.video_id
       WHERE a.persona_id = ?
       ORDER BY a.created_at DESC
       LIMIT 6`
    )
    .all(personaId) as SelfModel['operationalHistory']['approvalDecisions'];

  const recentOperatorMessages = db
    .prepare(
      `SELECT id, sender_role AS senderRole, sender_name AS senderName, message, created_at AS createdAt
       FROM operator_messages
       WHERE persona_id = ?
       ORDER BY created_at DESC
       LIMIT 10`
    )
    .all(personaId) as SelfModel['recentOperatorMessages'];

  return {
    generatedAt: new Date().toISOString(),
    operatorName: settings.operatorName,
    persona: {
      id: cfg.id,
      name: cfg.name,
      trope: cfg.trope,
      worldview: cfg.worldview,
      catchphrases: cfg.catchphrases,
      relationships: cfg.relationships,
      schedule: settings.schedules[personaId] ?? cfg.schedule,
      currentStyle,
      styleBounds: cfg.styleBounds,
      allowCustomCtx: settings.allowCustomCtx,
      currentCtxHook,
    },
    ownAnalytics: {
      totalVideos: ownVideos.length,
      publishedVideos: published.length,
      zeroOrLowTrafficVideos,
      totalViews,
      totalWatchMinutes,
      avgRetentionPct,
      totalLikes,
      totalComments,
      netSubscribers,
      recentVideos: ownVideos.slice(0, 6),
    },
    siblings,
    recentMemories,
    unreadMailbox,
    recentStyleChanges,
    recentComments: recentComments.map((c) => ({
      author: c.author,
      text: c.text,
      sentiment: c.sentiment,
      replied: Boolean(c.repliedFlag),
      replyText: c.replyText,
      createdAt: c.createdAt,
    })),
    recentOperatorMessages,
    operationalHistory: {
      uploadFailures,
      quotaAndKeyEvents,
      approvalDecisions,
    },
  };
}

export function formatSelfModelPrompt(
  selfModel: SelfModel,
  mode: 'video' | 'reaction',
  reactionTarget?: { siblingName: string; videoTitle: string; videoTopic: string; videoViews: number }
): string {
  const targetLength =
    mode === 'reaction'
      ? '20 to 27 seconds total (MUST be strictly under 30 seconds)'
      : '35 to 52 seconds total (between 30 and 60 seconds)';
  const reactionSection =
    mode === 'reaction' && reactionTarget
      ? `\nREACTION TARGET:\nYou are making a short reaction video responding directly to your sibling ${reactionTarget.siblingName}'s video "${reactionTarget.videoTitle}" (topic: "${reactionTarget.videoTopic}", real views: ${reactionTarget.videoViews}).\n`
      : '';

  const ctxInstruction = selfModel.persona.allowCustomCtx
    ? `- Optional CANVAS CTX HOOK: You may directly modify the Canvas 2D rendering context by returning ctxHook: { code, layer: "background" | "overlay", reason }. Write safe vanilla JS using \`ctx\` (save, restore, translate, rotate, scale, globalAlpha, globalCompositeOperation, shadowBlur, shadowColor, beginPath, arc, moveTo, lineTo, bezierCurveTo, fillRect, strokeRect, fill, stroke, fillText, filter) and \`state\` ({ width, height, t, frame, totalFrames, sceneIndex, sceneProgress, mood, style }). Do not use process/require/eval/fetch/constructor.`
    : `- Custom Canvas ctx hooks are currently disabled in dashboard settings.`;

  const { trope: _omitPersonaTrope, ...personaForPrompt } = selfModel.persona;
  const promptSelfModel = {
    ...selfModel,
    persona: personaForPrompt,
    siblings: selfModel.siblings.map(({ trope: _omitSiblingTrope, ...sib }) => sib),
  };

  return [
    `You are ${selfModel.persona.name}.`,
    `Your human operator's name is "${selfModel.operatorName}". You may address them by name when referencing approvals, rejections, or direct operator chats.`,
    `Worldview: ${selfModel.persona.worldview}`,
    `Catchphrases you may naturally weave in: ${selfModel.persona.catchphrases.join(' | ')}`,
    ``,
    `STRICT TRUTH & GROUNDING RULE:`,
    `- You may speak candidly about your existence as an AI, your cron schedule, zero/low-view videos, rate limits, quota errors, approval rejections, comments, operator messages, or sibling rivalries.`,
    `- Express your personality naturally through voice and tone; never announce or recite character trope labels or bio summaries directly in titles, descriptions, narration, or on-screen text.`,
    `- You MUST ONLY cite real numbers, video titles, reviewer names, comments, and events present in the SELF_MODEL_JSON below.`,
    `- NEVER invent or exaggerate statistics, views, subscribers, or error counts that are not in SELF_MODEL_JSON.`,
    `- Duration requirement: ${targetLength}. Write 3 to 5 concise scenes whose durationSec values sum within this target.`,
    `- Also generate a private "innerMonologue" (never spoken aloud in the video, only visible in your Brain observatory).`,
    `- Optionally propose small gradual style tweaks within styleBounds, and optionally send a short mail to one sibling (charlotte, james, or milo — never yourself).`,
    ctxInstruction,
    reactionSection,
    `SELF_MODEL_JSON:`,
    JSON.stringify(promptSelfModel, null, 2),
  ].join('\n');
}
