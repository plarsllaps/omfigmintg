import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateBackoffMs, isQuotaOrRateLimitError, parseConfiguredGeminiKeys } from './keyPool';

test('parses comma-separated GEMINI_KEYS and deduplicates GEMINI_API_KEY', () => {
  const keys = parseConfiguredGeminiKeys({
    GEMINI_KEYS: 'AIzaTestKey1111, AIzaTestKey2222 , AIzaTestKey1111',
    GEMINI_API_KEY: 'AIzaTestKey3333',
  } as unknown as NodeJS.ProcessEnv);

  assert.equal(keys.length, 3);
  assert.equal(keys[0].keyLabel, 'key-...1111');
  assert.equal(keys[1].keyLabel, 'key-...2222');
  assert.equal(keys[2].keyLabel, 'key-...3333');
});

test('ignores placeholder MY_GEMINI_API_KEY', () => {
  const keys = parseConfiguredGeminiKeys({
    GEMINI_KEYS: '',
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(keys.length, 0);
});

test('identifies 429 quota errors and calculates exponential backoff', () => {
  assert.equal(isQuotaOrRateLimitError({ status: 429, message: 'Too many requests' }), true);
  assert.equal(isQuotaOrRateLimitError(new Error('RESOURCE_EXHAUSTED: quota exceeded')), true);
  assert.equal(isQuotaOrRateLimitError(new Error('SyntaxError in JSON')), false);

  assert.equal(calculateBackoffMs(0, 2000, 60000), 2000);
  assert.equal(calculateBackoffMs(1, 2000, 60000), 4000);
  assert.equal(calculateBackoffMs(2, 2000, 60000), 8000);
  assert.equal(calculateBackoffMs(10, 2000, 60000), 60000);
});
