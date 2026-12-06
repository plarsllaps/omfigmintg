import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { YouTubeService } from './youtubeService';

function setupTestDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-yt-'));
  const db = new Database(path.join(tmpDir, 'yt.db'));
  db.exec(`
    CREATE TABLE personas_state (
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
    CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE system_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      persona_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const now = new Date().toISOString();
  for (const pid of ['charlotte', 'james', 'milo']) {
    db.prepare(`INSERT INTO personas_state (persona_id, current_style_json, updated_at) VALUES (?, '{}', ?)`).run(
      pid,
      now
    );
  }
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('saves, isolates, clears, and prioritizes per-channel OAuth2 refresh tokens in SQLite', () => {
  const { db, cleanup } = setupTestDb();
  const prevClientId = process.env.YOUTUBE_CLIENT_ID;
  const prevClientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const prevCharlotteEnv = process.env.YOUTUBE_REFRESH_TOKEN_CHARLOTTE;

  try {
    process.env.YOUTUBE_CLIENT_ID = 'test-client-id';
    process.env.YOUTUBE_CLIENT_SECRET = 'test-client-secret';
    delete process.env.YOUTUBE_REFRESH_TOKEN_CHARLOTTE;

    const yt = new YouTubeService(db);

    assert.equal(yt.getChannelTokenStatus('charlotte').refreshTokenConfigured, false);
    assert.equal(yt.getChannelTokenStatus('charlotte').tokenSource, 'none');

    // Env fallback works when DB has no token
    process.env.YOUTUBE_REFRESH_TOKEN_CHARLOTTE = 'env-token-charlotte';
    assert.equal(yt.getStoredRefreshToken('charlotte').source, 'env');
    assert.equal(yt.getChannelTokenStatus('charlotte').tokenSource, 'env');

    // Saving DB OAuth2 token overrides env and stays isolated to that single persona
    yt.saveChannelRefreshToken('charlotte', 'db-refresh-token-123', 'youtube.upload');
    assert.equal(yt.getStoredRefreshToken('charlotte').token, 'db-refresh-token-123');
    assert.equal(yt.getStoredRefreshToken('charlotte').source, 'oauth_db');
    assert.equal(yt.getChannelTokenStatus('james').refreshTokenConfigured, false);
    assert.equal(yt.getChannelTokenStatus('milo').refreshTokenConfigured, false);

    // Clearing DB token removes only that persona's saved DB token
    yt.clearChannelRefreshToken('charlotte');
    assert.equal(yt.getStoredRefreshToken('charlotte').source, 'env');
    delete process.env.YOUTUBE_REFRESH_TOKEN_CHARLOTTE;
    assert.equal(yt.getChannelTokenStatus('charlotte').refreshTokenConfigured, false);
  } finally {
    if (prevClientId !== undefined) process.env.YOUTUBE_CLIENT_ID = prevClientId;
    else delete process.env.YOUTUBE_CLIENT_ID;
    if (prevClientSecret !== undefined) process.env.YOUTUBE_CLIENT_SECRET = prevClientSecret;
    else delete process.env.YOUTUBE_CLIENT_SECRET;
    if (prevCharlotteEnv !== undefined) process.env.YOUTUBE_REFRESH_TOKEN_CHARLOTTE = prevCharlotteEnv;
    else delete process.env.YOUTUBE_REFRESH_TOKEN_CHARLOTTE;
    cleanup();
  }
});

test('validates OAuth redirect URIs and completes popup callback + individual token refresh', async () => {
  const { db, cleanup } = setupTestDb();
  const prevClientId = process.env.YOUTUBE_CLIENT_ID;
  const prevClientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const prevFetch = globalThis.fetch;

  try {
    process.env.YOUTUBE_CLIENT_ID = 'test-client-id';
    process.env.YOUTUBE_CLIENT_SECRET = 'test-client-secret';
    const yt = new YouTubeService(db);

    assert.throws(() => {
      yt.validateOAuthRedirectUri('https://evil.example.com/api/oauth/youtube/callback');
    }, /Untrusted OAuth redirect host/);

    assert.throws(() => {
      yt.validateOAuthRedirectUri('http://localhost:3000/wrong-path');
    }, /\/api\/oauth\/youtube\/callback/);

    const validUri = yt.validateOAuthRedirectUri('https://my-app-xyz.us-east1.run.app/api/oauth/youtube/callback/');
    assert.equal(validUri, 'https://my-app-xyz.us-east1.run.app/api/oauth/youtube/callback');

    const lanUri = yt.validateOAuthRedirectUri('http://10.0.0.155:3002/api/oauth/youtube/callback');
    assert.equal(lanUri, 'http://10.0.0.155:3002/api/oauth/youtube/callback');

    const nipUri = yt.validateOAuthRedirectUri('http://10.0.0.155.nip.io:3002/api/oauth/youtube/callback');
    assert.equal(nipUri, 'http://10.0.0.155.nip.io:3002/api/oauth/youtube/callback');

    const sameHostUri = yt.validateOAuthRedirectUri(
      'https://studio.internal.test:3002/api/oauth/youtube/callback',
      'studio.internal.test:3002'
    );
    assert.equal(sameHostUri, 'https://studio.internal.test:3002/api/oauth/youtube/callback');

    const { url } = yt.buildOAuthConsentUrl('james', 'http://localhost:3000/api/oauth/youtube/callback');
    const parsedConsent = new URL(url);
    const state = parsedConsent.searchParams.get('state');
    assert.ok(state && state.length >= 32);
    assert.equal(parsedConsent.searchParams.get('access_type'), 'offline');
    assert.equal(parsedConsent.searchParams.get('prompt'), 'consent');

    globalThis.fetch = (async (input: string | URL) => {
      const u = String(input);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'mock-access-token',
            refresh_token: 'mock-james-refresh-token',
            scope: 'https://www.googleapis.com/auth/youtube.upload',
          }),
          { status: 200 }
        );
      }
      if (u.includes('googleapis.com/youtube/v3/channels')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'UC-JAMES-99',
                snippet: { title: 'James Everyday Logs' },
                statistics: { subscriberCount: '250' },
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${u}`);
    }) as typeof fetch;

    const done = await yt.completeOAuthCallback({ code: 'auth-code-xyz', state: state! });
    assert.equal(done.personaId, 'james');
    assert.equal(done.channelTitle, 'James Everyday Logs');
    assert.equal(done.savedRefreshToken, true);

    const status = yt.getChannelTokenStatus('james');
    assert.equal(status.tokenSource, 'oauth_db');
    assert.equal(status.channelTitle, 'James Everyday Logs');
    assert.equal(status.totalSubscribers, 250);

    // Individual refresh updates lastRefreshedAt & metadata cleanly
    const refreshed = await yt.refreshChannelToken('james');
    assert.equal(refreshed.refreshTokenConfigured, true);
    assert.ok(refreshed.lastRefreshedAt);
    assert.equal(refreshed.lastError, null);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevClientId !== undefined) process.env.YOUTUBE_CLIENT_ID = prevClientId;
    else delete process.env.YOUTUBE_CLIENT_ID;
    if (prevClientSecret !== undefined) process.env.YOUTUBE_CLIENT_SECRET = prevClientSecret;
    else delete process.env.YOUTUBE_CLIENT_SECRET;
    cleanup();
  }
});
