import type { SessionSummary } from '../../../shared/protocol.ts';
import { fuzzyMatch } from './fuzzy.ts';

export type NameMatch = { inName: number[]; inPlace: number[] };
type SidebarMatcher = (name: string, parent: string, kind: 'chat' | 'folder') => NameMatch | null;

/** Compile the literal phrase once per edit. Match offsets refer to the displayed name. */
export function sidebarMatcher(query: string, fuzzy = false): SidebarMatcher | null {
  const phrase = query.trim();
  if (!phrase) return null;
  if (fuzzy) return (name, parent, kind) => fuzzySidebarName(phrase, name, parent, kind);
  const literal = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  return (name) => {
    const match = literal.exec(name);
    if (!match) return null;
    return { inName: Array.from({ length: match[0].length }, (_, i) => match.index + i), inPlace: [] };
  };
}

/** Match terms against an item's own name and its location. At least one must
 * reach the name, so finding a parent doesn't list everything underneath it. */
function fuzzySidebarName(query: string, name: string, parent: string, kind: 'chat' | 'folder'): NameMatch | null {
  const inName = new Set<number>();
  const inPlace = new Set<number>();
  const path = kind === 'folder' && parent ? `${parent}/${name}` : parent;
  for (const word of query.trim().split(/\s+/)) {
    const direct = fuzzyMatch(word, name);
    if (direct) {
      for (const pos of direct.positions) inName.add(pos);
      continue;
    }
    const match = fuzzyMatch(word, path);
    if (!match) return null;
    const cut = path.length - name.length;
    for (const pos of match.positions) {
      if (kind === 'folder' && pos >= cut) inName.add(pos - cut);
      else if (pos < parent.length) inPlace.add(pos);
    }
  }
  return inName.size ? { inName: [...inName], inPlace: [...inPlace] } : null;
}

export type ChatFolder = {
  /** From data/sessions, with slashes: "work/client-a". '' is data/sessions itself. */
  path: string;
  name: string;
  depth: number;
  chats: SessionSummary[];
  children: ChatFolder[];
  /** Chats in this folder and every folder below it. */
  total: number;
  /** The latest activity among those chats. */
  recent: number;
  matched?: number[];
};

/** Present a root's whole subtree as one list without changing the saved folder hierarchy. */
export function groupRootChats(root: ChatFolder): ChatFolder {
  const chats: SessionSummary[] = [];
  function collect(folder: ChatFolder) {
    for (const chat of folder.chats) chats.push(chat);
    for (const child of folder.children) collect(child);
  }
  collect(root);
  chats.sort((a, b) => b.lastModified - a.lastModified);
  return { ...root, chats, children: [] };
}

export function splitLabel(label: string): { pre: string; name: string } {
  const cut = label.lastIndexOf('/') + 1;
  return { pre: label.slice(0, cut), name: label.slice(cut) || '/' };
}

/** Keep matching rows and the branches leading to them, in their original order. */
export function filterChatTree(
  node: ChatFolder,
  matchName: SidebarMatcher | null,
  chatMatches: ReadonlyMap<string, NameMatch>,
  folderLabel: (path: string) => string,
): ChatFolder | null {
  if (!matchName) return node;
  const { pre, name } = splitLabel(folderLabel(node.path) || 'data/sessions');
  const match = matchName(name, pre.slice(0, -1), 'folder');
  const chats = node.chats.filter(chat => chatMatches.has(chat.sessionId));
  const children: ChatFolder[] = [];
  let total = chats.length;
  for (const child of node.children) {
    const visible = filterChatTree(child, matchName, chatMatches, folderLabel);
    if (visible) {
      children.push(visible);
      total += visible.total;
    }
  }
  if (!match && !chats.length && !children.length) return null;
  return { ...node, chats, children, total, matched: match?.inName };
}
