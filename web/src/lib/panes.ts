// Chat tabs, and which of them are on screen: one chat (left), or two side by
// side (left and right), with the rest of the tabs waiting in the background.
// Clicks and links show a chat in the pane in use (the one last clicked or
// typed in); ⌘-click opens a tab, ⌥-click opens one beside. These are the
// rules only, kept apart so they can be tested; AppState applies them, and
// the address says what is on screen: #/s/<left>, or #/s/<left>?beside=<right>,
// or #/chats once the last chat is closed.

export type PaneName = 'left' | 'right';

/** The folder chooser shown in the right pane, to start a new chat there. */
export const NEW_CHAT = 'new';

/** The address of the chat window with no chat in it: the last one was closed. */
export const NO_CHAT = '#/chats';

export type Panes = {
  /** The tabs, in order: chat ids. */
  ids: string[];
  left: string | null;
  /** A chat id, NEW_CHAT, or null when one chat is shown. */
  right: string | null;
  inUse: PaneName;
  /** When each tab was last shown, to know which to let go of first. */
  shown: Record<string, number>;
};

/** Tabs kept at most; past this the one shown longest ago closes. */
export const MAX_TABS = 12;

export const EMPTY: Panes = { ids: [], left: null, right: null, inUse: 'left', shown: {} };

const isChat = (id: string | null): id is string => !!id && id !== NEW_CHAT;

/** The pane that clicks go to: the right one only while it is there. */
export function paneInUse(p: Panes): PaneName {
  return p.inUse === 'right' && p.right ? 'right' : 'left';
}

function mark(p: Panes, id: string | null, now: number): Panes {
  if (!isChat(id)) return p;
  return { ...p, shown: { ...p.shown, [id]: now } };
}

/** Puts a tab after another one (or at the end), and keeps to the limit. */
function insert(p: Panes, id: string, after: string | null): Panes {
  if (p.ids.includes(id)) return p;
  const at = after ? p.ids.indexOf(after) : -1;
  const ids = at === -1 ? [...p.ids, id] : [...p.ids.slice(0, at + 1), id, ...p.ids.slice(at + 1)];
  return trim({ ...p, ids });
}

function trim(p: Panes): Panes {
  let ids = p.ids;
  while (ids.length > MAX_TABS) {
    const away = ids.filter((id) => id !== p.left && id !== p.right);
    if (!away.length) break;
    const oldest = away.reduce((a, b) => ((p.shown[a] ?? 0) <= (p.shown[b] ?? 0) ? a : b));
    ids = ids.filter((id) => id !== oldest);
  }
  if (ids === p.ids) return p;
  const shown = Object.fromEntries(Object.entries(p.shown).filter(([id]) => ids.includes(id)));
  return { ...p, ids, shown };
}

/**
 * A click on a chat, or a link to it: shown in the pane in use. A chat on
 * screen already just becomes the one in use. One that is a tab already is
 * brought there; any other takes the place of the chat it replaces (a tab
 * navigating, as in a browser).
 */
export function show(p: Panes, id: string, now: number): Panes {
  if (id === p.left) return mark({ ...p, inUse: 'left' }, id, now);
  if (id === p.right) return mark({ ...p, inUse: 'right' }, id, now);
  const pane = paneInUse(p);
  const current = p[pane];
  let next: Panes = { ...p, inUse: pane, [pane]: id };
  if (!next.ids.includes(id)) {
    const at = isChat(current) ? p.ids.indexOf(current) : -1;
    next = at === -1 ? insert(next, id, p.left) : { ...next, ids: p.ids.map((tab, i) => (i === at ? id : tab)) };
  }
  return mark(next, id, now);
}

/** ⌘-click or a middle click: a new tab, after the one in use; shown at once unless `background`. */
export function openTab(p: Panes, id: string, background: boolean, now: number): Panes {
  // Opening a tab counts as using it, so a fresh one is not the first to go past the limit.
  if (!p.ids.includes(id)) p = insert(mark(p, id, now), id, p[paneInUse(p)] ?? p.left);
  if (background) return p.left ? p : show(p, id, now);
  return show(p, id, now);
}

/** ⌥-click: shown on the right, beside the left chat; the right pane is then the one in use. */
export function openBeside(p: Panes, id: string, now: number): Panes {
  if (id === p.right) return mark({ ...p, inUse: 'right' }, id, now);
  if (!p.left) return show(p, id, now);
  if (id === p.left) {
    // Already on the left: it moves over, and the right one (if any) takes its place.
    return p.right && isChat(p.right) ? mark({ ...p, left: p.right, right: id, inUse: 'right' }, id, now) : p;
  }
  const next = id === NEW_CHAT ? p : insert(p, id, p.left);
  return mark({ ...next, right: id, inUse: 'right' }, id, now);
}

