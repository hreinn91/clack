import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addReport, cacheFromClaude, cacheFromCodex, claudeReport, codexReport } from '../src/agents/cache.ts';

const line = (value: unknown) => JSON.stringify(value);

test("Claude's transcript: each request once, the main conversation only, and the lifetime it wrote with", () => {
  const reply = (id: string, ts: string, usage: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    line({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-opus-5-5', usage }, ...extra });
  const text = [
    line({ type: 'user', message: { role: 'user', content: 'hi' } }),
    reply('m1', '2026-11-30T10:00:00Z', { input_tokens: 3, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 20_000, ephemeral_5m_input_tokens: 0 } }),
    // The same reply again (another content block of it): counted once.
    reply('m1', '2026-11-30T10:00:01Z', { input_tokens: 3, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 0 }),
    // A subagent's request has a prompt, and a cache, of its own.
    reply('s1', '2026-11-30T10:00:30Z', { input_tokens: 9, cache_read_input_tokens: 5_000 }, { isSidechain: true }),
    reply('m2', '2026-11-30T10:01:00Z', { input_tokens: 2, cache_creation_input_tokens: 400, cache_read_input_tokens: 20_000 }),
    'not json',
  ].join('\n');
  const cache = cacheFromClaude(text)!;
  assert.equal(cache.provider, 'claude');
  assert.equal(cache.model, 'claude-opus-5-5');
  assert.equal(cache.lastAt, Date.parse('2026-11-30T10:01:00Z'));
  assert.equal(cache.ttl, 3_600_000, 'written for an hour, and a later request that only read does not change that');
  assert.equal(cache.ttlKnown, true);
  assert.deepEqual(cache.last, { read: 20_000, write: 400, uncached: 2 });
  assert.deepEqual(cache.total, { read: 20_000, write: 20_400, uncached: 5, requests: 2 });
  assert.equal(cacheFromClaude('nothing here'), undefined);
});

test("Codex's log: one token count per request, cached input apart from the rest", () => {
  const text = [
    line({ timestamp: '2026-11-30T09:00:00Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
    line({ timestamp: '2026-11-30T09:00:05Z', type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 21_645, cached_input_tokens: 14_976, cache_write_input_tokens: 0, output_tokens: 159 } } } }),
    line({ timestamp: '2026-11-30T09:00:06Z', type: 'event_msg', payload: { type: 'token_count', info: null } }),
    line({ timestamp: '2026-11-30T09:02:00Z', type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 22_000, cached_input_tokens: 21_500 } } } }),
  ].join('\n');
  const cache = cacheFromCodex(text)!;
  assert.equal(cache.provider, 'codex');
  assert.equal(cache.model, 'gpt-6.2-sol');
  assert.equal(cache.ttlKnown, false, "OpenAI's lifetime is a usual figure, not a stated one");
  assert.deepEqual(cache.last, { read: 21_500, write: 0, uncached: 500 });
  assert.equal(cache.total.requests, 2);
  assert.equal(cache.total.read, 14_976 + 21_500);
});

test('live reports add up, and a request on the other agent starts the count over', () => {
  const first = addReport(undefined, 'claude', claudeReport({ input_tokens: 1, cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 100 } }, 1000)!);
  assert.equal(first.ttl, 300_000);
  const second = addReport(first, 'claude', claudeReport({ input_tokens: 1, cache_read_input_tokens: 100 }, 2000)!);
  assert.equal(second.ttl, 300_000);
  assert.equal(second.total.requests, 2);
  const codex = addReport(second, 'codex', codexReport({ inputTokens: 50, cachedInputTokens: 40 }, 3000)!);
  assert.deepEqual(codex.total, { read: 40, write: 0, uncached: 10, requests: 1 });
  assert.equal(codex.ttlKnown, false);
});
