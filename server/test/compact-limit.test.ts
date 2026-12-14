import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// A chat's own auto-compact limit, with Codex: the thread is loaded with it,
// and loaded again when it changes, between turns. A stand-in app-server
// writes down what it is asked, so no real Codex runs.

const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-compact-limit-')));
const work = join(base, 'data', 'sessions', 'work');
mkdirSync(work, { recursive: true });
const asked = join(base, 'asked.jsonl');

const fake = join(base, 'fake-codex.mjs');
writeFileSync(
  fake,
  `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\\n');
const notify = (method, params) => send({ method, params });
const THREAD = '019a0000-0000-7000-8000-0000000000c1';
const breakdown = (total) => ({ totalTokens: total, inputTokens: total, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 });
let loaded = false;
let turns = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const p = msg.params ?? {};
  appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ method: msg.method, config: p.config }) + '\\n');
  const ok = (result) => send({ id: msg.id, result });
  if (msg.method === 'initialize') return ok({ userAgent: 'fake' });
  if (msg.method === 'model/list') return ok({ data: [{ id: 'gpt-fake', model: 'gpt-fake', displayName: 'GPT Fake', description: '', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }], defaultReasoningEffort: 'low', isDefault: true }] });
  if (msg.method === 'thread/start' || msg.method === 'thread/resume') {
    loaded = true;
    return ok({ thread: { id: THREAD }, model: 'gpt-fake' });
  }
  if (msg.method === 'thread/unsubscribe') {
    ok({ status: 'unsubscribed' });
    // Put away a moment later, as Codex does with no unload delay.
    return setTimeout(() => (loaded = false), 150);
  }
  if (msg.method === 'thread/loaded/list') return ok({ data: loaded ? [THREAD] : [] });
  if (msg.method === 'thread/backgroundTerminals/list') return ok({ data: [] });
  if (msg.method !== 'turn/start') return ok({});
  const turnId = 'turn-' + ++turns;
  const text = p.input?.[0]?.text ?? '';
  ok({ turn: { id: turnId, status: 'inProgress', items: [], error: null } });
  notify('turn/started', { threadId: THREAD, turn: { id: turnId, status: 'inProgress', items: [], error: null } });
  setTimeout(() => {
    notify('thread/tokenUsage/updated', { threadId: THREAD, turnId, tokenUsage: { total: breakdown(120000), last: breakdown(120000), modelContextWindow: 400000 } });
    notify('turn/completed', { threadId: THREAD, turn: { id: turnId, status: 'completed', items: [], error: null } });
  }, text.includes('slowly') ? 400 : 20);
});
`,
);
chmodSync(fake, 0o755);

process.env.CLACK_DATA_DIR = join(base, 'data');
process.env.CLACK_TOKEN ??= 'test-token';
process.env.CLAUDE_CONFIG_DIR = join(base, 'claude');
process.env.CODEX_HOME = join(base, 'codex');
process.env.CLACK_CODEX = 'on';
process.env.CLACK_CODEX_PATH = fake;
process.env.CLACK_CLAUDE_PATH = '/usr/bin/false';

const { createSession, setCompactLimit } = await import('../src/sessions.ts');
const { appServer } = await import('../src/agents/codex/appserver.ts');

after(() => {
  appServer.stop();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const until = async (done: () => boolean) => {
  for (let i = 0; i < 150 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
};

type Asked = { method: string; config?: Record<string, unknown> };
const requests = (): Asked[] => readFileSync(asked, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Asked);
const loads = () => requests().filter((r) => r.method === 'thread/start' || r.method === 'thread/resume');
const saved = () => JSON.parse(readFileSync(join(base, 'data', 'preferences.json'), 'utf8')).compactLimits as Record<string, number>;

test('a Codex chat is loaded with its own auto compact token limit, and again when it changes', async () => {
  const chat = createSession(work, 'codex');
  assert.equal(chat.meta().compactLimit, null);

  chat.prompt('Hello');
  await until(() => chat.state !== 'running');
  let [first] = loads();
  assert.equal(first?.method, 'thread/start');
  assert.equal(first?.config?.thread_unload_delay_secs, 0, 'Codex puts the thread away as soon as Clack lets go of it');
  assert.equal('model_auto_compact_token_limit' in (first?.config ?? {}), false, 'left to Codex');

  // Nothing going on: the thread is let go of now, and loaded with the limit by the next message.
  await chat.setCompactLimit(300_000);
  assert.equal(chat.meta().compactLimit, 300_000);
  assert.equal(chat.meta().compactPending, undefined);
  assert.equal(saved()[chat.sessionId], 300_000, 'kept across restarts');
  assert.ok(requests().some((r) => r.method === 'thread/unsubscribe'));
  const detail = await chat.contextDetail();
  assert.equal(detail.autoCompactAt, 300_000);
  assert.equal(detail.window, 400_000);

  chat.prompt('And again');
  await until(() => chat.state !== 'running');
  const resumed = loads().at(-1);
  assert.equal(resumed?.method, 'thread/resume');
  assert.equal(resumed?.config?.model_auto_compact_token_limit, 300_000);

  // Chosen mid-turn: it waits for the turn, then the next message loads the thread with it.
  chat.prompt('Take this one slowly');
  await until(() => chat.state === 'running');
  await chat.setCompactLimit(null);
  assert.equal(chat.meta().compactPending, true);
  const before = loads().length;
  await until(() => chat.state !== 'running');
  chat.prompt('Now with Auto');
  await until(() => chat.state !== 'running');
  assert.equal(loads().length, before + 1);
  assert.equal('model_auto_compact_token_limit' in (loads().at(-1)?.config ?? {}), false);
  assert.equal(chat.meta().compactPending, undefined);
  assert.equal(chat.sessionId in saved(), false, 'Auto is not written down');
  [first] = loads();
  assert.equal(first?.method, 'thread/start', 'still the same thread');
});

test('only a whole number of tokens in range is taken', async () => {
  const chat = createSession(work, 'codex');
  for (const limit of [99_999, 10_000_001, 250_000.5, '300000', -1]) {
    await assert.rejects(setCompactLimit(chat.sessionId, limit), /whole number of tokens/, String(limit));
  }
  await setCompactLimit(chat.sessionId, 150_000);
  assert.equal(chat.meta().compactLimit, 150_000);
});
