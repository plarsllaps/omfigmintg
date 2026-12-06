import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { loadPersonaConfigs } from '../config/personas';
import type { PersonaId, VisualStyle } from '../types';

let dbInstance: Database.Database | null = null;

export function getDataDir(): string {
  const dir = path.resolve(process.cwd(), process.env.DATA_DIR || './data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const videosDir = path.join(dir, 'videos');
  if (!fs.existsSync(videosDir)) {
    fs.mkdirSync(videosDir, { recursive: true });
  }
  return dir;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  const dataDir = getDataDir();
  const dbPath = path.join(dataDir, 'three-minds.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  initSchema(db);
  seedInitialStateIfEmpty(db);
  recoverInterruptedJobs(db);
  dbInstance = db;
  return db;
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS personas_state (
      persona_id TEXT PRIMARY KEY,
      current_style_json TEXT NOT NULL,
      custom_ctx_code TEXT,
      custom_ctx_layer TEXT NOT NULL DEFAULT 'background',
      channel_id TEXT,
      channel_title TEXT,
      total_subscribers INTEGER NOT NULL DEFAULT 0,
      youtube_refresh_token TEXT,
      youtube_token_scope TEXT,
      youtube_connected_at TEXT,
      youtube_last_refreshed_at TEXT,
      youtube_last_error TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brain_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      run_kind TEXT NOT NULL,
      model TEXT NOT NULL,
      key_label TEXT NOT NULL,
      prompt_text TEXT NOT NULL,
      raw_response TEXT NOT NULL,
      parsed_json TEXT,
      inner_monologue TEXT,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      topic TEXT NOT NULL,
      summary TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mailbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_persona_id TEXT NOT NULL,
      to_persona_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS style_changelog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      brain_run_id INTEGER,
      field TEXT NOT NULL,
      old_value TEXT NOT NULL,
      new_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      persona_id TEXT NOT NULL,
      brain_run_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      topic TEXT NOT NULL,
      script_json TEXT NOT NULL,
      duration_sec REAL NOT NULL DEFAULT 0,
      is_reaction INTEGER NOT NULL DEFAULT 0,
      in_reply_to_video_id TEXT,
      reaction_chain_depth INTEGER NOT NULL DEFAULT 0,
      file_path TEXT,
      tts_provider TEXT NOT NULL DEFAULT 'gemini',
      status TEXT NOT NULL,
      youtube_video_id TEXT,
      approved_by TEXT,
      rejection_reason TEXT,
      views INTEGER NOT NULL DEFAULT 0,
      watch_minutes REAL NOT NULL DEFAULT 0,
      retention_pct REAL NOT NULL DEFAULT 0,
      likes INTEGER NOT NULL DEFAULT 0,
      comments_count INTEGER NOT NULL DEFAULT 0,
      subscribers_delta INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      published_at TEXT
    );

    CREATE TABLE IF NOT EXISTS approval_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      video_id TEXT NOT NULL,
      persona_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      snapshot_date TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      watch_minutes REAL NOT NULL DEFAULT 0,
      avg_retention_pct REAL NOT NULL DEFAULT 0,
      likes INTEGER NOT NULL DEFAULT 0,
      comments_count INTEGER NOT NULL DEFAULT 0,
      subscribers_delta INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(persona_id, snapshot_date)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      persona_id TEXT NOT NULL,
      video_id TEXT NOT NULL,
      youtube_comment_id TEXT,
      author TEXT NOT NULL,
      text TEXT NOT NULL,
      is_spam INTEGER NOT NULL DEFAULT 0,
      spam_reason TEXT,
      sentiment TEXT NOT NULL DEFAULT 'neutral',
      reply_status TEXT NOT NULL DEFAULT 'pending_draft',
      proposed_reply TEXT,
      reply_error TEXT,
      created_at TEXT NOT NULL,
      replied_at TEXT
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      key_hash TEXT PRIMARY KEY,
      key_label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      cooldown_until TEXT,
      requests_count INTEGER NOT NULL DEFAULT 0,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      last_used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      persona_id TEXT NOT NULL,
      job_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      stage TEXT NOT NULL DEFAULT 'queued',
      stage_detail TEXT,
      progress_pct INTEGER NOT NULL DEFAULT 0,
      result_video_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_run_at TEXT NOT NULL,
      locked_by TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS job_locks (
      lock_key TEXT PRIMARY KEY,
      locked_by TEXT NOT NULL,
      locked_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operator_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      brain_run_id INTEGER,
      created_at TEXT NOT NULL
    );
  `);

  const cols = db.prepare(`PRAGMA table_info(personas_state)`).all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('custom_ctx_code')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN custom_ctx_code TEXT;`);
  }
  if (!colNames.has('custom_ctx_layer')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN custom_ctx_layer TEXT NOT NULL DEFAULT 'background';`);
  }
  if (!colNames.has('youtube_refresh_token')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN youtube_refresh_token TEXT;`);
  }
  if (!colNames.has('youtube_token_scope')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN youtube_token_scope TEXT;`);
  }
  if (!colNames.has('youtube_connected_at')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN youtube_connected_at TEXT;`);
  }
  if (!colNames.has('youtube_last_refreshed_at')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN youtube_last_refreshed_at TEXT;`);
  }
  if (!colNames.has('youtube_last_error')) {
    db.exec(`ALTER TABLE personas_state ADD COLUMN youtube_last_error TEXT;`);
  }

  const jobCols = db.prepare(`PRAGMA table_info(jobs)`).all() as Array<{ name: string }>;
  const jobColNames = new Set(jobCols.map((c) => c.name));
  if (!jobColNames.has('stage')) {
    db.exec(`ALTER TABLE jobs ADD COLUMN stage TEXT NOT NULL DEFAULT 'queued';`);
  }
  if (!jobColNames.has('stage_detail')) {
    db.exec(`ALTER TABLE jobs ADD COLUMN stage_detail TEXT;`);
  }
  if (!jobColNames.has('progress_pct')) {
    db.exec(`ALTER TABLE jobs ADD COLUMN progress_pct INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!jobColNames.has('result_video_id')) {
    db.exec(`ALTER TABLE jobs ADD COLUMN result_video_id TEXT;`);
  }
  db.exec(`
    UPDATE jobs SET stage = 'completed', progress_pct = 100 WHERE status = 'completed' AND (stage IS NULL OR stage = 'queued' OR progress_pct < 100);
    UPDATE jobs SET stage = 'failed' WHERE status IN ('failed', 'dead_letter') AND (stage IS NULL OR stage = 'queued');
  `);
}

