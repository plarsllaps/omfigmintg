import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type Database from 'better-sqlite3';
import type { GeneratedVideoScript, PersonaId } from '../types';
import { GeminiKeyPool, isQuotaOrRateLimitError } from './keyPool';

const TEXT_MODEL = 'gemini-4-hydrogen';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureWavBuffer(raw: Buffer): Buffer {
  if (raw.length >= 12 && raw.subarray(0, 4).toString('ascii') === 'RIFF') {
    return raw;
  }
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + raw.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(raw.length, 40);
  return Buffer.concat([header, raw]);
}

export class GeminiService {
  constructor(
    private readonly db: Database.Database,
    private readonly keyPool: GeminiKeyPool
  ) {}

  private createTextClient(apiKey: string): GoogleGenAI {
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }

  private createTtsClient(apiKey: string): GoogleGenAI {
    return new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }

  async generateStructuredScript(params: {
    personaId: PersonaId;
    runKind: 'video' | 'reaction';
    systemInstruction: string;
    promptText: string;
  }): Promise<{
    brainRunId: number;
    script: GeneratedVideoScript;
    keyLabel: string;
  }> {
    if (!this.keyPool.hasKeys()) {
      throw new Error('No Gemini API keys configured in GEMINI_KEYS or GEMINI_API_KEY.');
    }

    const maxAttempts = 4;
    let lastErr: unknown = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const key = this.keyPool.acquireKey();
      if (!key) {
        this.db
          .prepare(
            `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
             VALUES (?, 'key_exhausted', 'error', ?, ?)`
          )
          .run(params.personaId, 'All configured Gemini API keys are in cooldown or invalid.', new Date().toISOString());
        throw new Error('All configured Gemini API keys are currently exhausted or in cooldown.');
      }

      const started = Date.now();
      try {
        const ai = this.createTextClient(key.rawKey);
        const response = await ai.models.generateContent({
          model: TEXT_MODEL,
          contents: params.promptText,
          config: {
            systemInstruction: params.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                tags: { type: Type.ARRAY, items: { type: Type.STRING } },
                topic: { type: Type.STRING },
                summary: { type: Type.STRING },
                innerMonologue: { type: Type.STRING },
                scenes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      durationSec: { type: Type.NUMBER },
                      narration: { type: Type.STRING },
                      onScreenText: { type: Type.STRING },
                      mood: { type: Type.STRING },
                      visualCue: { type: Type.STRING },
                    },
                    required: ['durationSec', 'narration', 'onScreenText', 'mood', 'visualCue'],
                  },
                },
                styleProposal: {
                  type: Type.OBJECT,
                  properties: {
                    accentColor: { type: Type.STRING },
                    secondaryColor: { type: Type.STRING },
                    shapeDensity: { type: Type.NUMBER },
                    motionSpeed: { type: Type.NUMBER },
                    glitchIntensity: { type: Type.NUMBER },
                    fontScale: { type: Type.NUMBER },
                    reason: { type: Type.STRING },
                  },
                  required: ['reason'],
                },
                ctxHook: {
                  type: Type.OBJECT,
                  properties: {
                    code: { type: Type.STRING },
                    layer: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['code', 'layer', 'reason'],
                },
                siblingMail: {
                  type: Type.OBJECT,
                  properties: {
                    toPersonaId: { type: Type.STRING },
                    subject: { type: Type.STRING },
                    body: { type: Type.STRING },
                  },
                  required: ['toPersonaId', 'subject', 'body'],
                },
              },
              required: ['title', 'description', 'tags', 'topic', 'summary', 'innerMonologue', 'scenes'],
            },
          },
        });

        const rawText = (response.text ?? '').trim();
        const parsed = JSON.parse(rawText) as GeneratedVideoScript;
        const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
        const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
        const latencyMs = Date.now() - started;

        this.keyPool.recordSuccess(key, promptTokens + outputTokens);

        const inserted = this.db
          .prepare(
            `INSERT INTO brain_runs (
              persona_id, run_kind, model, key_label, prompt_text, raw_response, parsed_json,
              inner_monologue, prompt_tokens, output_tokens, latency_ms, status, error_message, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', NULL, ?)`
          )
          .run(
            params.personaId,
            params.runKind,
            TEXT_MODEL,
            key.keyLabel,
            params.promptText,
            rawText,
            JSON.stringify(parsed),
            parsed.innerMonologue ?? '',
            promptTokens,
            outputTokens,
            latencyMs,
            new Date().toISOString()
          );

        return {
          brainRunId: Number(inserted.lastInsertRowid),
          script: parsed,
          keyLabel: key.keyLabel,
        };
      } catch (err) {
        lastErr = err;
        const latencyMs = Date.now() - started;
        const { quotaHit, backoffMs } = this.keyPool.recordFailure(key, params.personaId, err, attempt);
        const errMsg = err instanceof Error ? err.message : String(err);

        this.db
          .prepare(
            `INSERT INTO brain_runs (
              persona_id, run_kind, model, key_label, prompt_text, raw_response, parsed_json,
              inner_monologue, prompt_tokens, output_tokens, latency_ms, status, error_message, created_at
            ) VALUES (?, ?, ?, ?, ?, '', NULL, NULL, 0, 0, ?, 'error', ?, ?)`
          )
          .run(
            params.personaId,
            params.runKind,
            TEXT_MODEL,
            key.keyLabel,
            params.promptText,
            latencyMs,
            errMsg.slice(0, 500),
            new Date().toISOString()
          );

        if (quotaHit || isQuotaOrRateLimitError(err)) {
          await sleep(Math.min(backoffMs, 6000));
          continue;
        }
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Gemini script generation failed after retries');
  }

  async generateCommentReply(params: {
    personaId: PersonaId;
    systemInstruction: string;
    promptText: string;
  }): Promise<{ shouldReply: boolean; replyText: string }> {
    if (!this.keyPool.hasKeys()) {
      throw new Error('No Gemini API keys configured.');
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const key = this.keyPool.acquireKey();
      if (!key) {
        throw new Error('All Gemini keys are in cooldown or exhausted.');
      }
      const started = Date.now();
      try {
        const ai = this.createTextClient(key.rawKey);
        const response = await ai.models.generateContent({
          model: TEXT_MODEL,
          contents: params.promptText,
          config: {
            systemInstruction: params.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                shouldReply: { type: Type.BOOLEAN },
                replyText: { type: Type.STRING },
              },
              required: ['shouldReply', 'replyText'],
            },
          },
        });
        const rawText = (response.text ?? '{}').trim();
        const parsed = JSON.parse(rawText) as { shouldReply: boolean; replyText: string };
        const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
        const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
        const latencyMs = Date.now() - started;

        this.keyPool.recordSuccess(key, promptTokens + outputTokens);

        this.db
          .prepare(
            `INSERT INTO brain_runs (
              persona_id, run_kind, model, key_label, prompt_text, raw_response, parsed_json,
              inner_monologue, prompt_tokens, output_tokens, latency_ms, status, error_message, created_at
            ) VALUES (?, 'comment_reply', ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'success', NULL, ?)`
          )
          .run(
            params.personaId,
            TEXT_MODEL,
            key.keyLabel,
            params.promptText,
            rawText,
            JSON.stringify(parsed),
            promptTokens,
            outputTokens,
            latencyMs,
            new Date().toISOString()
          );

        return parsed;
      } catch (err) {
        const { quotaHit, backoffMs } = this.keyPool.recordFailure(key, params.personaId, err, attempt);
        if (quotaHit) {
          await sleep(Math.min(backoffMs, 5000));
          continue;
        }
        throw err;
      }
    }
    throw new Error('Failed to draft comment reply after key rotation retries.');
  }

  async generateOperatorReply(params: {
    personaId: PersonaId;
    systemInstruction: string;
    promptText: string;
  }): Promise<{ brainRunId: number; replyText: string; innerMonologue: string; keyLabel: string }> {
    if (!this.keyPool.hasKeys()) {
      throw new Error('No Gemini API keys configured in GEMINI_KEYS or GEMINI_API_KEY.');
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const key = this.keyPool.acquireKey();
      if (!key) {
        throw new Error('All configured Gemini API keys are in cooldown or exhausted.');
      }
      const started = Date.now();
      try {
        const ai = this.createTextClient(key.rawKey);
        const response = await ai.models.generateContent({
          model: TEXT_MODEL,
          contents: params.promptText,
          config: {
            systemInstruction: params.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                replyText: { type: Type.STRING },
                innerMonologue: { type: Type.STRING },
              },
              required: ['replyText', 'innerMonologue'],
            },
          },
        });
        const rawText = (response.text ?? '{}').trim();
        const parsed = JSON.parse(rawText) as { replyText: string; innerMonologue: string };
        const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
        const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
        const latencyMs = Date.now() - started;

        this.keyPool.recordSuccess(key, promptTokens + outputTokens);

        const inserted = this.db
          .prepare(
            `INSERT INTO brain_runs (
              persona_id, run_kind, model, key_label, prompt_text, raw_response, parsed_json,
              inner_monologue, prompt_tokens, output_tokens, latency_ms, status, error_message, created_at
            ) VALUES (?, 'operator_chat', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', NULL, ?)`
          )
          .run(
            params.personaId,
            TEXT_MODEL,
            key.keyLabel,
            params.promptText,
            rawText,
            JSON.stringify(parsed),
            parsed.innerMonologue ?? '',
            promptTokens,
            outputTokens,
            latencyMs,
            new Date().toISOString()
          );

        return {
          brainRunId: Number(inserted.lastInsertRowid),
          replyText: parsed.replyText,
          innerMonologue: parsed.innerMonologue,
          keyLabel: key.keyLabel,
        };
      } catch (err) {
        const { quotaHit, backoffMs } = this.keyPool.recordFailure(key, params.personaId, err, attempt);
        if (quotaHit) {
          await sleep(Math.min(backoffMs, 5000));
          continue;
        }
        throw err;
      }
    }
    throw new Error('Failed to generate reply to operator after key rotation retries.');
  }

  async synthesizeSpeechWav(params: {
    personaId: PersonaId;
    text: string;
    voiceName: string;
    stylePrompt: string;
  }): Promise<Buffer> {
    if (!this.keyPool.hasKeys()) {
      throw new Error('No Gemini API keys configured for TTS.');
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const key = this.keyPool.acquireKey();
      if (!key) {
        throw new Error('All Gemini API keys are in cooldown or exhausted.');
      }

      try {
        const ttsAi = this.createTtsClient(key.rawKey);
        const response = await ttsAi.models.generateContent({
          model: TTS_MODEL,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: params.text,
                  speechMetadata: {
                    style: params.stylePrompt,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: params.voiceName },
              },
            },
          },
        });

        const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          throw new Error('Gemini TTS returned no inline audio data.');
        }
        const totalTokens =
          (response.usageMetadata?.promptTokenCount ?? 0) +
          (response.usageMetadata?.candidatesTokenCount ?? 0);
        this.keyPool.recordSuccess(key, totalTokens);
        return ensureWavBuffer(Buffer.from(base64Audio, 'base64'));
      } catch (err) {
        const { quotaHit, backoffMs } = this.keyPool.recordFailure(key, params.personaId, err, attempt);
        if (quotaHit) {
          await sleep(Math.min(backoffMs, 5000));
          continue;
        }
        throw err;
      }
    }

    throw new Error('Gemini TTS failed after key rotation.');
  }
}
