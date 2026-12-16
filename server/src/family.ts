import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChildReport, EffortLevel, PermissionMode, ModelAvatar, Provider } from '../../shared/protocol.ts';
import { config } from './config.ts';
import { catalogAvatar } from '../../shared/names.mts';

// How chats are related: the sub sessions a chat started (with each one's task,
// whether it waits for a free place, and what it reported back), and the chat
// a fork was made from. Kept in data/family.json, apart from chats.json, so a
// plain chat with relatives stays a plain chat.

export type ChildEntry = {
  parent: string;
  /** The parent as it was when it started this chat: its title then, its agent and model. */
  parentTitle: string;
  parentProvider: Provider;
  parentModel?: string;
  parentPersona?: ModelAvatar;
  /** When the parent started it. */
  at: number;
  title: string;
  /** Where it works, as the sidebar shows it, when it was started. */
  folder: string;
  /** What the parent asked of it: sent as its first message. */
  task: string;
  provider: Provider;
  model?: string;
  effort?: EffortLevel;
  mode: PermissionMode;
  /** Its task is not sent yet: it waits for a free place (see children.ts). */
  queued?: boolean;
  /** Stopped by its parent or the person; cleared when something is sent to it again. */
  stopped?: boolean;
  report?: ChildReport & { at: number };
  /** Its latest report has been passed on to the parent's agent. */
  delivered?: boolean;
};

/** A fork: the chat it was made from, and that chat's title at the time. */
export type ForkEntry = { from: string; title: string; at: number };

type Store = { children: Record<string, ChildEntry>; forks: Record<string, ForkEntry> };

const file = join(config.dataDir, 'family.json');

function load(): Store {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<Store>;
    const children = parsed.children ?? {};
    for (const child of Object.values(children)) {
      if (child.parentPersona) child.parentPersona = catalogAvatar(child.parentPersona, child.parentProvider, 'lead');
    }
    return { children, forks: parsed.forks ?? {} };
  } catch {
    return { children: {}, forks: {} };
  }
}

const store = load();

function write(): void {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(store, null, 2) + '\n');
  renameSync(temp, file);
}

const key = (chatId: string) => chatId.toLowerCase();

/** The sub session's entry, when another chat started it. */
export function childEntry(chatId: string): ChildEntry | undefined {
  return store.children[key(chatId)];
}

/** The chats a chat started, oldest first. */
export function childrenOf(parent: string): [string, ChildEntry][] {
  const id = key(parent);
  return Object.entries(store.children)
    .filter(([, entry]) => entry.parent === id)
    .sort((a, b) => a[1].at - b[1].at);
}

/** Every sub session, for finding the ones waiting for a place. */
export function allChildren(): [string, ChildEntry][] {
  return Object.entries(store.children).sort((a, b) => a[1].at - b[1].at);
}

export function addChild(chatId: string, entry: ChildEntry): void {
  store.children[key(chatId)] = { ...entry, parent: key(entry.parent) };
  write();
}

export function updateChild(chatId: string, patch: Partial<ChildEntry>): ChildEntry | undefined {
  const entry = store.children[key(chatId)];
  if (!entry) return undefined;
  Object.assign(entry, patch);
  for (const [name, value] of Object.entries(patch)) if (value === undefined) delete (entry as Record<string, unknown>)[name];
  write();
  return entry;
}

/** The chat a fork was made from. */
export function forkSource(chatId: string): ForkEntry | undefined {
  return store.forks[key(chatId)];
}

export function noteFork(chatId: string, from: string, title: string): void {
  store.forks[key(chatId)] = { from: key(from), title, at: Date.now() };
  write();
}

/**
 * A chat was deleted: it is no longer anyone's child or fork, and the chats
 * it started (kept) become chats of their own.
 */
export function forgetRelations(chatId: string): void {
  const id = key(chatId);
  let changed = false;
  if (store.children[id]) {
    delete store.children[id];
    changed = true;
  }
  if (store.forks[id]) {
    delete store.forks[id];
    changed = true;
  }
  for (const [child, entry] of Object.entries(store.children)) {
    if (entry.parent !== id) continue;
    delete store.children[child];
    changed = true;
  }
  if (changed) write();
}
