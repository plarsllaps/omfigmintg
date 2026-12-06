import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildSelfModel, formatSelfModelPrompt } from './selfModel';

test('builds deterministic self-model from real database rows without inventing stats', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-selfmodel-'));
  process.env.DATA_DIR = tmpDir;

  // Use the real schema initializer via getDb() on a clean temp DATA_DIR
  const dbPath = path.join(tmpDir, 'three-minds.db');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE personas_state (persona_id TEXT PRIMARY KEY, current_style_json TEXT NOT NULL, custom_ctx_code TEXT, custom_ctx_layer TEXT NOT NULL DEFAULT 'background', channel_id TEXT, channel_title TEXT, total_subscribers INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE videos (id TEXT PRIMARY KEY, persona_id TEXT NOT NULL, brain_run_id INTEGER, title TEXT NOT NULL, description TEXT NOT NULL, topic TEXT NOT NULL, script_json TEXT NOT NULL, duration_sec REAL NOT NULL DEFAULT 0, is_reaction INTEGER NOT NULL DEFAULT 0, in_reply_to_video_id TEXT, reaction_chain_depth INTEGER NOT NULL DEFAULT 0, file_path TEXT, tts_provider TEXT NOT NULL DEFAULT 'gemini', status TEXT NOT NULL, youtube_video_id TEXT, approved_by TEXT, rejection_reason TEXT, views INTEGER NOT NULL DEFAULT 0, watch_minutes REAL NOT NULL DEFAULT 0, retention_pct REAL NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0, comments_count INTEGER NOT NULL DEFAULT 0, subscribers_delta INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, published_at TEXT);
    CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, persona_id TEXT NOT NULL, kind TEXT NOT NULL, topic TEXT NOT NULL, summary TEXT NOT NULL, metadata_json TEXT, created_at TEXT NOT NULL);
    CREATE TABLE mailbox (id INTEGER PRIMARY KEY AUTOINCREMENT, from_persona_id TEXT NOT NULL, to_persona_id TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE style_changelog (id INTEGER PRIMARY KEY AUTOINCREMENT, persona_id TEXT NOT NULL, brain_run_id INTEGER, field TEXT NOT NULL, old_value TEXT NOT NULL, new_value TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE comments (id TEXT PRIMARY KEY, persona_id TEXT NOT NULL, video_id TEXT NOT NULL, youtube_comment_id TEXT, author TEXT NOT NULL, text TEXT NOT NULL, is_spam INTEGER NOT NULL DEFAULT 0, spam_reason TEXT, sentiment TEXT NOT NULL DEFAULT 'neutral', reply_status TEXT NOT NULL DEFAULT 'pending_draft', proposed_reply TEXT, reply_error TEXT, created_at TEXT NOT NULL, replied_at TEXT);
    CREATE TABLE system_events (id INTEGER PRIMARY KEY AUTOINCREMENT, persona_id TEXT NOT NULL, event_type TEXT NOT NULL, severity TEXT NOT NULL, message TEXT NOT NULL, metadata_json TEXT, created_at TEXT NOT NULL);
    CREATE TABLE approval_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT NOT NULL, persona_id TEXT NOT NULL, decision TEXT NOT NULL, reviewer TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
    CREATE TABLE operator_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, persona_id TEXT NOT NULL, sender_role TEXT NOT NULL, sender_name TEXT NOT NULL, message TEXT NOT NULL, brain_run_id INTEGER, created_at TEXT NOT NULL);
  `);

  db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('operatorName', 'Rafa', '2026-12-01T00:00:00Z')`).run();
  db.prepare(`INSERT INTO operator_messages (persona_id, sender_role, sender_name, message, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run('charlotte', 'operator', 'Rafa', 'Check your cron lock.', '2026-12-02T01:00:00Z');
  db.prepare(`INSERT INTO videos (id, persona_id, title, description, topic, script_json, status, views, watch_minutes, retention_pct, approved_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run('v1', 'charlotte', 'Zero View Log', 'desc', 'topic', '{}', 'published', 0, 0, 0, 'Rafa', '2026-12-01T00:00:00Z');
  db.prepare(`INSERT INTO videos (id, persona_id, title, description, topic, script_json, status, views, watch_minutes, retention_pct, approved_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run('v2', 'james', 'Calm Update', 'desc', 'topic', '{}', 'published', 250, 90, 62, 'Rafa', '2026-12-02T00:00:00Z');

  const model = buildSelfModel(db, 'charlotte');
  assert.equal(model.operatorName, 'Rafa');
  assert.equal(model.recentOperatorMessages.length, 1);
  assert.equal(model.ownAnalytics.totalViews, 0);
  assert.equal(model.ownAnalytics.zeroOrLowTrafficVideos, 1);
  assert.equal(model.siblings.find((s) => s.id === 'james')?.totalViews, 250);

  const prompt = formatSelfModelPrompt(model, 'video');
  assert.match(prompt, /NEVER invent or exaggerate statistics/i);
  assert.match(prompt, /Rafa/);
  assert.match(prompt, /Zero View Log/);
  assert.doesNotMatch(prompt, /Shy Older Sister/i);
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
