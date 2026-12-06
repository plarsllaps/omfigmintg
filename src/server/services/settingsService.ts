import type Database from 'better-sqlite3';
import cron from 'node-cron';
import { loadPersonaConfigs } from '../config/personas';
import type { AppSettings, PersonaId, PersonaSchedule } from '../types';

const VALID_PERSONAS: PersonaId[] = ['charlotte', 'james', 'milo'];

function resolveDefaultRedirectUri(): string {
  if (process.env.YOUTUBE_REDIRECT_URI) {
    return process.env.YOUTUBE_REDIRECT_URI;
  }
  const appUrl = process.env.APP_URL;
  if (appUrl && appUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(appUrl)) {
    return `${appUrl.replace(/\/+$/, '')}/api/oauth/youtube/callback`;
  }
  const parsedPort = Number(process.env.PORT || 3000);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
  return `http://localhost:${port}/api/oauth/youtube/callback`;
}

export function buildDefaultSettings(): AppSettings {
  const configs = loadPersonaConfigs();
  const schedules: Record<PersonaId, PersonaSchedule> = {
    charlotte: { ...configs.get('charlotte')!.schedule },
    james: { ...configs.get('james')!.schedule },
    milo: { ...configs.get('milo')!.schedule },
  };

  return {
    operatorName: process.env.OPERATOR_NAME || 'Operator',
    enableScheduler: process.env.ENABLE_SCHEDULER !== 'false',
    autoApproveUploads: process.env.AUTO_APPROVE_UPLOADS === 'true',
    autoReplyComments: process.env.AUTO_REPLY_COMMENTS === 'true',
    allowCustomCtx: process.env.ALLOW_CUSTOM_CTX !== 'false',
    commentDailyReplyCap: Math.max(0, Math.min(200, Number(process.env.COMMENT_DAILY_REPLY_CAP ?? 10) || 10)),
    reactionCooldownHours: Math.max(0.5, Math.min(168, Number(process.env.REACTION_COOLDOWN_HOURS ?? 6) || 6)),
    reactionMaxChainDepth: Math.max(1, Math.min(10, Number(process.env.REACTION_MAX_CHAIN_DEPTH ?? 2) || 2)),
    piperBin: process.env.PIPER_BIN || 'piper',
    piperModel: process.env.PIPER_MODEL || './models/en_US-lessac-medium.onnx',
    youtubeRedirectUri: resolveDefaultRedirectUri(),
    schedules,
  };
}

export function getSettings(db: Database.Database): AppSettings {
  const defaults = buildDefaultSettings();
  const rows = db.prepare(`SELECT key, value FROM app_settings`).all() as Array<{ key: string; value: string }>;
  if (rows.length === 0) return defaults;

  const map = new Map(rows.map((r) => [r.key, r.value]));
  const parseBool = (k: string, fallback: boolean) =>
    map.has(k) ? map.get(k) === 'true' : fallback;
  const parseNum = (k: string, fallback: number, min: number, max: number) => {
    if (!map.has(k)) return fallback;
    const n = Number(map.get(k));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };

  let schedules = defaults.schedules;
  if (map.has('schedules')) {
    try {
      const parsed = JSON.parse(map.get('schedules')!) as Partial<Record<PersonaId, PersonaSchedule>>;
      schedules = {
        charlotte: parsed.charlotte ?? defaults.schedules.charlotte,
        james: parsed.james ?? defaults.schedules.james,
        milo: parsed.milo ?? defaults.schedules.milo,
      };
    } catch {
      schedules = defaults.schedules;
    }
  }

  return {
    operatorName: map.get('operatorName') || defaults.operatorName,
    enableScheduler: parseBool('enableScheduler', defaults.enableScheduler),
    autoApproveUploads: parseBool('autoApproveUploads', defaults.autoApproveUploads),
    autoReplyComments: parseBool('autoReplyComments', defaults.autoReplyComments),
    allowCustomCtx: parseBool('allowCustomCtx', defaults.allowCustomCtx),
    commentDailyReplyCap: Math.round(parseNum('commentDailyReplyCap', defaults.commentDailyReplyCap, 0, 200)),
    reactionCooldownHours: parseNum('reactionCooldownHours', defaults.reactionCooldownHours, 0.5, 168),
    reactionMaxChainDepth: Math.round(parseNum('reactionMaxChainDepth', defaults.reactionMaxChainDepth, 1, 10)),
    piperBin: map.get('piperBin') ?? defaults.piperBin,
    piperModel: map.get('piperModel') ?? defaults.piperModel,
    youtubeRedirectUri: map.get('youtubeRedirectUri') ?? defaults.youtubeRedirectUri,
    schedules,
  };
}

