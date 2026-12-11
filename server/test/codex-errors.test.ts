import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { PlanUsage, ServerMessage } from '../../shared/protocol.ts';

// What Codex sends when the plan's limit is reached mid-turn: an `error`
// notification, then the turn completing as failed with the same error, and a
// sparse rate-limit update. A stand-in app-server plays it back, so no real
// Codex runs. The server used to stop on the `error` notification.

const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-codex-errors-')));
const work = join(base, 'data', 'sessions', 'work');
mkdirSync(work, { recursive: true });

const LIMIT = 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at 1:58 PM.';
const fake = join(base, 'fake-codex.mjs');
writeFileSync(
  fake,
  `#!/usr/bin/env node
import { createInterface } from 'node:readline';
const LIMIT = ${JSON.stringify(LIMIT)};
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\\n');
const notify = (method, params) => send({ method, params });
const window = (used, mins) => ({ usedPercent: used, windowDurationMins: mins, resetsAt: 2000000000 });
const snapshot = (primary, secondary) => ({ limitId: 'codex', limitName: null, primary, secondary, credits: null, planType: 'plus' });
let turns = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  const ok = (result) => send({ id: msg.id, result });
  const p = msg.params ?? {};
  if (msg.method === 'initialize') {
    ok({ userAgent: 'fake' });
    // An error about no thread at all, as well.
    return notify('error', { error: { message: 'Reconnecting', codexErrorInfo: null, additionalDetails: null }, willRetry: true });
  }
  if (msg.method === 'model/list') return ok({ data: [{ id: 'gpt-fake', model: 'gpt-fake', displayName: 'GPT Fake', description: '', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }], defaultReasoningEffort: 'low', isDefault: true }] });
  if (msg.method === 'account/rateLimits/read') return ok({ rateLimits: snapshot(window(97, 300), window(40, 10080)), rateLimitsByLimitId: null });
  if (msg.method === 'thread/start') return ok({ thread: { id: '019a0000-0000-7000-8000-000000000001' }, model: 'gpt-fake' });
  if (msg.method === 'thread/backgroundTerminals/list') return ok({ data: [] });
  if (msg.method !== 'turn/start') return ok({});
  const threadId = p.threadId, turnId = 'turn-' + ++turns;
  ok({ turn: { id: turnId, status: 'inProgress', items: [], error: null } });
  const error = { message: LIMIT, codexErrorInfo: 'usageLimitExceeded', additionalDetails: null };
  setTimeout(() => {
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [], error: null } });
    notify('account/rateLimits/updated', { rateLimits: { ...snapshot(window(100, 300), null), planType: null } });
    notify('error', { error, willRetry: false, threadId, turnId });
    notify('turn/completed', { threadId, turn: { id: turnId, status: 'failed', items: [], error } });
  }, 20);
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

const { createSession } = await import('../src/sessions.ts');
const { appServer } = await import('../src/agents/codex/appserver.ts');
const { codexUsage, mergeUsage } = await import('../src/agents/codex/state.ts');

after(() => {
  appServer.stop();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
};

test('a turn that ends on the plan limit leaves the server running and says so once', async () => {
  const before = await codexUsage(true);
  assert.deepEqual(before.windows.map((window) => window.used), [97, 40]);

  const chat = createSession(work, 'codex');
  const notices: string[] = [];
  chat.subscribe((msg: ServerMessage) => {
    if (msg.t === 'event' && msg.event.t === 'item' && msg.event.item.kind === 'notice') notices.push(msg.event.item.text);
  });
  for (const text of ['Run the checks', 'Please continue']) {
    chat.prompt(text);
    await until(() => chat.state !== 'running');
    assert.equal(chat.state, 'idle');
  }
  // Once per turn: the failed turn's end repeats the error that came just before it.
  assert.deepEqual(notices, [LIMIT, LIMIT]);
  assert.equal(chat.lastOutcome, 'failed');

  // The update named only the five-hour window; the week is still shown.
  const after = await codexUsage();
  assert.deepEqual(after.windows.map((window) => [window.label, window.used]), [['Current 5 hours', 100], ['This week', 40]]);
  assert.equal(after.plan, 'plus');
});

test('a sparse rate-limit update changes only what it names', () => {
  const last: PlanUsage = {
    provider: 'codex',
    available: true,
    plan: 'plus',
    windows: [
      { id: 'session', label: 'Current 5 hours', used: 50 },
      { id: 'week', label: 'This week', used: 20 },
    ],
    credits: { balance: '5', unlimited: false },
    fetchedAt: 0,
  };
  const merged = mergeUsage(last, { limitId: null, limitName: null, primary: null, secondary: { usedPercent: 21, windowDurationMins: 10080, resetsAt: null }, credits: null, planType: null });
  assert.deepEqual(merged.windows.map((window) => window.used), [50, 21]);
  assert.equal(merged.plan, 'plus');
  assert.deepEqual(merged.credits, { balance: '5', unlimited: false });
  // With nothing read before, the update is all there is.
  assert.deepEqual(mergeUsage(undefined, { limitId: null, limitName: null, primary: { usedPercent: 3, windowDurationMins: 300, resetsAt: null }, secondary: null, credits: null, planType: null }).windows.map((window) => window.used), [3]);
});
