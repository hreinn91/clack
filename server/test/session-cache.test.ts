import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'clack-reopen-')));
const cwd = join(data, 'sessions', 'test');
mkdirSync(cwd, { recursive: true });
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_IDLE_MINUTES = '20';
process.env.CLACK_TOKEN = 'test-token';
process.env.CLACK_CODEX = 'on';
process.env.CLAUDE_CONFIG_DIR = join(data, 'claude');
after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));

const { liveSession, openSession } = await import('../src/sessions.ts');
const { saveSegments } = await import('../src/chats.ts');
const { claude } = await import('../src/agents/claude/index.ts');
const { codex } = await import('../src/agents/codex/index.ts');
const { projectDirName } = await import('../src/agents/claude/relocate.ts');

test('an unchanged Claude log is reused after a long read, but an external append is visible', async (t) => {
  // Looking for the deleted conversation must not start a real Codex app-server.
  t.mock.method(codex, 'find', async () => undefined);
  const sessionId = randomUUID();
  const dir = join(data, 'claude', 'projects', projectDirName(cwd));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, sessionId + '.jsonl');
  const first = randomUUID();
  const line = (uuid: string, parentUuid: string | null, content: string) => JSON.stringify({
    uuid, parentUuid, sessionId, cwd, type: 'user', timestamp: new Date().toISOString(),
    message: { role: 'user', content },
  }) + '\n';
  writeFileSync(file, line(first, null, 'one'));
  const reads = t.mock.method(claude, 'history');
  const chat = await openSession(sessionId);
  assert.equal(chat.items.length, 1);
  const viewer = () => {};
  chat.subscribe(viewer);
  chat.lastSeen = chat.lastActivity = Date.now() - 21 * 60_000;
  chat.unsubscribe(viewer);
  assert.equal(await openSession(sessionId), chat);
  assert.equal(reads.mock.callCount(), 1);

  chat.subscribe(viewer);
  appendFileSync(file, line(randomUUID(), first, 'two'));
  assert.equal(await openSession(sessionId), chat, 'another window still has this session');
  chat.unsubscribe(viewer);
  const [a, b] = await Promise.all([openSession(sessionId), openSession(sessionId)]);
  assert.equal(a, b);
  assert.equal(a.items.length, 2);
  assert.equal(reads.mock.callCount(), 2);
  assert.equal(liveSession(sessionId), a);

  a.lastSeen = a.lastActivity = Date.now() - 21 * 60_000;
  assert.notEqual(await openSession(sessionId), a, 'the idle window has expired');
  unlinkSync(file);
  await assert.rejects(openSession(sessionId), /Session not found/);
  assert.equal(liveSession(sessionId), undefined);
});

test('every segment is checked, including same-length edits and failed reads', async (t) => {
  const chatId = randomUUID();
  const parts = [claude, codex].map(({ provider }) => ({ provider, sessionId: randomUUID(), startedAt: Date.now() }));
  saveSegments(chatId, parts, { cwd });
  for (const agent of [claude, codex]) {
    t.mock.method(agent, 'find', async (sessionId: string) => ({
      provider: agent.provider, sessionId, cwd, lastModified: 1, archived: false, transcriptPath: join(data, sessionId),
    }));
    t.mock.method(agent, 'cacheHistory', async () => undefined);
    t.mock.method(agent, 'history', async () => []);
  }
  const earlier = join(data, parts[0]!.sessionId);
  const latest = join(data, parts[1]!.sessionId);
  writeFileSync(earlier, 'a');
  writeFileSync(latest, 'b');
  const original = await openSession(chatId);
  assert.equal(await openSession(chatId), original);
  writeFileSync(earlier, 'c');
  utimesSync(earlier, 100, 100);
  const changed = await openSession(chatId);
  assert.notEqual(changed, original);
  assert.equal(await openSession(chatId), changed);
  appendFileSync(latest, 'd');
  const next = await openSession(chatId);
  assert.notEqual(next, changed);
  unlinkSync(latest);
  const missing = await openSession(chatId);
  assert.notEqual(missing, next);
  assert.notEqual(await openSession(chatId), missing, 'unverifiable histories are retried');
});
