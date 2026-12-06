import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildDefaultSettings, getSettings, validateAndSaveSettings } from './settingsService';

test('persists AppSettings in SQLite and rejects invalid cron, URL, and shell metacharacters', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-settings-'));
  const db = new Database(path.join(tmpDir, 'settings.db'));
  db.exec(`CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);`);

  const initial = getSettings(db);
  assert.equal(typeof initial.enableScheduler, 'boolean');
  assert.equal(initial.commentDailyReplyCap >= 0, true);

  const saved = validateAndSaveSettings(db, {
    operatorName: 'Rafa',
    enableScheduler: false,
    autoApproveUploads: true,
    allowCustomCtx: false,
    commentDailyReplyCap: 25,
    reactionCooldownHours: 3.5,
    reactionMaxChainDepth: 4,
    piperBin: '/usr/local/bin/piper',
    youtubeRedirectUri: 'https://studio.example.com/api/oauth/youtube/callback',
    schedules: {
      ...initial.schedules,
      charlotte: {
        videoCron: '15 */6 * * *',
        commentCron: '*/30 * * * *',
        reactionCron: '45 */4 * * *',
        analyticsCron: '0 2 * * *',
      },
    },
  });

  assert.equal(saved.operatorName, 'Rafa');
  assert.equal(saved.enableScheduler, false);
  assert.equal(saved.autoApproveUploads, true);
  assert.equal(saved.allowCustomCtx, false);
  assert.equal(saved.commentDailyReplyCap, 25);
  assert.equal(saved.reactionCooldownHours, 3.5);
  assert.equal(saved.reactionMaxChainDepth, 4);
  assert.equal(saved.schedules.charlotte.videoCron, '15 */6 * * *');

  const reloaded = getSettings(db);
  assert.deepEqual(reloaded, saved);

  assert.throws(() => {
    validateAndSaveSettings(db, { operatorName: '   ' });
  }, /Operator name cannot be empty/);

  assert.throws(() => {
    validateAndSaveSettings(db, {
      schedules: {
        ...saved.schedules,
        charlotte: { ...saved.schedules.charlotte, videoCron: 'not-a-cron' },
      },
    });
  }, /Invalid cron expression/);

  assert.throws(() => {
    validateAndSaveSettings(db, { youtubeRedirectUri: 'javascript:alert(1)' });
  }, /http or https/);

  assert.throws(() => {
    validateAndSaveSettings(db, { piperBin: 'piper; rm -rf /' });
  }, /Invalid piperBin/);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('buildDefaultSettings derives localhost OAuth redirect URI from PORT when APP_URL is unset', () => {
  const prevPort = process.env.PORT;
  const prevRedirect = process.env.YOUTUBE_REDIRECT_URI;
  const prevAppUrl = process.env.APP_URL;

  try {
    delete process.env.YOUTUBE_REDIRECT_URI;
    delete process.env.APP_URL;
    process.env.PORT = '3005';
    const settings = buildDefaultSettings();
    assert.equal(settings.youtubeRedirectUri, 'http://localhost:3005/api/oauth/youtube/callback');
  } finally {
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
    if (prevRedirect === undefined) delete process.env.YOUTUBE_REDIRECT_URI;
    else process.env.YOUTUBE_REDIRECT_URI = prevRedirect;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});
