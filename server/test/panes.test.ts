import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  address,
  closeSplit,
  closeTab,
  hide,
  keep,
  EMPTY,
  fromAddress,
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
const [A, B, C, D, E, F] = [1, 2, 3, 4, 5, 6].map(id) as [string, string, string, string, string, string];
const on = (p: Panes) => ({ ids: p.ids, left: p.left, right: p.right, inUse: p.inUse });

test("the person's three chats: tabs, two side by side, and back to one", () => {
  let p = show(EMPTY, A);
  p = openTab(p, B, true);
  p = openTab(p, C, true);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: null, inUse: 'left' }, '⌘-click opens each after the one in use, in the background');

  p = openBeside(p, B);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: B, inUse: 'right' }, '⌥-click shows it on the right');
  assert.equal(address(p), `#/s/${A}?beside=${B}`);

  p = closeSplit(p);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: null, inUse: 'left' }, 'back to one chat; the other stays a tab');
});

test('a click shows the chat in the pane in use', () => {
  let p = openBeside(show(EMPTY, A), B);
  p = use(p, 'left');
  p = show(p, C);
  assert.deepEqual(on(p), { ids: [C, B], left: C, right: B, inUse: 'left' }, 'C takes the place of the left chat, tab and all');

  p = use(p, 'right');
  p = openTab(p, D, true);
  p = show(p, D);
  assert.deepEqual(on(p), { ids: [C, B, D], left: C, right: D, inUse: 'right' }, 'a chat that is a tab already is brought to the pane in use');

  p = show(p, C);
  assert.deepEqual(on(p), { ids: [C, B, D], left: C, right: D, inUse: 'left' }, 'one already on screen just becomes the one in use');
  assert.equal(paneInUse(closeSplit(use(p, 'right'))), 'left');
});

test('closing tabs', () => {
  let p = openTab(openTab(show(EMPTY, A), B, true), C, true); // A C B
  p = openBeside(p, B);
  assert.deepEqual(on(closeTab(p, B)), { ids: [A, C], left: A, right: null, inUse: 'left' }, 'closing the right tab ends the split');
  assert.deepEqual(on(closeTab(p, A)), { ids: [C, B], left: C, right: B, inUse: 'right' }, 'closing the left one shows its neighbour, not the right chat');
  assert.deepEqual(on(closeTab(p, C)), { ids: [A, B], left: A, right: B, inUse: 'right' }, 'a background tab just goes');
  const two = openBeside(show(EMPTY, A), B);
  assert.deepEqual(on(closeTab(two, A)), { ids: [B], left: B, right: null, inUse: 'left' }, 'with no other tab, the right chat moves over');
  assert.deepEqual(on(closeTab(show(EMPTY, A), A)), { ids: [], left: null, right: null, inUse: 'left' }, 'the last tab closing leaves no chat');
  assert.equal(address(closeTab(show(EMPTY, A), A)), '#/chats', 'an empty chat window, not the new-chat page');
  const away = hide(openBeside(openTab(show(EMPTY, A), B, true), C));
  assert.deepEqual(on(away), { ids: [A, C, B], left: null, right: null, inUse: 'left' }, 'the empty chat window keeps the tabs, with none on screen');
  assert.deepEqual(on(show(away, B)), { ids: [A, C, B], left: B, right: null, inUse: 'left' }, 'a tab picked from there shows');
});

test('swap, the left chat opened beside, and the folder chooser beside', () => {
  const p = openBeside(show(EMPTY, A), B);
  assert.deepEqual(on(swap(p)), { ids: [A, B], left: B, right: A, inUse: 'left' }, 'the chat in use stays in use');
  assert.deepEqual(on(openBeside(p, A)), { ids: [A, B], left: B, right: A, inUse: 'right' }, 'the left chat moves over');
  assert.equal(openBeside(show(EMPTY, A), A).right, null, 'one chat is never shown twice');
  const fresh = openBeside(show(EMPTY, A), NEW_CHAT);
  assert.deepEqual(on(fresh), { ids: [A], left: A, right: NEW_CHAT, inUse: 'right' });
  assert.equal(address(fresh), `#/s/${A}?beside=new`);
  assert.deepEqual(on(show(fresh, C)), { ids: [A, C], left: A, right: C, inUse: 'right' }, 'the new chat started there becomes a tab');
});