export function validateAndSaveSettings(db: Database.Database, patch: Partial<AppSettings>): AppSettings {
  const current = getSettings(db);
  const next: AppSettings = { ...current, schedules: { ...current.schedules } };

  if (typeof patch.operatorName === 'string') {
    const cleanName = patch.operatorName.replace(/[\r\n\t]/g, ' ').trim();
    if (!cleanName) {
      throw new Error('Operator name cannot be empty');
    }
    next.operatorName = cleanName.slice(0, 50);
  }
  if (typeof patch.enableScheduler === 'boolean') next.enableScheduler = patch.enableScheduler;
  if (typeof patch.autoApproveUploads === 'boolean') next.autoApproveUploads = patch.autoApproveUploads;
  if (typeof patch.autoReplyComments === 'boolean') next.autoReplyComments = patch.autoReplyComments;
  if (typeof patch.allowCustomCtx === 'boolean') next.allowCustomCtx = patch.allowCustomCtx;

  if (typeof patch.commentDailyReplyCap === 'number' && Number.isFinite(patch.commentDailyReplyCap)) {
    next.commentDailyReplyCap = Math.max(0, Math.min(200, Math.round(patch.commentDailyReplyCap)));
  }
  if (typeof patch.reactionCooldownHours === 'number' && Number.isFinite(patch.reactionCooldownHours)) {
    next.reactionCooldownHours = Math.max(0.5, Math.min(168, Number(patch.reactionCooldownHours.toFixed(1))));
  }
  if (typeof patch.reactionMaxChainDepth === 'number' && Number.isFinite(patch.reactionMaxChainDepth)) {
    next.reactionMaxChainDepth = Math.max(1, Math.min(10, Math.round(patch.reactionMaxChainDepth)));
  }

  if (typeof patch.piperBin === 'string') {
    const cleanBin = patch.piperBin.trim();
    if (!cleanBin || /[;&|`$<>]/.test(cleanBin)) {
      throw new Error('Invalid piperBin path');
    }
    next.piperBin = cleanBin.slice(0, 180);
  }
  if (typeof patch.piperModel === 'string') {
    const cleanModel = patch.piperModel.trim();
    if (/[;&|`$<>]/.test(cleanModel)) {
      throw new Error('Invalid piperModel path');
    }
    next.piperModel = cleanModel.slice(0, 260);
  }
  if (typeof patch.youtubeRedirectUri === 'string') {
    const rawUrl = patch.youtubeRedirectUri.trim();
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('youtubeRedirectUri must use http or https');
    }
    next.youtubeRedirectUri = rawUrl.slice(0, 300);
  }

  if (patch.schedules) {
    for (const pid of VALID_PERSONAS) {
      const incoming = patch.schedules[pid];
      if (!incoming) continue;
      for (const field of ['videoCron', 'commentCron', 'reactionCron', 'analyticsCron'] as const) {
        const expr = String(incoming[field] ?? '').trim();
        if (!cron.validate(expr)) {
          throw new Error(`Invalid cron expression for ${pid}.${field}: "${expr}"`);
        }
      }
      next.schedules[pid] = {
        videoCron: incoming.videoCron.trim(),
        commentCron: incoming.commentCron.trim(),
        reactionCron: incoming.reactionCron.trim(),
        analyticsCron: incoming.analyticsCron.trim(),
      };
    }
  }

  const upsert = db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  const now = new Date().toISOString();

  const entries: Array<[string, string]> = [
    ['operatorName', next.operatorName],
    ['enableScheduler', String(next.enableScheduler)],
    ['autoApproveUploads', String(next.autoApproveUploads)],
    ['autoReplyComments', String(next.autoReplyComments)],
    ['allowCustomCtx', String(next.allowCustomCtx)],
    ['commentDailyReplyCap', String(next.commentDailyReplyCap)],
    ['reactionCooldownHours', String(next.reactionCooldownHours)],
    ['reactionMaxChainDepth', String(next.reactionMaxChainDepth)],
    ['piperBin', next.piperBin],
    ['piperModel', next.piperModel],
    ['youtubeRedirectUri', next.youtubeRedirectUri],
    ['schedules', JSON.stringify(next.schedules)],
  ];

  const tx = db.transaction(() => {
    for (const [k, v] of entries) {
      upsert.run(k, v, now);
    }
  });
  tx();

  return next;
}
