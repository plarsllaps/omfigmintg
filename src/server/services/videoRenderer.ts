import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import type { PersonaConfig, ScriptScene, VisualStyle } from '../types';
import { compileCtxHook, type CompiledCtxRunner } from './ctxSandbox';

let fontsInitialized = false;

export function ensureCanvasFontsRegistered(): void {
  if (fontsInitialized) return;
  fontsInitialized = true;

  const fontDirs = [
    path.resolve(process.cwd(), 'assets', 'fonts'),
    path.resolve(process.cwd(), 'src', 'assets', 'fonts'),
  ];

  const registerIfExists = (filePath: string, aliases: string[]) => {
    if (!fs.existsSync(filePath)) return;
    for (const alias of aliases) {
      try {
        GlobalFonts.registerFromPath(filePath, alias);
      } catch {
        // ignore duplicate or unreadable font alias
      }
    }
  };

  for (const dir of fontDirs) {
    if (!fs.existsSync(dir)) continue;
    registerIfExists(path.join(dir, 'LiberationSans-Regular.ttf'), [
      'sans-serif',
      'Liberation Sans',
      'Arial',
      'Helvetica',
      'DejaVu Sans',
    ]);
    registerIfExists(path.join(dir, 'LiberationSans-Bold.ttf'), [
      'sans-serif',
      'Liberation Sans',
      'Arial',
      'Helvetica',
      'DejaVu Sans',
    ]);
    registerIfExists(path.join(dir, 'LiberationMono-Regular.ttf'), [
      'monospace',
      'Liberation Mono',
      'JetBrains Mono',
      'DejaVu Sans Mono',
    ]);
    registerIfExists(path.join(dir, 'LiberationMono-Bold.ttf'), [
      'monospace',
      'Liberation Mono',
      'JetBrains Mono',
      'DejaVu Sans Mono',
    ]);
  }

  for (const sysDir of [
    '/run/current-system/sw/share/X11/fonts',
    '/usr/share/fonts/truetype',
    '/usr/local/share/fonts',
  ]) {
    if (fs.existsSync(sysDir)) {
      try {
        GlobalFonts.loadFontsFromDir(sysDir);
      } catch {
        // ignore unreadable system font dirs
      }
    }
  }
}

export interface TimedScene extends ScriptScene {
  startSec: number;
  endSec: number;
}

function wrapLines(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatSrtTime(sec: number): string {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const hrs = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function writeSrtFile(scenes: TimedScene[], srtPath: string): void {
  const blocks = scenes.map((s, idx) => {
    return `${idx + 1}\n${formatSrtTime(s.startSec)} --> ${formatSrtTime(s.endSec)}\n${s.narration.trim()}\n`;
  });
  fs.writeFileSync(srtPath, blocks.join('\n'), 'utf8');
}

function drawMotifBackground(
  ctx: SKRSContext2D,
  style: VisualStyle,
  t: number,
  width: number,
  height: number
): void {
  ctx.fillStyle = style.backgroundColor;
  ctx.fillRect(0, 0, width, height);

  const speed = style.motionSpeed;
  const count = Math.max(4, Math.round(style.shapeDensity));

  ctx.save();
  if (style.shapeMotif === 'grid-nodes') {
    ctx.strokeStyle = `${style.accentColor}26`;
    ctx.lineWidth = 1.5;
    const cols = Math.max(4, Math.round(Math.sqrt(count) * 1.4));
    const rows = Math.max(3, Math.round(count / cols) + 2);
    const stepX = width / cols;
    const stepY = height / rows;

    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const jitterX = Math.sin(t * speed * 1.7 + r * 0.9 + c * 0.6) * (6 + style.glitchIntensity * 18);
        const jitterY = Math.cos(t * speed * 1.3 + c * 1.1) * (6 + style.glitchIntensity * 14);
        const x = c * stepX + jitterX;
        const y = r * stepY + jitterY;
        ctx.fillStyle = (r + c) % 2 === 0 ? `${style.accentColor}55` : `${style.secondaryColor}44`;
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();

        if (c < cols) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo((c + 1) * stepX, r * stepY);
          ctx.stroke();
        }
      }
    }
  } else if (style.shapeMotif === 'orbital-rings') {
    const cx = width * 0.5;
    const cy = height * 0.44;
    for (let i = 0; i < count; i++) {
      const radius = 55 + i * 22 + Math.sin(t * speed + i) * 8;
      const startAngle = t * speed * (i % 2 === 0 ? 0.55 : -0.45) + i * 0.7;
      ctx.strokeStyle = i % 3 === 0 ? `${style.accentColor}66` : `${style.secondaryColor}40`;
      ctx.lineWidth = i % 4 === 0 ? 2.8 : 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, startAngle, startAngle + Math.PI * 1.35);
      ctx.stroke();

      const px = cx + Math.cos(startAngle) * radius;
      const py = cy + Math.sin(startAngle) * radius;
      ctx.fillStyle = style.accentColor;
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // scan-bars (Antihero)
    const barGap = height / Math.max(6, count);
    for (let i = 0; i < count; i++) {
      const y = ((i * barGap + t * speed * 38) % (height + 40)) - 20;
      const w = width * (0.28 + 0.52 * Math.abs(Math.sin(t * 0.5 + i * 0.8)));
      ctx.fillStyle = i % 4 === 0 ? `${style.accentColor}30` : `${style.secondaryColor}1F`;
      ctx.fillRect((width - w) * 0.5, y, w, 3);
    }
  }

  // Subtle deterministic glitch scanline based on glitchIntensity
  if (style.glitchIntensity > 0.05 && Math.sin(t * 17.3) > 1 - style.glitchIntensity) {
    const gy = ((Math.sin(t * 91.7) * 0.5 + 0.5) * height) | 0;
    ctx.fillStyle = `${style.accentColor}44`;
    ctx.fillRect(0, gy, width, 4 + style.glitchIntensity * 10);
  }
  ctx.restore();
}