/**
 * Closes a tab. The right one closing ends the split; the left one closing
 * shows its neighbour, and the last one leaves no chat on screen.
 */
export function closeTab(p: Panes, id: string): Panes {
  const at = p.ids.indexOf(id);
  const ids = p.ids.filter((tab) => tab !== id);
  const { [id]: _, ...shown } = p.shown;
  let next: Panes = { ...p, ids, shown };
  if (id === p.right) return { ...next, right: null, inUse: 'left' };
  if (id === p.left) {
    const others = ids.filter((tab) => tab !== p.right);
    const neighbour = others[Math.min(Math.max(at, 0), others.length - 1)] ?? null;
    if (neighbour) next = { ...next, left: neighbour };
    else if (isChat(p.right)) next = { ...next, left: p.right, right: null, inUse: 'left' };
    else next = { ...next, left: null, right: null, inUse: 'left' };
  }
  return next;
}

/** No chat on screen (the empty chat window's address, from Back or Forward, say): the tabs stay. */
export function hide(p: Panes): Panes {
  return p.left || p.right ? { ...p, left: null, right: null, inUse: 'left' } : p;
}

/** Back to one chat: the right one stays as a tab. */
export function closeSplit(p: Panes): Panes {
  return { ...p, right: null, inUse: 'left' };
}

/** The two chats change sides; the one in use stays in use. */
export function swap(p: Panes): Panes {
  if (!isChat(p.right) || !p.left) return p;
  return { ...p, left: p.right, right: p.left, inUse: p.inUse === 'left' ? 'right' : 'left' };
}

/** The pane clicked or typed in. */
export function use(p: Panes, pane: PaneName): Panes {
  return pane === p.inUse ? p : { ...p, inUse: pane === 'right' && !p.right ? 'left' : pane };
}

/**
 * What the address says is on screen (a reload, Back or Forward): those
 * chats, kept as tabs.
 */
export function fromAddress(p: Panes, left: string, right: string | null, now: number): Panes {
  let next = insert(p, left, p.left);
  if (isChat(right) && right !== left) next = insert(next, right, left);
  next = { ...next, left, right: right === left ? null : right, inUse: right && right !== left ? p.inUse : 'left' };
  return mark(next, left, now);
}

/** Lets go of tabs for chats that are gone (deleted), unless on screen. */
export function prune(p: Panes, known: ReadonlySet<string>): Panes {
  const ids = p.ids.filter((id) => known.has(id) || id === p.left || id === p.right);
  return ids.length === p.ids.length ? p : { ...p, ids };
}

/** The address of what is on screen. */
export function address(p: Panes): string {
  if (!p.left) return NO_CHAT;
  return p.right ? `#/s/${p.left}?beside=${p.right}` : `#/s/${p.left}`;
}

const ID = '[0-9a-f-]{36}';

/** The chats an address shows, if it is a chat's address. */
export function parseChatAddress(hash: string): { left: string; right: string | null } | null {
  const match = new RegExp(`^#/s/(${ID})(?:\\?beside=(${ID}|${NEW_CHAT}))?$`, 'i').exec(hash);
  return match ? { left: match[1]!, right: match[2] ?? null } : null;
}

/** Saved tabs read back, with anything malformed left out. */
export function restore(saved: unknown): Panes {
  if (!saved || typeof saved !== 'object') return EMPTY;
  const s = saved as Partial<Panes>;
  const ids = Array.isArray(s.ids) ? [...new Set(s.ids.filter((id): id is string => typeof id === 'string' && new RegExp(`^${ID}$`, 'i').test(id)))].slice(0, MAX_TABS) : [];
  const shown: Record<string, number> = {};
  for (const id of ids) if (typeof s.shown?.[id] === 'number') shown[id] = s.shown[id]!;
  // The address says what is on screen; these are what comes back on returning to the chats from another page.
  const left = typeof s.left === 'string' && ids.includes(s.left) ? s.left : null;
  const right = left && typeof s.right === 'string' && s.right !== left && ids.includes(s.right) ? s.right : null;
  return { ids, left, right, inUse: s.inUse === 'right' && right ? 'right' : 'left', shown };
}
