import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// A chat named before its first message keeps that name once the message is
// sent, even when Claude's record of the conversation is not written yet as it
// starts replying (and its own title would be the first message).

const data = realpathSync(mkdtempSync(join(tmpdir(), 'clack-early-name-')));
const cwd = join(data, 'sessions', 'test');
mkdirSync(cwd, { recursive: true });
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN = 'test-token';
process.env.CLAUDE_CONFIG_DIR = join(data, 'claude');
after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));

const { listSummaries, openSession } = await import('../src/sessions.ts');
const { recordOf, saveSegments, startChat, noteChat } = await import('../src/chats.ts');
const { claude } = await import('../src/agents/claude/index.ts');
const { projectDirName } = await import('../src/agents/claude/relocate.ts');
const { backends } = await import('../src/agents/registry.ts');

/** Claude's own file for a conversation, holding just the first message. */
function claudeFile(sessionId: string, text: string): void {
  const dir = join(data, 'claude', 'projects', projectDirName(cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), JSON.stringify({
    uuid: randomUUID(), parentUuid: null, sessionId, cwd, type: 'user', timestamp: new Date().toISOString(),
    message: { role: 'user', content: text },
  }) + '\n');
}

test('a Claude chat keeps its record, and so its name, only when it was named first', () => {
  const named = randomUUID();
  startChat(named, { cwd, provider: 'claude' });
  noteChat(named, { title: 'Weather notes' });
  const segment = { provider: 'claude' as const, sessionId: named, startedAt: Date.now() };
  saveSegments(named, [segment], { cwd, title: 'Weather notes', named: true });
  assert.equal(recordOf(named)?.title, 'Weather notes');
  assert.deepEqual(recordOf(named)?.segments, [segment]);

  const unnamed = randomUUID();
  startChat(unnamed, { cwd, provider: 'claude' });
  saveSegments(unnamed, [{ provider: 'claude', sessionId: unnamed, startedAt: Date.now() }], { cwd, title: 'check the gauge' });
  assert.equal(recordOf(unnamed), undefined, 'left to Claude, as before');
});

test('named before the first message: the name stays, and Claude is given it once it can take it', async (t) => {
  // Only Claude's list is read: the other agents' would start their programs.
  for (const other of backends()) if (other !== claude) t.mock.method(other, 'list', async () => []);
  const chatId = randomUUID();
  startChat(chatId, { cwd, provider: 'claude' });
  const chat = await openSession(chatId);
  await chat.rename('Weather notes');

  // The first reply starts before Claude has saved the conversation: the rename is refused.
  const renames: string[] = [];
  let saved = false;
  t.mock.method(claude, 'rename', async (sessionId: string, title: string) => {
    renames.push(`${sessionId === chatId ? 'chat' : sessionId}: ${title}`);
    if (!saved) throw new Error(`Session ${sessionId} not found`);
  });
  (chat as unknown as { run: { provider: string; sessionId: string } }).run = { provider: 'claude', sessionId: chatId };
  chat.saved();
  claudeFile(chatId, 'check the rain-gauge readings for gaps');
  await new Promise((resolve) => setImmediate(resolve));

  const listed = (await listSummaries()).find((s) => s.sessionId === chatId);
  assert.equal(listed?.title, 'Weather notes', 'not the first message');
  assert.deepEqual(renames, ['chat: Weather notes']);

  // By the end of the turn Claude has the conversation, and the name goes to it.
  saved = true;
  chat.turnEnded();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(renames, ['chat: Weather notes', 'chat: Weather notes']);
  chat.turnEnded();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(renames.length, 2, 'once it took, it is not asked again');
});
