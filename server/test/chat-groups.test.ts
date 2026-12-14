import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reuseGroups, type GroupLike } from '../../web/src/lib/chatGroups.ts';

const persona = { name: 'Astra', portrait: 'astra.png' };
const items = Array.from({ length: 6 }, (_, n) => ({ id: `i${n}` }));
const group = (id: string, groupItems: unknown[], extra: Partial<GroupLike> = {}): GroupLike => ({
  id,
  kind: 'model',
  name: 'Opus 5.5',
  provider: 'claude',
  items: groupItems,
  ...extra,
});

test('the first grouping is used as it is', () => {
  const after = [group('i0', [items[0]])];
  assert.equal(reuseGroups([], after), after);
});

test('a group with the same items and looks is given back as the object it was', () => {
  const before = [group('i0', [items[0]], { kind: 'person', name: 'Alex', day: 'Today' }), group('i1', [items[1], items[2]], { persona })];
  const after = [group('i0', [items[0]], { kind: 'person', name: 'Alex', day: 'Today' }), group('i1', [items[1], items[2]], { persona }), group('i3', [items[3]])];
  const next = reuseGroups(before, after);
  assert.equal(next[0], before[0]);
  assert.equal(next[1], before[1]);
  assert.equal(next[2], after[2]);
});

test('a group that gained an item, or changed how it looks, is the new one', () => {
  const before = [group('i1', [items[1]]), group('i2', [items[2]]), group('i3', [items[3]]), group('i4', [items[4]])];
  const after = [
    group('i1', [items[1], items[5]]),
    group('i2', [items[2]], { name: 'Sonnet 5.5' }),
    group('i3', [items[3]], { day: 'Yesterday' }),
    group('i4', [items[4]], { persona }),
  ];
  const next = reuseGroups(before, after);
  for (let n = 0; n < after.length; n++) assert.equal(next[n], after[n]);
});

test('items are compared as objects, not by what they hold', () => {
  const before = [group('i1', [{ id: 'i1', text: 'same' }])];
  const after = [group('i1', [{ id: 'i1', text: 'same' }])];
  assert.equal(reuseGroups(before, after)[0], after[0]);
});
