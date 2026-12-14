import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importPersonas, restoreReplyPersonas, selectPersona, type PersonaRoster } from '../src/personas.ts';
import { CAST, catalogPersona } from '../../shared/names.mts';
import type { Item } from '../../shared/protocol.ts';
import { itemsFromTurns } from '../src/agents/codex/items.ts';
import type { Turn } from '../src/agents/codex/protocol.ts';
import { codexTurnAuthors } from '../src/stats/sources.ts';

test('each role has fixed name and portrait pairs and exhausts its cast before repeating', () => {
  for (const role of ['villain', 'henchman'] as const) {
    const roster: PersonaRoster = [];
    for (let i = 0; i < 80; i++) {
      const previous = roster.at(-1)?.persona;
      const next = selectPersona(roster, { role });
      assert.notEqual(next.portrait, previous?.portrait);
      assert.ok(CAST[role].some(p => p.name === next.name && p.portrait === next.portrait));
    }
    const count = CAST[role].length;
    assert.equal(new Set(roster.slice(0, count).map(entry => entry.persona.name)).size, count);
  }
  assert.equal(new Set([...CAST.villain, ...CAST.henchman].map(p => p.name)).size, 64);
  assert.deepEqual(CAST.henchman[0], { name: 'Ruckus Redcrest', portrait: 32 });
  assert.equal(CAST.villain.length, 32);
});

test('new chats prefer the free character and siblings stay distinct when the global cast is full', () => {
  const others = CAST.villain.slice(1).map(p => p.portrait);
  assert.deepEqual(selectPersona([], { role: 'villain', occupied: others }), CAST.villain[0]);
  const all = CAST.henchman.map(p => p.portrait);
  const henchman = selectPersona([], { role: 'henchman', occupied: all, siblings: all.slice(1) });
  assert.deepEqual(henchman, CAST.henchman[0]);
});

test('retired signatures migrate to fixed pairs and henchmen keep their slots in forks', () => {
  assert.deepEqual(catalogPersona({ name: 'Lord Nightmantle', portrait: 0 }, 'villain'), CAST.villain[0]);
  assert.deepEqual(catalogPersona({ name: 'Brick Smallhat', portrait: 32 }, 'villain'), CAST.henchman[0]);
  assert.deepEqual(catalogPersona({ name: 'Stitch Eightlegs', portrait: 63 }, 'henchman'), CAST.henchman[31]);
  assert.deepEqual(catalogPersona({ name: 'Dame Wickspite', portrait: 64 }, 'villain'), CAST.villain[0]);
  const legacy = { name: 'Vela Volt', portrait: 7 };
  assert.deepEqual(catalogPersona(legacy, 'villain'), CAST.villain[7]);
  assert.deepEqual(catalogPersona(legacy, 'henchman'), CAST.henchman[7]);
  assert.deepEqual(catalogPersona(CAST.henchman[7]!, 'villain'), CAST.henchman[7]);
});

test('older histories gain a cast at their recorded model changes, even with no timestamps', () => {
  const items: Item[] = ['astra', 'astra', 'sol', 'astra'].map((model, i) => ({ kind: 'text', id: String(i), text: 'reply', model }));
  const roster = importPersonas(items, 'codex', 'astra', { role: 'villain' });
  assert.equal(roster.length, 3);
  restoreReplyPersonas(items, roster);
  assert.deepEqual(items.map(item => item.persona), [roster[0]!.persona, roster[0]!.persona, roster[1]!.persona, roster[2]!.persona]);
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
  const dir = mkdtempSync(join(tmpdir(), 'clack-personas-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.CLACK_DATA_DIR = dir;
  process.env.CLACK_TOKEN = 'test-token';
  writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ personas: {
    legacy: [{ since: 123, firstItem: 'old-reply', persona: { name: 'Kiko Clash', portrait: 4 } }],
    another: [{ since: 100, firstItem: 'old-turn', persona: { name: 'Vela Volt', portrait: 4 } }],
  } }));
  const { LiveSession } = await import('../src/sessions.ts');
  const prefs = { provider: 'codex' as const, model: 'gpt-6.2-astra', effort: 'high' };
  const session = new LiveSession({ chatId: 'sample', cwd: dir, prefs, segments: [] });
  t.mock.method(session, 'log', () => {});
  const astra = session.meta().persona!;
  const second = new LiveSession({ chatId: 'other', cwd: dir, prefs, segments: [] });
  assert.notEqual(second.persona.name, astra.name);
  assert.notEqual(astra.name, CAST.villain[4]!.name, 'the migrated chat already has this villain');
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
  assert.deepEqual(saved.personas.legacy[0], { since: 123, firstItem: 'old-reply', persona: CAST.villain[4] });
  assert.notDeepEqual(saved.personas.legacy.at(-1).persona, saved.personas.another.at(-1).persona);
  assert.deepEqual(saved.personas.sample.map((entry: { firstItem: string }) => entry.firstItem), ['one', 'two', 'three']);
  assert.deepEqual(saved.sessions.sample, prefs);
  const items = session.items.map(({ persona, ...item }) => item);
  const reopened = new LiveSession({ chatId: 'sample', cwd: dir, prefs, segments: [], items });
  assert.deepEqual(reopened.meta().persona, next);
  assert.deepEqual(reopened.items.map(item => item.persona), [astra, sol, next]);
});
