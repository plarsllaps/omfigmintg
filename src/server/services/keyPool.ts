import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ApiKeyRecord } from '../types';

export interface PoolKey {
  rawKey: string;
  keyHash: string;
  keyLabel: string;
}

export function parseConfiguredGeminiKeys(env: NodeJS.ProcessEnv = process.env): PoolKey[] {
  const candidates: string[] = [];
  if (env.GEMINI_KEYS) {
    for (const part of env.GEMINI_KEYS.split(',')) {
      const trimmed = part.trim();
      if (trimmed) candidates.push(trimmed);
    }
  }
  if (env.GEMINI_API_KEY) {
    const trimmed = env.GEMINI_API_KEY.trim();
    if (trimmed && trimmed !== 'MY_GEMINI_API_KEY') {
      candidates.push(trimmed);
    }
  }

  const seen = new Set<string>();
  const result: PoolKey[] = [];
  for (const rawKey of candidates) {
    if (seen.has(rawKey)) continue;
    seen.add(rawKey);
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 16);
    const suffix = rawKey.length >= 4 ? rawKey.slice(-4) : 'xxxx';
    result.push({
      rawKey,
      keyHash,
      keyLabel: `key-...${suffix}`,
    });
  }
  return result;
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number; code?: number } | undefined)?.status ?? (err as { code?: number } | undefined)?.code;
  if (status === 429) return true;
  return /429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
}

export function calculateBackoffMs(attempt: number, baseMs = 2000, maxMs = 60000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  return Math.round(exp);
}

export class GeminiKeyPool {
  private readonly keys: PoolKey[];
  private cursor = 0;

  constructor(private readonly db: Database.Database, env: NodeJS.ProcessEnv = process.env) {
    this.keys = parseConfiguredGeminiKeys(env);
    this.syncKeysToDb();
  }

  private syncKeysToDb(): void {
    const upsert = this.db.prepare(`
      INSERT OR IGNORE INTO api_keys (key_hash, key_label, status) VALUES (?, ?, 'active')
    `);
    for (const k of this.keys) {
      upsert.run(k.keyHash, k.keyLabel);
    }
  }

  hasKeys(): boolean {
    return this.keys.length > 0;
  }

  acquireKey(nowMs = Date.now()): PoolKey | null {
    if (this.keys.length === 0) return null;
    const rows = this.db
      .prepare(`SELECT key_hash, status, cooldown_until FROM api_keys`)
      .all() as Array<{ key_hash: string; status: string; cooldown_until: string | null }>;
    const rowMap = new Map(rows.map((r) => [r.key_hash, r]));

    for (let offset = 0; offset < this.keys.length; offset++) {
      const idx = (this.cursor + offset) % this.keys.length;
      const candidate = this.keys[idx];
      const state = rowMap.get(candidate.keyHash);
      if (!state || state.status === 'active') {
        this.cursor = (idx + 1) % this.keys.length;
        return candidate;
      }
      if (state.status === 'cooldown' && state.cooldown_until) {
        const until = Date.parse(state.cooldown_until);
        if (Number.isFinite(until) && until <= nowMs) {
          this.db.prepare(`UPDATE api_keys SET status = 'active', cooldown_until = NULL WHERE key_hash = ?`).run(
            candidate.keyHash
          );
          this.cursor = (idx + 1) % this.keys.length;
          return candidate;
        }
      }
    }
    return null;
  }

  recordSuccess(key: PoolKey, tokensUsed: number): void {
    this.db
      .prepare(
        `UPDATE api_keys
         SET status = 'active', cooldown_until = NULL, requests_count = requests_count + 1,
             tokens_used = tokens_used + ?, last_used_at = ?
         WHERE key_hash = ?`
      )
      .run(tokensUsed, new Date().toISOString(), key.keyHash);
  }

  recordFailure(key: PoolKey, personaId: string, err: unknown, attempt: number): { quotaHit: boolean; backoffMs: number } {
    const msg = err instanceof Error ? err.message : String(err);
    const quotaHit = isQuotaOrRateLimitError(err);
    const backoffMs = calculateBackoffMs(attempt);
    const now = new Date();
    const cooldownUntil = new Date(now.getTime() + backoffMs).toISOString();

    if (quotaHit) {
      this.db
        .prepare(
          `UPDATE api_keys
           SET status = 'cooldown', cooldown_until = ?, error_count = error_count + 1,
               last_error = ?, last_used_at = ?
           WHERE key_hash = ?`
        )
        .run(cooldownUntil, msg.slice(0, 300), now.toISOString(), key.keyHash);

      this.db
        .prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'quota_429', 'warn', ?, ?)`
        )
        .run(
          personaId,
          `Gemini ${key.keyLabel} hit 429/quota limit; rotated with ${backoffMs}ms exponential backoff.`,
          now.toISOString()
        );
    } else {
      const isInvalid = /API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg);
      this.db
        .prepare(
          `UPDATE api_keys
           SET status = ?, error_count = error_count + 1, last_error = ?, last_used_at = ?
           WHERE key_hash = ?`
        )
        .run(isInvalid ? 'invalid' : 'active', msg.slice(0, 300), now.toISOString(), key.keyHash);
    }

    return { quotaHit, backoffMs };
  }

  listKeyStatuses(): ApiKeyRecord[] {
    return this.db
      .prepare(
        `SELECT key_hash AS keyHash, key_label AS keyLabel, status, cooldown_until AS cooldownUntil,
                requests_count AS requestsCount, tokens_used AS tokensUsed, error_count AS errorCount,
                last_error AS lastError, last_used_at AS lastUsedAt
         FROM api_keys
         ORDER BY key_label ASC`
      )
      .all() as ApiKeyRecord[];
  }
}