export async function renderVideoMp4(params: {
  persona: PersonaConfig;
  style: VisualStyle;
  title: string;
  scenes: TimedScene[];
  audioWavPath: string;
  outMp4Path: string;
  outSrtPath: string;
  ctxHook?: { code: string | null; layer: 'background' | 'overlay' };
  onCtxError?: (message: string) => void;
  onRenderProgress?: (info: { frame: number; totalFrames: number; pct: number }) => void;
}): Promise<number> {
  ensureCanvasFontsRegistered();

  const { style, scenes, persona } = params;
  const width = style.width;
  const height = style.height;
  const fps = style.fps;

  writeSrtFile(scenes, params.outSrtPath);

  let compiledHook: CompiledCtxRunner | null = null;
  let hookDisabled = false;
  if (params.ctxHook?.code) {
    try {
      compiledHook = compileCtxHook(params.ctxHook.code);
    } catch (err) {
      params.onCtxError?.(err instanceof Error ? err.message : 'Failed to compile ctx hook');
      compiledHook = null;
    }
  }

  const totalSec = scenes.length > 0 ? scenes[scenes.length - 1].endSec : 30;
  const totalFrames = Math.max(1, Math.round(totalSec * fps));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${width}x${height}`,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-i',
      params.audioWavPath,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-shortest',
      '-movflags',
      '+faststart',
      params.outMp4Path,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );

  let ffmpegStderr = '';
  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegStderr += chunk.toString();
  });

  const donePromise = new Promise<void>((resolve, reject) => {
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${ffmpegStderr.slice(-600)}`));
    });
  });

  let sceneIdx = 0;
  let lastReportedPct = -1;
  const reportInterval = Math.max(12, Math.floor(totalFrames / 12));
  for (let frame = 0; frame < totalFrames; frame++) {
    if (params.onRenderProgress && (frame === 0 || frame % reportInterval === 0 || frame === totalFrames - 1)) {
      const pct = Math.min(100, Math.round(((frame + 1) / totalFrames) * 100));
      if (pct !== lastReportedPct) {
        lastReportedPct = pct;
        params.onRenderProgress({ frame: frame + 1, totalFrames, pct });
      }
    }
    const t = frame / fps;
    while (sceneIdx < scenes.length - 1 && t >= scenes[sceneIdx].endSec) {
      sceneIdx++;
    }
    const scene = scenes[sceneIdx];
    const sceneDur = Math.max(0.5, scene.endSec - scene.startSec);
    const sceneProgress = Math.max(0, Math.min(1, (t - scene.startSec) / sceneDur));

    drawMotifBackground(ctx, style, t, width, height);

    const runBotCtx = () => {
      if (!compiledHook || hookDisabled) return;
      ctx.save();
      try {
        compiledHook(ctx, {
          width,
          height,
          t,
          frame,
          totalFrames,
          sceneIndex: sceneIdx,
          sceneProgress,
          mood: scene.mood,
          style,
        });
      } catch (err) {
        hookDisabled = true;
        params.onCtxError?.(err instanceof Error ? err.message : 'ctx hook runtime error');
      } finally {
        ctx.restore();
      }
    };

    if (params.ctxHook?.layer !== 'overlay') {
      runBotCtx();
    }

    const fontSans = style.fontFamily && style.fontFamily !== 'sans-serif' ? `${style.fontFamily}, sans-serif` : 'sans-serif';

    // Top identity & progress bar
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fillRect(0, 0, width, 64);
    ctx.fillStyle = style.accentColor;
    ctx.fillRect(0, 62, width * (t / Math.max(1, totalSec)), 3);

    ctx.fillStyle = style.textColor;
    ctx.font = `600 ${Math.round(20 * style.fontScale)}px ${fontSans}`;
    ctx.fillText(persona.name, 40, 40);

    ctx.fillStyle = style.secondaryColor;
    ctx.font = `500 ${Math.round(16 * style.fontScale)}px monospace`;
    const timeBadge = `${t.toFixed(1)}s / ${totalSec.toFixed(1)}s · ${scene.mood.toUpperCase()}`;
    const badgeWidth = ctx.measureText(timeBadge).width;
    ctx.fillText(timeBadge, width - badgeWidth - 40, 39);

    // Center focal onScreenText panel
    const cardW = width * 0.78;
    const cardH = 170;
    const cardX = (width - cardW) * 0.5;
    const cardY = height * 0.30;
    ctx.fillStyle = 'rgba(10, 14, 24, 0.72)';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeStyle = style.accentColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(cardX, cardY, cardW, cardH);

    ctx.fillStyle = style.accentColor;
    ctx.font = `600 ${Math.round(15 * style.fontScale)}px monospace`;
    ctx.fillText((params.title || '').slice(0, 62), cardX + 28, cardY + 38);

    ctx.fillStyle = style.primaryColor;
    ctx.font = `700 ${Math.round(34 * style.fontScale)}px ${fontSans}`;
    const centerLines = wrapLines(ctx, scene.onScreenText || '', cardW - 56).slice(0, 2);
    centerLines.forEach((line, i) => {
      ctx.fillText(line, cardX + 28, cardY + 92 + i * 44);
    });

    // Bottom synchronized caption box
    const capW = width * 0.84;
    const capX = (width - capW) * 0.5;
    const capY = style.captionPosition === 'center' ? height * 0.56 : height - 175;
    ctx.fillStyle = 'rgba(5, 8, 16, 0.82)';
    ctx.fillRect(capX, capY, capW, 128);

    ctx.font = `500 ${Math.round(24 * style.fontScale)}px ${fontSans}`;
    const narrationText = (scene.narration || '').trim();
    const captionLines = wrapLines(ctx, narrationText, capW - 48).slice(0, 3);
    const totalWords = Math.max(1, narrationText.split(/\s+/).filter(Boolean).length);
    const highlightedWordIdx = Math.floor(sceneProgress * totalWords);
    let runningWord = 0;

    captionLines.forEach((line, lineIdx) => {
      let cursorX = capX + 24;
      const lineY = capY + 42 + lineIdx * 34;
      const wordsInLine = line.split(' ');
      for (const word of wordsInLine) {
        ctx.fillStyle = runningWord <= highlightedWordIdx ? style.textColor : `${style.primaryColor}88`;
        ctx.fillText(word, cursorX, lineY);
        cursorX += ctx.measureText(`${word} `).width;
        runningWord++;
      }
    });
    ctx.restore();

    if (params.ctxHook?.layer === 'overlay') {
      runBotCtx();
    }

    const imgData = ctx.getImageData(0, 0, width, height);
    const ok = ffmpeg.stdin.write(Buffer.from(imgData.data.buffer));
    if (!ok) {
      await new Promise<void>((r) => ffmpeg.stdin.once('drain', r));
    }
  }

  ffmpeg.stdin.end();
  await donePromise;
  return totalSec;
}
