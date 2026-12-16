import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importAvatars, restoreReplyAvatars, selectAvatar, type AvatarRoster } from '../src/avatars.ts';
import { AVATARS, avatarInfo, catalogAvatar, chatName } from '../../shared/names.mts';
import type { Item } from '../../shared/protocol.ts';
import { itemsFromTurns } from '../src/agents/codex/items.ts';
import type { Turn } from '../src/agents/codex/protocol.ts';
import { codexTurnAuthors } from '../src/stats/sources.ts';

const providers = ['claude', 'codex', 'antigravity'] as const;
const roles = ['lead', 'sidekick'] as const;

test('each family and role has a unique sheet, exhausts it before repeating, and keeps name/portrait pairs', () => {
  const names = new Set<string>();
  const portraits = new Set<number>();
  for (const provider of providers) for (const role of roles) {
    const pool = AVATARS[provider][role];
    assert.equal(pool.length, 16);
    assert.ok(pool.some(p => p.name === chatName('chat', role, provider)));
    for (const avatar of pool) {
      names.add(avatar.name);
      portraits.add(avatar.portrait);
      assert.deepEqual(avatarInfo(avatar.portrait), { provider, role, name: avatar.name });
      assert.equal(catalogAvatar(avatar, provider, role), avatar);
      assert.match(avatar.name, /^[a-z ]{1,40}$/i, 'name must round-trip in a parent task');
    }
    const roster: AvatarRoster = [];
    for (let i = 0; i < 40; i++) {
      const previous = roster.at(-1)?.persona;
      const next = selectAvatar(roster, provider, { role });
      assert.notEqual(next.portrait, previous?.portrait);
      assert.ok(pool.includes(next));
    }
    assert.equal(new Set(roster.slice(0, pool.length).map(entry => entry.persona.name)).size, pool.length);
  }
  assert.equal(names.size, 96);
  assert.equal(portraits.size, 96);
});

test('new chats prefer a free avatar and siblings stay distinct when their family is full', () => {
  const others = AVATARS.codex.lead.slice(1).map(p => p.portrait);
  assert.deepEqual(selectAvatar([], 'codex', { role: 'lead', occupied: others }), AVATARS.codex.lead[0]);
  const all = AVATARS.antigravity.sidekick.map(p => p.portrait);
  const sidekick = selectAvatar([], 'antigravity', { role: 'sidekick', occupied: all, siblings: all.slice(1) });
  assert.deepEqual(sidekick, AVATARS.antigravity.sidekick[0]);
});

test('retired signatures migrate by provider and sidekicks keep their role in forks', () => {
  assert.deepEqual(catalogAvatar({ name: 'Emperor Vex', portrait: 0 }, 'claude', 'lead'), AVATARS.claude.lead[0]);
  assert.deepEqual(catalogAvatar({ name: 'Ruckus Redcrest', portrait: 32 }, 'codex', 'lead'), AVATARS.codex.sidekick[0]);
  assert.deepEqual(catalogAvatar({ name: 'Jack Overtime', portrait: 63 }, 'antigravity', 'sidekick'), AVATARS.antigravity.sidekick[15]);
  assert.deepEqual(catalogAvatar({ name: 'Vela Volt', portrait: 7 }, 'codex', 'sidekick'), AVATARS.codex.sidekick[7]);
  assert.deepEqual(catalogAvatar(AVATARS.claude.sidekick[7]!, 'claude', 'lead'), AVATARS.claude.sidekick[7]);
});

test('older histories gain avatars at recorded model changes, even with no timestamps', () => {
  const items: Item[] = ['astra', 'astra', 'sol', 'astra'].map((model, i) => ({ kind: 'text', id: String(i), text: 'reply', model }));
  const roster = importAvatars(items, 'codex', 'astra', { role: 'lead' });
  assert.equal(roster.length, 3);
  assert.equal(restoreReplyAvatars(items, roster, 'codex', 'lead'), false);
  assert.deepEqual(items.map(item => item.persona), [roster[0]!.persona, roster[0]!.persona, roster[1]!.persona, roster[2]!.persona]);
});

