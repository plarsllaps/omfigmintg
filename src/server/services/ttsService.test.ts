import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getPersonaConfig } from '../config/personas';
import { GeminiService } from './geminiClient';
import { GeminiKeyPool } from './keyPool';
import { synthesizeSceneAudio, tryFfmpegFliteTts } from './ttsService';

test('tryFfmpegFliteTts synthesizes spoken WAV speech instead of a sine hum', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-tts-'));
  const outPath = path.join(tmpDir, 'flite-speech.wav');

  const ok = await tryFfmpegFliteTts('Uh, hi again, let me check my notes first.', outPath, 'charlotte');
  assert.equal(ok, true);
  assert.equal(fs.existsSync(outPath), true);

  const buf = fs.readFileSync(outPath);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.ok(buf.length > 20_000, `Expected real speech WAV > 20KB, got ${buf.length}`);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('synthesizeSceneAudio falls back cleanly to ffmpeg-flite when Gemini keys are missing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-tts-fallback-'));
  const db = new Database(path.join(tmpDir, 'tts.db'));
  db.exec(`
    CREATE TABLE api_keys (
      key_hash TEXT PRIMARY KEY, key_label TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      cooldown_until TEXT, requests_count INTEGER NOT NULL DEFAULT 0, tokens_used INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0, last_error TEXT, last_used_at TEXT
    );
  `);

  const keyPool = new GeminiKeyPool(db, {});
  const gemini = new GeminiService(db, keyPool);
  const persona = getPersonaConfig('james');
  const outPath = path.join(tmpDir, 'scene.wav');

  const seg = await synthesizeSceneAudio({
    gemini,
    persona,
    text: 'Hypothesis logged. Orbital rings accelerating.',
    targetDurationSec: 5,
    outPath,
  });

  assert.equal(seg.provider, 'ffmpeg-flite');
  assert.ok(seg.durationSec > 1.0);
  assert.ok(fs.statSync(outPath).size > 20_000);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
