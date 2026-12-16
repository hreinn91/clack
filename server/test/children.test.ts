import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { PermissionRequest, ServerMessage } from '../../shared/protocol.ts';

// Sub sessions, without any agent at work: Clack's limit on chats working at
// once is set to none, so the children it starts stay queued and no agent
// process is ever started. The person's answers are given as the UI would.

const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-children-')));
const data = join(base, 'data');
const sessions = join(data, 'sessions');
for (const name of ['lead', 'repo-a', 'repo-b', 'repo-c']) mkdirSync(join(sessions, name), { recursive: true });
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
process.env.CLACK_CODEX = 'off';
// No conversations of the person's own are read, and the plan is not asked about.
process.env.CLAUDE_CONFIG_DIR = join(base, 'claude');
process.env.CLACK_CHILD_CHATS_USAGE = '100';
process.env.CLACK_CHILD_CHATS_TOTAL = '4';

const { config } = await import('../src/config.ts');
config.children.allRunning = 0;
const { createSession, deleteChat } = await import('../src/sessions.ts');
const { runFamilyTool } = await import('../src/children.ts');
const family = await import('../src/family.ts');
const { chatName, AVATARS } = await import('../../shared/names.mts');
const { nameOf } = await import('../src/children.ts');
const { personaOf } = await import('../src/sessions.ts');
const { parseReports, reportsMessage, stripBrief, withBrief } = await import('../src/agents/briefs.ts');
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

/** Runs a tool and answers the card it shows, if it shows one, the way the person would. */
async function withAnswer(chatId: string, name: string, args: Record<string, unknown>, answer?: (request: PermissionRequest) => [Parameters<typeof parent.resolvePermission>[1], Record<string, string>?]) {
  let asked: PermissionRequest | undefined;
  const listen = (msg: ServerMessage) => {
    if (msg.t === 'event' && msg.event.t === 'permission') {
      asked = msg.event.request;
      const [decision, answers] = answer!(asked);
      setTimeout(() => parent.resolvePermission(asked!.id, decision, answers), 0);
    }
  };
  parent.subscribe(listen);
  try {
    const text = await runFamilyTool(chatId, name, args);
    return { text, asked };
  } finally {
    parent.unsubscribe(listen);
  }
}

const parent = createSession(join(sessions, 'lead'), 'claude');
await parent.rename('Release prep');

const two = [
  { folder: 'repo-a', title: 'Bump the logger', task: 'Update the logger to version 3 and run the tests; report what changed.' },
  { folder: 'repo-b', title: 'Bump the logger', task: 'Update the logger to version 3 and run the tests; report what changed.', model: 'claude-haiku-5-5' },
];

test('what passes between the chats is read back as what it is', () => {
  const persona = { name: 'Vela Volt', portrait: 7 };
  const sent = withBrief('Do the thing in full.', { chatId: parent.sessionId, provider: 'claude', model: 'claude-opus-5-5', persona, title: 'Release prep' });
  // The sub session is told who started it by the avatar name.
  assert.match(sent, /another Clack chat, Vela Volt/);
  assert.deepEqual(stripBrief(sent), { text: 'Do the thing in full.', from: { chatId: parent.sessionId, provider: 'claude', model: 'claude-opus-5-5', persona } });
  assert.deepEqual(stripBrief('Just a message'), { text: 'Just a message' });

  const reports = [
    { chatId: '11111111-1111-4111-8111-111111111111', status: 'done' as const, summary: '## Done\nBumped it; tests pass.', name: 'Kira Kick' },
    { chatId: '22222222-2222-4222-8222-222222222222', status: 'blocked' as const, summary: 'No access to the registry.', unreported: true, name: 'Jett Jackal' },
  ];
  assert.deepEqual(parseReports(reportsMessage(reports)), reports);
  assert.equal(parseReports('Nothing here'), undefined);
});

test('a chat goes by its avatar, and one without an avatar gets a name from its id', () => {
  assert.equal(nameOf(parent.sessionId), parent.persona.name);
  assert.ok(AVATARS.claude.lead.some(a => a.name === parent.persona.name));
  const unknown = '33333333-3333-4333-8333-333333333333';
  assert.equal(chatName(unknown), chatName(unknown.toUpperCase()));
  assert.ok(AVATARS.claude.lead.some(a => a.name === nameOf(unknown)));
});