test('mixed histories use the provider of each reply, for imports and previously saved avatars', () => {
  for (const role of roles) {
    const items: Item[] = [
      { kind: 'text', id: 'a', text: 'one' },
      { kind: 'divider', id: 's1', from: 'claude', to: 'codex' },
      { kind: 'thinking', id: 'b', text: 'two' },
      { kind: 'text', id: 'c', text: 'still two' },
      { kind: 'divider', id: 's2', from: 'codex', to: 'antigravity' },
      { kind: 'text', id: 'd', text: 'three' },
    ];
    const imported = importAvatars(items, 'antigravity', null, { role });
    const saved = imported.map((entry, index) => ({
      ...entry, persona: { name: 'Old name', portrait: (role === 'sidekick' ? 32 : 0) + index },
    }));
    for (const roster of [imported, saved]) {
      assert.equal(restoreReplyAvatars(items, roster, 'antigravity', role), roster === saved);
      assert.equal(restoreReplyAvatars(items, roster, 'antigravity', role), false, 'stable on reopen');
      assert.deepEqual(roster.map(entry => avatarInfo(entry.persona.portrait)?.provider), providers);
      assert.ok(roster.every(entry => avatarInfo(entry.persona.portrait)?.role === role));
      assert.equal(items[2]?.persona, items[3]?.persona);
      assert.deepEqual(items.filter(i => i.persona).map(i => i.persona!.name), [roster[0], roster[1], roster[1], roster[2]].map(e => e!.persona.name));
    }
  }
});

test('Codex restores per-turn model and effort from its rollout and leaves unknown authors unsigned', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'clack-turn-authors-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rollout.jsonl');
  const authors = [['astra', 'high'], ['sol', 'low'], ['astra', 'xhigh']];
  writeFileSync(path, authors.flatMap(([model, effort], i) => [
    { type: 'turn_context', payload: { ...(i === 0 ? {} : { turn_id: String(i) }), model, effort } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: String(i) } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: String(i) } },
  ]).map((entry) => JSON.stringify(entry)).join('\n'));
  const turns: Turn[] = [0, 1, 2, 3].map((i) => ({
    id: String(i), startedAt: i, completedAt: i, error: null, status: 'completed',
    items: [{ type: 'agentMessage', id: 'reply-' + i, text: 'reply', phase: null }],
  }));
  const items = itemsFromTurns(turns, 'sol', 'low', {}, await codexTurnAuthors(path));
  assert.deepEqual(items.map((item) => [item.model, item.effort]), [...authors, [undefined, undefined]]);
});

