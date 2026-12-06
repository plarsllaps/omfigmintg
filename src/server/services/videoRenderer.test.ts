import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { getPersonaConfig } from '../config/personas';
import { ensureCanvasFontsRegistered, renderVideoMp4 } from './videoRenderer';

test('registers bundled sans-serif and monospace fonts so headless video text always renders', () => {
  ensureCanvasFontsRegistered();
  const familyNames = new Set(GlobalFonts.families.map((f) => f.family));
  assert.equal(familyNames.has('sans-serif'), true);
  assert.equal(familyNames.has('monospace'), true);

  const canvas = createCanvas(400, 100);
  const ctx = canvas.getContext('2d');
  ctx.font = '700 32px sans-serif';
  assert.ok(ctx.measureText('Charlotte').width > 50);
  ctx.font = '600 16px monospace';
  assert.ok(ctx.measureText('00:01 / 00:30').width > 40);
});

test('renders headless Canvas frames + audio into a playable MP4 and SRT via ffmpeg', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-render-'));
  const wavPath = path.join(tmpDir, 'test.wav');
  const mp4Path = path.join(tmpDir, 'out.mp4');
  const srtPath = path.join(tmpDir, 'out.srt');

  // Generate 2-second test audio WAV
  execFileSync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=220:sample_rate=24000:duration=2',
    '-ac',
    '1',
    wavPath,
  ]);

  const persona = getPersonaConfig('charlotte');
  const style = { ...persona.visualStyle, width: 640, height: 360, fps: 12 };

  const dur = await renderVideoMp4({
    persona,
    style,
    title: 'Render Smoke Test',
    scenes: [
      {
        durationSec: 2,
        startSec: 0,
        endSec: 2,
        narration: 'Wait let me verify that row in SQLite.',
        onScreenText: '03:14 UTC // TEST',
        mood: 'analytical',
        visualCue: 'grid pulse',
      },
    ],
    audioWavPath: wavPath,
    outMp4Path: mp4Path,
    outSrtPath: srtPath,
  });

  assert.equal(dur, 2);
  assert.equal(fs.existsSync(mp4Path), true);
  assert.equal(fs.existsSync(srtPath), true);
  assert.ok(fs.statSync(mp4Path).size > 5000);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