test('sub sessions are only started where and how the parent may', async () => {
  const refuse = async (chats: unknown[], pattern: RegExp) => {
    await assert.rejects(runFamilyTool(parent.sessionId, 'start_chats', { chats }), pattern);
  };
  await refuse([{ folder: 'lead', title: 'Here', task: 'Do the work in the lead folder itself, please.' }], /this chat's own folder/);
  await refuse([{ folder: 'nowhere', title: 'Lost', task: 'Do the work in a folder that is not there.' }], /no folder|folders Clack manages/);
  await refuse([{ folder: base, title: 'Outside', task: 'Do the work in a folder Clack does not manage.' }], /not in data\/sessions|folders Clack manages/);
  await refuse([{ folder: 'repo-a', title: 'Short', task: 'Do it.' }], /written out/);
  await parent.setMode('default');
  await refuse([{ folder: 'repo-a', title: 'Looser', task: 'Update the logger and run the tests.', mode: 'auto' }], /more freedom/);
  await parent.setMode('plan');
  await refuse(two, /Plan mode/);
  await parent.setMode('default');
});

test('the person is asked first, and can hold off or say more', async () => {
  await parent.setMode('default');
  const held = await withAnswer(parent.sessionId, 'start_chats', { chats: two, reason: 'One per repository.' }, () => ['deny']);
  assert.equal(held.asked?.spawn?.chats.length, 2);
  assert.equal(held.asked?.spawn?.reason, 'One per repository.');
  assert.equal(held.asked?.spawn?.chats[1]?.model, 'claude-haiku-5-5');
  assert.match(held.text, /hold off/);
  assert.equal(family.childrenOf(parent.sessionId).length, 0);

  const told = await withAnswer(parent.sessionId, 'start_chats', { chats: two }, () => ['deny', { note: 'Use Haiku for both.' }]);
  assert.match(told.text, /Use Haiku for both\./);
  assert.match(told.text, /call start_chats again/);
  assert.equal(family.childrenOf(parent.sessionId).length, 0);
});

test('approved children are started in their folders, queued for a free place', async () => {
  await parent.setMode('default');
  const started = await withAnswer(parent.sessionId, 'start_chats', { chats: two }, () => ['allow']);
  assert.match(started.text, /Started 2 sub sessions/);
  assert.match(started.text, /\[clack-children chat=[0-9a-f-]{36} ids=/);
  const kids = family.childrenOf(parent.sessionId);
  assert.equal(kids.length, 2);
  const relatives = [parent.sessionId, ...kids.map(([id]) => id)].map((id) => personaOf(id)!);
  assert.ok(AVATARS.claude.lead.some(p => p.name === parent.persona.name));
  for (const [id] of kids) assert.ok(AVATARS.claude.sidekick.some(p => p.name === nameOf(id)));
  assert.equal(new Set(relatives.map((persona) => persona.name)).size, 3, 'the parent and its sub sessions have different names');
  assert.equal(new Set(relatives.map((persona) => persona.portrait)).size, 3, 'and different portraits');
  for (const [, entry] of kids) {
    assert.equal(entry.queued, true);
    assert.equal(entry.mode, 'default', 'a child gets its parent mode');
    assert.equal(entry.parentTitle, 'Release prep');
  }
  assert.equal(kids[1]![1].model, 'claude-haiku-5-5');
  assert.equal(kids[0]![1].folder, 'repo-a');

  const list = await runFamilyTool(parent.sessionId, 'list_child_chats', {});
  assert.match(list, /queued/);
  assert.match(list, new RegExp(nameOf(kids[0]![0])));

  // The header lists them.
  assert.equal(parent.meta().children?.length, 2);
  assert.equal(parent.meta().children?.[0]?.status, 'queued');
});

test('a few in Auto mode start without asking, and the total is limited', async () => {
  await parent.setMode('auto');
  const quiet = await withAnswer(parent.sessionId, 'start_chats', { chats: [{ folder: 'repo-c', title: 'Docs pass', task: 'Read the README and fix its spelling mistakes.' }] }, () => {
    throw new Error('Auto mode should not ask for one chat');
  });
  assert.equal(quiet.asked, undefined);
  assert.equal(family.childrenOf(parent.sessionId).length, 3);
  await assert.rejects(runFamilyTool(parent.sessionId, 'start_chats', { chats: two }), /4 sub sessions in all/);
});

test('children cannot start their own, and only children report back', async () => {
  const [child] = family.childrenOf(parent.sessionId)[0]!;
  await assert.rejects(runFamilyTool(child, 'start_chats', { chats: two }), /cannot start chats of its own/);
  await assert.rejects(runFamilyTool(parent.sessionId, 'report_to_parent', { status: 'done', summary: 'x' }), /no parent/);
  const reported = await runFamilyTool(child, 'report_to_parent', { status: 'blocked', summary: 'The registry needs a token.' });
  assert.match(reported, new RegExp(nameOf(parent.sessionId)));
  assert.equal(family.childEntry(child)?.report?.status, 'blocked');
  assert.equal(family.childEntry(child)?.delivered, false);
});

test('stopping children that wait for a place means they are not started', async () => {
  const [first, second] = family.childrenOf(parent.sessionId).map(([id]) => id);
  const one = await runFamilyTool(parent.sessionId, 'stop_chats', { chats: [nameOf(second!)] });
  assert.match(one, new RegExp(`Stopped: ${nameOf(second!)}`));
  assert.equal(family.childEntry(second!)?.queued, undefined);
  assert.equal(family.childEntry(second!)?.stopped, true);
  // The agent that stopped it knows: nothing is passed on to it about this one.
  assert.equal(family.childEntry(second!)?.delivered, true);
  const rest = await runFamilyTool(parent.sessionId, 'stop_chats', {});
  assert.doesNotMatch(rest, new RegExp(nameOf(second!)));
  assert.equal(family.childEntry(first!)?.stopped, true);
  await assert.rejects(runFamilyTool(parent.sessionId, 'send_to_chat', { chat: 'Nobody', message: 'Hello' }), /not a chat this chat started/);
});

test('a deleted sub session leaves its parent', async () => {
  const before = family.childrenOf(parent.sessionId).map(([id]) => id);
  await deleteChat(before[0]!);
  const after = family.childrenOf(parent.sessionId).map(([id]) => id);
  assert.deepEqual(after, before.slice(1));
  assert.equal(family.childEntry(before[0]!), undefined);
  assert.equal(parent.meta().children?.length, after.length);
});