function recoverInterruptedJobs(db: Database.Database): void {
  const now = new Date().toISOString();
  const running = db.prepare(`SELECT id, persona_id, job_type FROM jobs WHERE status = 'running'`).all() as Array<{
    id: string;
    persona_id: string;
    job_type: string;
  }>;

  if (running.length > 0) {
    db.prepare(`UPDATE jobs SET status = 'pending', locked_by = NULL, updated_at = ? WHERE status = 'running'`).run(now);
    const insertEvent = db.prepare(
      `INSERT INTO system_events (persona_id, event_type, severity, message, created_at) VALUES (?, 'process_restart', 'warn', ?, ?)`
    );
    for (const job of running) {
      insertEvent.run(
        job.persona_id,
        `Recovered interrupted ${job.job_type} job (${job.id}) after server restart.`,
        now
      );
    }
  }
  db.prepare(`DELETE FROM job_locks WHERE expires_at < ?`).run(now);
}

function seedInitialStateIfEmpty(db: Database.Database): void {
  const configs = loadPersonaConfigs();
  const nowIso = new Date().toISOString();

  // Remove any legacy persona state rows if upgrading an existing database
  db.prepare(`DELETE FROM personas_state WHERE persona_id NOT IN ('charlotte', 'james', 'milo')`).run();

  const upsertPersona = db.prepare(`
    INSERT OR IGNORE INTO personas_state (persona_id, current_style_json, custom_ctx_code, custom_ctx_layer, channel_id, channel_title, total_subscribers, updated_at)
    VALUES (?, ?, NULL, 'background', NULL, ?, 0, ?)
  `);

  for (const [id, cfg] of configs.entries()) {
    upsertPersona.run(id, JSON.stringify(cfg.visualStyle), cfg.name, nowIso);
  }
}

export function getVisualStyle(db: Database.Database, personaId: PersonaId): VisualStyle {
  const row = db.prepare(`SELECT current_style_json FROM personas_state WHERE persona_id = ?`).get(personaId) as
    | { current_style_json: string }
    | undefined;
  if (row) {
    return JSON.parse(row.current_style_json) as VisualStyle;
  }
  return loadPersonaConfigs().get(personaId)!.visualStyle;
}

export function saveVisualStyle(db: Database.Database, personaId: PersonaId, style: VisualStyle): void {
  db.prepare(`UPDATE personas_state SET current_style_json = ?, updated_at = ? WHERE persona_id = ?`).run(
    JSON.stringify(style),
    new Date().toISOString(),
    personaId
  );
}

export function getCtxHook(
  db: Database.Database,
  personaId: PersonaId
): { code: string | null; layer: 'background' | 'overlay' } {
  const row = db
    .prepare(`SELECT custom_ctx_code AS code, custom_ctx_layer AS layer FROM personas_state WHERE persona_id = ?`)
    .get(personaId) as { code: string | null; layer: string | null } | undefined;
  return {
    code: row?.code ?? null,
    layer: row?.layer === 'overlay' ? 'overlay' : 'background',
  };
}

export function saveCtxHook(
  db: Database.Database,
  personaId: PersonaId,
  code: string | null,
  layer: 'background' | 'overlay'
): void {
  db.prepare(
    `UPDATE personas_state SET custom_ctx_code = ?, custom_ctx_layer = ?, updated_at = ? WHERE persona_id = ?`
  ).run(code, layer, new Date().toISOString(), personaId);
}