test('session snapshots and preferences on disk agree after model and effort changes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'clack-avatars-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.CLACK_DATA_DIR = dir;
  process.env.CLACK_TOKEN = 'test-token';
  process.env.CLACK_CODEX = 'on';
  process.env.CLACK_ANTIGRAVITY = 'on';
  // Two siblings' old slots map to the same sidekick, and other parents
  // already occupy every slot in that family.
  const child = { parent: 'root', provider: 'antigravity' };
  writeFileSync(join(dir, 'family.json'), JSON.stringify({ children: { left: child, right: child } }));
  writeFileSync(join(dir, 'preferences.json'), JSON.stringify({
    sessions: { legacy: { provider: 'codex' }, another: { provider: 'codex' } },
    personas: {
      legacy: [{ since: 123, firstItem: 'old-reply', persona: { name: 'Kiko Clash', portrait: 4 } }],
      another: [{ since: 100, firstItem: 'old-turn', persona: { name: 'Vela Volt', portrait: 4 } }],
      left: [{ since: 1, persona: { name: 'Ruckus Redcrest', portrait: 32 } }],
      right: [{ since: 2, persona: { name: 'Catburglar Kip', portrait: 48 } }],
      ...Object.fromEntries(AVATARS.antigravity.sidekick.map(persona => [persona.name, [{ since: 0, persona }]])),
    },
  }));
  const { LiveSession, createSession } = await import('../src/sessions.ts');
  const prefs = { provider: 'codex' as const, model: 'gpt-6.2-astra', effort: 'high' };
  const session = new LiveSession({ chatId: 'sample', cwd: dir, prefs, segments: [] });
  t.mock.method(session, 'log', () => {});
  const astra = session.meta().persona!;
  assert.ok(AVATARS.codex.lead.includes(astra));
  const second = new LiveSession({ chatId: 'other', cwd: dir, prefs, segments: [] });
  assert.notEqual(second.persona.name, astra.name);
  assert.notEqual(astra.name, AVATARS.codex.lead[4]!.name, 'the migrated chat already has this avatar');
  const reply = (id: string) => session.addItem({ kind: 'thinking', id, text: 'thinking', model: session.model! });
  reply('one');
  await session.configure({ ...prefs, effort: 'xhigh' });
  assert.deepEqual(session.meta().persona, astra);
  session.setActiveModel('astra-resolved');
  assert.deepEqual(session.meta().persona, astra);
  await session.configure({ ...prefs, model: 'gpt-6.2-sol' });
  const sol = session.meta().persona!;
  reply('two');
  await session.configure(prefs);
  const next = session.meta().persona!;
  assert.notEqual(next.name, astra.name);
  assert.notEqual(next.portrait, astra.portrait);
  assert.notEqual(next.name, sol.name);
  assert.notEqual(next.portrait, sol.portrait);
  reply('three');
  const saved = JSON.parse(readFileSync(join(dir, 'preferences.json'), 'utf8'));
  assert.deepEqual(saved.personas.legacy[0], { since: 123, firstItem: 'old-reply', persona: AVATARS.codex.lead[4] });
  assert.notDeepEqual(saved.personas.legacy.at(-1).persona, saved.personas.another.at(-1).persona);
  const left = saved.personas.left.at(-1).persona;
  const right = saved.personas.right.at(-1).persona;
  assert.notDeepEqual(left, right);
  for (const avatar of [left, right]) assert.ok(AVATARS.antigravity.sidekick.some(a => a.name === avatar.name));
  assert.deepEqual(saved.personas.sample.map((entry: { firstItem: string }) => entry.firstItem), ['one', 'two', 'three']);
  assert.deepEqual(saved.sessions.sample, prefs);
  const items = session.items.map(({ persona, ...item }) => item);
  const reopened = new LiveSession({ chatId: 'sample', cwd: dir, prefs, segments: [], items });
  assert.deepEqual(reopened.meta().persona, next);
  assert.deepEqual(reopened.items.map(item => item.persona), [astra, sol, next]);

  await t.test('a sub session follows its own agent across switches and refreshes the parent card', async () => {
    const { addChild } = await import('../src/family.ts');
    await import('../src/children.ts');
    const parent = createSession(dir, 'codex');
    const child = createSession(dir, 'claude', undefined, parent.chatId);
    t.mock.method(child, 'log', () => {});
    addChild(child.chatId, {
      parent: parent.chatId, parentTitle: 'Parent', parentProvider: parent.provider, parentPersona: parent.persona,
      provider: child.provider, at: Date.now(), title: 'Review', task: 'Review', folder: dir, mode: 'default',
    });
    const first = child.persona;
    assert.ok(AVATARS.claude.sidekick.includes(first));
    child.addItem({ kind: 'user', id: 'task', text: 'Review', from: {
      chatId: parent.chatId, provider: parent.provider, persona: { name: 'Emperor Vex', portrait: 0 },
    } });
    const task = child.items[0]!;
    assert.ok(task.kind === 'user' && task.from?.persona === AVATARS.codex.lead[0]);
    child.addItem({ kind: 'thinking', id: 'first', text: 'thinking' });
    const refresh = t.mock.method(parent, 'refresh');
    const gemini = { provider: 'antigravity' as const, model: 'gemini', effort: null };
    await child.configure(gemini, false);
    assert.equal(refresh.mock.callCount(), 1);
    assert.ok(AVATARS.antigravity.sidekick.includes(child.persona));
    const card = parent.meta().children![0]!;
    assert.equal(card.provider, gemini.provider);
    assert.equal(card.model, gemini.model);
    assert.deepEqual(card.persona, child.persona);
    child.addItem({ kind: 'thinking', id: 'second', text: 'thinking' });
    const resumed = new LiveSession({
      chatId: child.chatId, cwd: dir, prefs: gemini, segments: [],
      items: child.items.map(({ persona, ...item }) => item),
    });
    assert.deepEqual(resumed.items.filter(i => i.kind === 'thinking').map(i => i.persona), [first, child.persona]);
    assert.deepEqual(resumed.persona, child.persona);
  });
});