test('the address round trip, and what reload and Back bring', () => {
  for (const hash of [`#/s/${A}`, `#/s/${A}?beside=${B}`, `#/s/${A}?beside=new`]) {
    const parsed = parseChatAddress(hash)!;
    assert.equal(address(fromAddress(EMPTY, parsed.left, parsed.right)), hash);
  }
  assert.equal(parseChatAddress('#/notes'), null);
  assert.equal(parseChatAddress(`#/s/${A}?beside=elsewhere`), null);
  const p = fromAddress(openTab(openTab(EMPTY, C, false), D, true), A, B);
  assert.deepEqual(on(p), { ids: [C, A, B, D], left: A, right: B, inUse: 'left' }, 'chats in the address become tabs');
  assert.equal(p.preview, A, 'the left one as a click would bring it; the right one stays');
  assert.deepEqual(fromAddress(show(p, E), A, null).ids, [C, A, B, D], 'Back from a preview steps back in it');
  assert.deepEqual(on(fromAddress(p, A, A)), { ...on(p), right: null }, 'the same chat on both sides is shown once');
});

test('the tabs opened on purpose stay; a click shows a chat in the one preview tab', () => {
  let p = openTab(EMPTY, A, false);
  p = openTab(p, B, true);
  p = openTab(p, C, true);
  assert.deepEqual(on(p), { ids: [A, C, B], left: A, right: null, inUse: 'left' });
  assert.equal(p.preview, null, '⌘-clicked tabs are kept');

  p = show(p, D);
  assert.deepEqual(on(p), { ids: [A, D, C, B], left: D, right: null, inUse: 'left' }, 'a click on another chat opens a preview beside the kept tab, not in its place');
  assert.equal(p.preview, D);
  p = show(p, E);
  assert.deepEqual(on(p), { ids: [A, E, C, B], left: E, right: null, inUse: 'left' }, 'the next click takes the preview tab');
  p = show(p, B);
  p = show(p, F);
  assert.deepEqual(on(p), { ids: [A, C, B, F], left: F, right: null, inUse: 'left' }, 'from a kept tab, the old preview goes and the new one comes after it');

  // Kept on purpose: double-clicked or written in, or ⌘-clicked again.
  p = keep(p, F);
  assert.equal(p.preview, null);
  p = show(p, D);
  assert.deepEqual(p.ids, [A, C, B, F, D]);
  p = openTab(p, D, true);
  assert.equal(p.preview, null, '⌘-clicking the preview keeps it');
  assert.equal(keep(p, A), p, 'a kept tab is left as it is');
  assert.equal(closeTab(show(p, E), E).preview, null, 'closing the preview');

  // However many are opened, none closes on its own.
  let many = EMPTY;
  for (let n = 1; n <= 30; n++) many = openTab(many, id(n), true);
  assert.equal(many.ids.length, 30);
});

test('two side by side: a preview on screen beside is kept when a click opens another', () => {
  let p = openTab(EMPTY, A, false);
  p = openBeside(p, B);
  p = show(p, C);
  assert.deepEqual(on(p), { ids: [A, B, C], left: A, right: C, inUse: 'right' }, 'the right chat was kept, so C opens as a preview beside it');
  p = show(use(p, 'left'), D);
  assert.deepEqual(on(p), { ids: [A, D, B, C], left: D, right: C, inUse: 'left' }, 'C stays on the right, as a tab');
  assert.equal(p.preview, D);
  assert.equal(openBeside(p, D).preview, null, '⌥-click keeps a tab too');
});

test('deleted chats lose their tabs, and saved tabs are read back with care', () => {
  const p = openBeside(openTab(show(EMPTY, A), C, true), B);
  assert.deepEqual(prune(p, new Set([A])).ids, [A, B], 'C is gone; the chats on screen stay until they are closed');
  const saved = JSON.parse(JSON.stringify({ ...p, ids: [...p.ids, 'not an id', A] }));
  const back = restore(saved);
  assert.deepEqual(back.ids, [A, B, C]);
  assert.equal(back.right, B);
  assert.equal(back.left, A, 'remembered for coming back to the chats from another page');
  assert.equal(back.preview, A, 'the preview tab is remembered');
  assert.equal(restore({ ...saved, preview: undefined }).preview, null, 'tabs saved before previews are all kept');
  assert.deepEqual(restore('nonsense'), EMPTY);
});
