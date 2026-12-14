import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  address,
  closeSplit,
  closeTab,
  hide,
  EMPTY,
  fromAddress,
  MAX_TABS,
  NEW_CHAT,
  openBeside,
  openTab,
  parseChatAddress,
  paneInUse,
  prune,
  restore,
  show,
  swap,
  use,
  type Panes,
} from '../../web/src/lib/panes.ts';

// Chat tabs and the two panes: the rules the sidebar, links, the tab strip
// and the address follow (web/src/lib/panes.ts).

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [A, B, C, D] = [1, 2, 3, 4].map(id) as [string, string, string, string];
const on = (p: Panes) => ({ ids: p.ids, left: p.left, right: p.right, inUse: p.inUse });

test("the person's three chats: tabs, two side by side, and back to one", () => {
  let p = show(EMPTY, A, 1);
  p = openTab(p, B, true, 2);
  p = openTab(p, C, true, 3);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: null, inUse: 'left' }, '⌘-click opens each after the one in use, in the background');

  p = openBeside(p, B, 4);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: B, inUse: 'right' }, '⌥-click shows it on the right');
  assert.equal(address(p), `#/s/${A}?beside=${B}`);

  p = closeSplit(p);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: null, inUse: 'left' }, 'back to one chat; the other stays a tab');
});

test('a click shows the chat in the pane in use', () => {
  let p = openBeside(show(EMPTY, A, 1), B, 2);
  p = use(p, 'left');
  p = show(p, C, 3);
  assert.deepEqual(on(p), { ids: [C, B], left: C, right: B, inUse: 'left' }, 'C takes the place of the left chat, tab and all');

  p = use(p, 'right');
  p = openTab(p, D, true, 4);
  p = show(p, D, 5);
  assert.deepEqual(on(p), { ids: [C, B, D], left: C, right: D, inUse: 'right' }, 'a chat that is a tab already is brought to the pane in use');

  p = show(p, C, 6);
  assert.deepEqual(on(p), { ids: [C, B, D], left: C, right: D, inUse: 'left' }, 'one already on screen just becomes the one in use');
  assert.equal(paneInUse(closeSplit(use(p, 'right'))), 'left');
});

test('closing tabs', () => {
  let p = openTab(openTab(show(EMPTY, A, 1), B, true, 2), C, true, 3); // A C B
  p = openBeside(p, B, 4);
  assert.deepEqual(on(closeTab(p, B)), { ids: [A, C], left: A, right: null, inUse: 'left' }, 'closing the right tab ends the split');
  assert.deepEqual(on(closeTab(p, A)), { ids: [C, B], left: C, right: B, inUse: 'right' }, 'closing the left one shows its neighbour, not the right chat');
  assert.deepEqual(on(closeTab(p, C)), { ids: [A, B], left: A, right: B, inUse: 'right' }, 'a background tab just goes');
  const two = openBeside(show(EMPTY, A, 1), B, 2);
  assert.deepEqual(on(closeTab(two, A)), { ids: [B], left: B, right: null, inUse: 'left' }, 'with no other tab, the right chat moves over');
  assert.deepEqual(on(closeTab(show(EMPTY, A, 1), A)), { ids: [], left: null, right: null, inUse: 'left' }, 'the last tab closing leaves no chat');
  assert.equal(address(closeTab(show(EMPTY, A, 1), A)), '#/chats', 'an empty chat window, not the new-chat page');
  const away = hide(openBeside(openTab(show(EMPTY, A, 1), B, true, 2), C, 3));
  assert.deepEqual(on(away), { ids: [A, C, B], left: null, right: null, inUse: 'left' }, 'the empty chat window keeps the tabs, with none on screen');
  assert.deepEqual(on(show(away, B, 4)), { ids: [A, C, B], left: B, right: null, inUse: 'left' }, 'a tab picked from there shows');
});

test('swap, the left chat opened beside, and the folder chooser beside', () => {
  const p = openBeside(show(EMPTY, A, 1), B, 2);
  assert.deepEqual(on(swap(p)), { ids: [A, B], left: B, right: A, inUse: 'left' }, 'the chat in use stays in use');
  assert.deepEqual(on(openBeside(p, A, 3)), { ids: [A, B], left: B, right: A, inUse: 'right' }, 'the left chat moves over');
  assert.equal(openBeside(show(EMPTY, A, 1), A, 2).right, null, 'one chat is never shown twice');
  const fresh = openBeside(show(EMPTY, A, 1), NEW_CHAT, 2);
  assert.deepEqual(on(fresh), { ids: [A], left: A, right: NEW_CHAT, inUse: 'right' });
  assert.equal(address(fresh), `#/s/${A}?beside=new`);
  assert.deepEqual(on(show(fresh, C, 3)), { ids: [A, C], left: A, right: C, inUse: 'right' }, 'the new chat started there becomes a tab');
});

test('the address round trip, and what reload and Back bring', () => {
  for (const hash of [`#/s/${A}`, `#/s/${A}?beside=${B}`, `#/s/${A}?beside=new`]) {
    const parsed = parseChatAddress(hash)!;
    assert.equal(address(fromAddress(EMPTY, parsed.left, parsed.right, 1)), hash);
  }
  assert.equal(parseChatAddress('#/notes'), null);
  assert.equal(parseChatAddress(`#/s/${A}?beside=elsewhere`), null);
  const p = fromAddress(openTab(show(EMPTY, C, 1), D, true, 2), A, B, 3);
  assert.deepEqual(on(p), { ids: [C, A, B, D], left: A, right: B, inUse: 'left' }, 'chats in the address become tabs');
  assert.deepEqual(on(fromAddress(p, A, A, 4)), { ...on(p), right: null }, 'the same chat on both sides is shown once');
});

test('at most twelve tabs: the one shown longest ago goes', () => {
  let p = show(EMPTY, id(100), 100);
  for (let n = 1; n <= MAX_TABS + 2; n++) p = openTab(p, id(n), true, n);
  assert.equal(p.ids.length, MAX_TABS);
  assert.ok(p.ids.includes(id(100)), 'the chat on screen stays');
  assert.ok(!p.ids.includes(id(1)) && !p.ids.includes(id(2)), 'the oldest background tabs went');
});

test('deleted chats lose their tabs, and saved tabs are read back with care', () => {
  const p = openBeside(openTab(show(EMPTY, A, 1), C, true, 2), B, 3);
  assert.deepEqual(prune(p, new Set([A])).ids, [A, B], 'C is gone; the chats on screen stay until they are closed');
  const saved = JSON.parse(JSON.stringify({ ...p, ids: [...p.ids, 'not an id', A] }));
  const back = restore(saved);
  assert.deepEqual(back.ids, [A, B, C]);
  assert.equal(back.right, B);
  assert.equal(back.left, A, 'remembered for coming back to the chats from another page');
  assert.deepEqual(restore('nonsense'), EMPTY);
});
