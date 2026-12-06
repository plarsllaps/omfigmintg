import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PersonaConfig, PersonaId } from '../types';
import type { GeminiService } from './geminiClient';
import { isQuotaOrRateLimitError } from './keyPool';

export interface SceneAudioSegment {
  wavPath: string;
  durationSec: number;
  provider: 'gemini' | 'piper' | 'espeak' | 'ffmpeg-flite' | 'ffmpeg-silence';
  geminiQuotaHit?: boolean;
  geminiError?: string;
}

const FLITE_VOICE_BY_PERSONA: Record<PersonaId, string> = {
  charlotte: 'slt',
  james: 'rms',
  milo: 'kal16',
};

function runProcess(cmd: string, args: string[], stdinText?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    if (stdinText !== undefined) {
      proc.stdin.write(stdinText);
      proc.stdin.end();
    } else {
      proc.stdin.end();
    }
  });
}

export async function probeAudioDurationSec(filePath: string): Promise<number> {
  const res = await runProcess('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const parsed = Number.parseFloat(res.stdout.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 6.0;
}

function sanitizeTextForFlite(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2014\u2013]/g, ', ')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function tryPiperTts(
  text: string,
  outPath: string,
  persona: PersonaConfig,
  piperBinOverride?: string,
  piperModelOverride?: string
): Promise<boolean> {
  const piperBin = piperBinOverride || process.env.PIPER_BIN || 'piper';
  const modelPath = piperModelOverride || process.env.PIPER_MODEL || path.resolve(process.cwd(), 'models', persona.voice.piperModel);
  if (!fs.existsSync(modelPath)) return false;

  try {
    const res = await runProcess(piperBin, ['--model', modelPath, '--output_file', outPath], text);
    return res.code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 100;
  } catch {
    return false;
  }
}

async function tryEspeakTts(text: string, outPath: string): Promise<boolean> {
  for (const bin of ['espeak-ng', 'espeak']) {
    try {
      const res = await runProcess(bin, ['-w', outPath, text]);
      if (res.code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
        return true;
      }
    } catch {
      // Binary not installed
    }
  }
  return false;
}

export async function tryFfmpegFliteTts(
  text: string,
  outPath: string,
  personaId: PersonaId
): Promise<boolean> {
  const cleaned = sanitizeTextForFlite(text);
  if (!cleaned) return false;

  const textFile = `${outPath}.flite.txt`;
  fs.writeFileSync(textFile, cleaned, 'utf8');
  const voice = FLITE_VOICE_BY_PERSONA[personaId] ?? 'kal16';
  const escapedPath = textFile.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");

  try {
    const res = await runProcess('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `flite=textfile='${escapedPath}':voice=${voice}`,
      '-af',
      'apad=pad_dur=0.25',
      '-ac',
      '1',
      '-ar',
      '24000',
      '-c:a',
      'pcm_s16le',
      outPath,
    ]);
    return res.code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 200;
  } catch {
    return false;
  } finally {
    if (fs.existsSync(textFile)) {
      fs.unlinkSync(textFile);
    }
  }
}

async function generateSilenceWav(durationSec: number, outPath: string): Promise<void> {
  const safeDur = Math.max(3, Math.min(20, durationSec));
  const res = await runProcess('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=channel_layout=mono:sample_rate=24000',
    '-t',
    safeDur.toFixed(2),
    '-ac',
    '1',
    '-ar',
    '24000',
    '-c:a',
    'pcm_s16le',
    outPath,
  ]);
  if (res.code !== 0) {
    throw new Error(`ffmpeg silence fallback failed: ${res.stderr}`);
  }
}

export async function synthesizeSceneAudio(params: {
  gemini: GeminiService;
  persona: PersonaConfig;
  text: string;
  targetDurationSec: number;
  outPath: string;
  piperBin?: string;
  piperModel?: string;
  skipGeminiTts?: boolean;
}): Promise<SceneAudioSegment> {
  let geminiQuotaHit = Boolean(params.skipGeminiTts);
  let geminiError: string | undefined;

  // 1. Primary: Gemini TTS
  if (!params.skipGeminiTts) {
    try {
      const wavBuf = await params.gemini.synthesizeSpeechWav({
        personaId: params.persona.id,
        text: params.text,
        voiceName: params.persona.voice.geminiVoice,
        stylePrompt: params.persona.voice.geminiStyle,
      });
      fs.writeFileSync(params.outPath, wavBuf);
      const durationSec = await probeAudioDurationSec(params.outPath);
      return { wavPath: params.outPath, durationSec, provider: 'gemini' };
    } catch (err) {
      geminiQuotaHit = isQuotaOrRateLimitError(err);
      geminiError = err instanceof Error ? err.message : String(err);
    }
  }

  // 2. Fallback: Piper local TTS
  if (await tryPiperTts(params.text, params.outPath, params.persona, params.piperBin, params.piperModel)) {
    const durationSec = await probeAudioDurationSec(params.outPath);
    return { wavPath: params.outPath, durationSec, provider: 'piper', geminiQuotaHit, geminiError };
  }

  // 3. Fallback: espeak-ng / espeak if available
  if (await tryEspeakTts(params.text, params.outPath)) {
    const durationSec = await probeAudioDurationSec(params.outPath);
    return { wavPath: params.outPath, durationSec, provider: 'espeak', geminiQuotaHit, geminiError };
  }

  // 4. Fallback: built-in ffmpeg libflite spoken speech synthesis (real voice, never a humming sine wave)
  if (await tryFfmpegFliteTts(params.text, params.outPath, params.persona.id)) {
    const durationSec = await probeAudioDurationSec(params.outPath);
    return { wavPath: params.outPath, durationSec, provider: 'ffmpeg-flite', geminiQuotaHit, geminiError };
  }

  // 5. Final clean silence track if host ffmpeg lacks libflite
  const wordCount = params.text.trim().split(/\s+/).length;
  const estSec = Math.max(4, Math.min(18, params.targetDurationSec || wordCount / 2.5));
  await generateSilenceWav(estSec, params.outPath);
  const durationSec = await probeAudioDurationSec(params.outPath);
  return { wavPath: params.outPath, durationSec, provider: 'ffmpeg-silence', geminiQuotaHit, geminiError };
}

export async function concatenateWavFiles(wavPaths: string[], outPath: string): Promise<void> {
  if (wavPaths.length === 0) {
    throw new Error('Cannot concatenate zero WAV files');
  }
  if (wavPaths.length === 1) {
    fs.copyFileSync(wavPaths[0], outPath);
    return;
  }

  const listFile = `${outPath}.concat.txt`;
  const lines = wavPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
  fs.writeFileSync(listFile, lines, 'utf8');

  try {
    const res = await runProcess('ffmpeg', [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-ac',
      '1',
      '-ar',
      '24000',
      '-c:a',
      'pcm_s16le',
      outPath,
    ]);
    if (res.code !== 0) {
      throw new Error(`ffmpeg WAV concat failed: ${res.stderr}`);
    }
  } finally {
    if (fs.existsSync(listFile)) fs.unlinkSync(listFile);
  }
}
