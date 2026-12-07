import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionSummary } from '../../shared/protocol.ts';
import { filterChatTree, groupRootChats, sidebarMatcher, type ChatFolder } from '../../web/src/lib/chatSearch.ts';

test('the default filter matches a literal, case-insensitive substring in the displayed name', () => {
  const phrase = sidebarMatcher('LEASE n')!;
  assert.deepEqual(phrase('Release notes', 'work', 'chat')?.inName, [2, 3, 4, 5, 6, 7, 8]);
  assert.equal(phrase('Release draft notes', '', 'chat'), null);
  assert.equal(sidebarMatcher('rlnt')!('Release notes', '', 'chat'), null);
  assert.equal(sidebarMatcher('work')!('client-a', 'work', 'folder'), null);
  assert.ok(sidebarMatcher('c++ [v2.0]')!('C++ [v2.0] tests', '', 'folder'));
  assert.equal(sidebarMatcher('.*')!('anything', '', 'chat'), null);
  assert.deepEqual(sidebarMatcher('🌊')!('Ocean 🌊', '', 'chat')?.inName, [6, 7]);
  assert.equal(sidebarMatcher('   '), null);
});

test('a fuzzy folder match does not include unrelated descendants or chats', () => {
  const match = sidebarMatcher('wrk', true)!;
  assert.ok(match('work', '', 'folder'));
  assert.equal(match('client-a', 'work', 'folder'), null);
  assert.equal(match('Release notes', 'work/client-a', 'chat'), null);
  assert.ok(sidebarMatcher('wca', true)!('client-a', 'work', 'folder'));
});

test('chat searches accept unordered terms across title and path and highlight display offsets', () => {
  const match = sidebarMatcher('CLNT RLNT', true)!('Release notes', 'work/client-a', 'chat');
  assert.ok(match);
  assert.equal(match.inName.map(i => 'Release notes'[i]).join(''), 'Rlnt');
  assert.equal(match.inPlace.map(i => 'work/client-a'[i]).join(''), 'clnt');
  assert.equal(sidebarMatcher('other rlnt', true)!('Release notes', 'work/client-a', 'chat'), null);
  assert.deepEqual(sidebarMatcher('🌊', true)!('Ocean 🌊', '', 'chat')?.inName, [6, 7]);
});

test('filtering keeps the ancestor chain and sibling order without changing the original tree', () => {
  const chat = (sessionId: string): SessionSummary => ({
    sessionId, title: sessionId, folder: 'work/beta', provider: 'claude', lastModified: 1,
    running: false, archived: false, missing: false,
  });
  const folder = (path: string, children: ChatFolder[] = [], chats: SessionSummary[] = []): ChatFolder => ({
    path, name: path.split('/').at(-1)!, children, chats, recent: 0,
    depth: path ? path.split('/').length - 1 : -1,
    total: chats.length + children.reduce((sum, child) => sum + child.total, 0),
  });
  const tree = folder('', [
    folder('work', [
      folder('work/beta', [], [chat('Release notes'), chat('Shopping list')]),
      folder('work/unused'),
      folder('work/release'),
    ]),
    folder('hobbies'),
  ]);
  const matches = new Map([['Release notes', { inName: [0], inPlace: [] }]]);
  const label = (path: string) => path;
  const visible = filterChatTree(tree, sidebarMatcher('release'), matches, label)!;
  assert.deepEqual(visible.children.map(node => node.name), ['work']);
  const work = visible.children[0]!;
  assert.deepEqual(work.children.map(node => node.name), ['beta', 'release']);
  assert.deepEqual(work.children[0]!.chats.map(row => row.title), ['Release notes']);
  assert.equal(visible.total, 1);
  const folderOnly = filterChatTree(tree, sidebarMatcher('work'), new Map(), label)!;
  assert.equal(folderOnly.children[0]!.name, 'work');
  assert.deepEqual(folderOnly.children[0]!.children, []);
  assert.equal(filterChatTree(tree, sidebarMatcher('zzzz'), new Map(), label), null);
  assert.equal(filterChatTree(tree, sidebarMatcher(''), new Map(), label), tree);
  assert.equal(tree.total, 2);
  assert.equal(tree.children[0]!.children.length, 3);
});

test('the compact layout groups only the selected subtree and preserves chat identity and working folders', () => {
  const rootChat: SessionSummary = {
    sessionId: 'root-chat', title: 'Review', folder: '/project', provider: 'claude',
    lastModified: 1, running: false, archived: false, missing: false,
  };
  const nestedChat = { ...rootChat, sessionId: 'nested-chat', folder: '/project/lib/client', lastModified: 3 };
  const nested: ChatFolder = {
    name: 'client', path: nestedChat.folder, depth: 1, chats: [nestedChat], children: [], total: 1, recent: 3,
  };
  const lib = { ...nested, name: 'lib', path: '/project/lib', depth: 0, chats: [], children: [nested] };
  const root = { ...lib, name: 'project', path: '/project', depth: -1, chats: [rootChat], children: [lib], total: 2 };
  const compact = groupRootChats(root);
  assert.deepEqual(compact.children, []);
  assert.deepEqual(compact.chats, [nestedChat, rootChat]);
  assert.deepEqual(groupRootChats(lib).chats, [nestedChat]);
  assert.deepEqual(root.chats, [rootChat]);
  assert.deepEqual(root.children, [lib]);
});
