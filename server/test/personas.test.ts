import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importPersonas, restoreReplyPersonas, selectPersona, type PersonaRoster } from '../src/personas.ts';
import type { Item } from '../../shared/protocol.ts';
import { itemsFromTurns } from '../src/agents/codex/items.ts';
import type { Turn } from '../src/agents/codex/protocol.ts';
import { codexTurnAuthors } from '../src/stats/sources.ts';

test('draws all 32 portraits before recycling them, with a new name and face at each switch', () => {
  const roster: PersonaRoster = [];
  for (let i = 0; i < 80; i++) {
    const previous = roster.at(-1)?.persona;
    const next = selectPersona(roster);
    assert.notEqual(next.name, previous?.name);
    assert.notEqual(next.portrait, previous?.portrait);
    assert.ok(next.portrait >= 0 && next.portrait < 32);
  }
  assert.equal(new Set(roster.slice(0, 32).map(entry => entry.persona.portrait)).size, 32);
  assert.equal(new Set(roster.slice(0, 40).map(entry => entry.persona.name)).size, 40);
});

test('older histories gain a cast at their recorded model changes, even with no timestamps', () => {
  const items: Item[] = ['astra', 'astra', 'sol', 'astra'].map((model, i) => ({ kind: 'text', id: String(i), text: 'reply', model }));
  const roster = importPersonas(items, 'codex', 'astra');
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
  const { LiveSession } = await import('../src/sessions.ts');
  const prefs = { provider: 'codex' as const, model: 'gpt-6.2-astra', effort: 'high' };
  const session = new LiveSession({ chatId: 'sample', cwd: dir, prefs, segments: [] });
  t.mock.method(session, 'log', () => {});
  const astra = session.meta().persona!;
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
  assert.deepEqual(saved.personas.sample.map((entry: { firstItem: string }) => entry.firstItem), ['one', 'two', 'three']);
  assert.deepEqual(saved.sessions.sample, prefs);
  const items = session.items.map(({ persona, ...item }) => item);
  const reopened = new LiveSession({ chatId: 'sample', cwd: dir, prefs, segments: [], items });
  assert.deepEqual(reopened.meta().persona, next);
  assert.deepEqual(reopened.items.map(item => item.persona), [astra, sol, next]);
});
