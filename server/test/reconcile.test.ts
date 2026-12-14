import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcile, sameValue } from '../../web/src/lib/reconcile.ts';

type Chat = { sessionId: string; title: string; running: boolean; persona?: { name: string; portrait?: string } };
const byId = (chat: Chat) => chat.sessionId;
const chat = (sessionId: string, title = sessionId, extra: Partial<Chat> = {}): Chat => ({ sessionId, title, running: false, ...extra });

test('an identical list comes back as the list already shown', () => {
  const shown = [chat('a'), chat('b', 'B', { persona: { name: 'Astra' } })];
  const fresh = [chat('a'), chat('b', 'B', { persona: { name: 'Astra' } })];
  assert.equal(reconcile(shown, fresh, byId), shown);
});

test('unchanged entries are kept as the same objects, changed ones are the new ones', () => {
  const shown = [chat('a'), chat('b'), chat('c')];
  const next = reconcile(shown, [chat('a'), chat('b', 'Renamed'), chat('c')], byId);
  assert.notEqual(next, shown);
  assert.equal(next[0], shown[0]);
  assert.notEqual(next[1], shown[1]);
  assert.equal(next[1]!.title, 'Renamed');
  assert.equal(next[2], shown[2]);
});

test('a change deep inside an entry is caught', () => {
  const shown = [chat('a', 'A', { persona: { name: 'Astra', portrait: 'one.png' } })];
  const next = reconcile(shown, [chat('a', 'A', { persona: { name: 'Astra', portrait: 'two.png' } })], byId);
  assert.notEqual(next, shown);
  assert.equal(next[0]!.persona!.portrait, 'two.png');
});

test('added, removed and moved chats make a new list, keeping the unchanged objects', () => {
  const shown = [chat('a'), chat('b'), chat('c')];
  const added = reconcile(shown, [chat('new'), chat('a'), chat('b'), chat('c')], byId);
  assert.deepEqual(added.map(byId), ['new', 'a', 'b', 'c']);
  assert.equal(added[1], shown[0]);

  const removed = reconcile(shown, [chat('a'), chat('c')], byId);
  assert.deepEqual(removed.map(byId), ['a', 'c']);
  assert.equal(removed[1], shown[2]);

  // The same chats in another order (one moved to the top): a new list of the same objects.
  const moved = reconcile(shown, [chat('c'), chat('a'), chat('b')], byId);
  assert.notEqual(moved, shown);
  assert.deepEqual(moved, [shown[2], shown[0], shown[1]]);
});

test('sameValue treats a missing field and an undefined one alike, and nothing else', () => {
  assert.ok(sameValue({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(sameValue([1, { x: [2, 3] }], [1, { x: [2, 3] }]));
  assert.ok(!sameValue({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(!sameValue({ a: 1 }, { a: '1' }));
  assert.ok(!sameValue([1, 2], [2, 1]));
  assert.ok(!sameValue([], {}));
  assert.ok(!sameValue(null, {}));
  assert.ok(sameValue(Number.NaN, Number.NaN));
});
