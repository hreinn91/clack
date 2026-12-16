// Chat tabs, and which of them are on screen: one chat (left), or two side by
// side (left and right), with the rest of the tabs waiting in the background.
// Clicks and links show a chat in the pane in use (the one last clicked or
// typed in); ⌘-click opens a tab, ⌥-click opens one beside. A chat a click
// shows is a preview tab, which the next click takes the place of; the tabs
// opened on purpose (or written in, or double-clicked) are kept until they are
// closed. These are the rules only, kept apart so they can be tested;
// AppState applies them, and the address says what is on screen:
// #/s/<left>, or #/s/<left>?beside=<right>, or #/chats once the last chat is
// closed.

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
  /** The preview tab: a chat a click showed, which the next click replaces. Every other tab stays until it is closed. */
  preview: string | null;
};

export const EMPTY: Panes = { ids: [], left: null, right: null, inUse: 'left', preview: null };

const isChat = (id: string | null): id is string => !!id && id !== NEW_CHAT;

/** The pane that clicks go to: the right one only while it is there. */
export function paneInUse(p: Panes): PaneName {
  return p.inUse === 'right' && p.right ? 'right' : 'left';
}

/** Puts a tab after another one (or at the end). */
function insert(p: Panes, id: string, after: string | null): Panes {
  if (p.ids.includes(id)) return p;
  const at = after ? p.ids.indexOf(after) : -1;
  const ids = at === -1 ? [...p.ids, id] : [...p.ids.slice(0, at + 1), id, ...p.ids.slice(at + 1)];
  return { ...p, ids };
}

/**
 * A chat that is not a tab, shown in `pane` as the preview: in the preview
 * tab's place when that is the one in the pane, or else after the tab there
 * (the old preview going, unless it is on screen beside: then it is kept).
 */
function previewIn(p: Panes, id: string, pane: PaneName): Panes {
  const current = p[pane];
  const old = p.preview;
  let next: Panes;
  if (old && old === current) next = { ...p, ids: p.ids.map((tab) => (tab === old ? id : tab)) };
  else {
    const beside = pane === 'left' ? p.right : p.left;
    const ids = old && old !== beside ? p.ids.filter((tab) => tab !== old) : p.ids;
    next = insert({ ...p, ids }, id, isChat(current) ? current : p.left);
  }
  return { ...next, [pane]: id, inUse: pane, preview: id };
}

/** The tab stays until it is closed: a preview tab double-clicked, opened again on purpose, or written in. */
export function keep(p: Panes, id: string): Panes {
  return p.preview === id ? { ...p, preview: null } : p;
}

/**
 * A click on a chat, or a link to it: shown in the pane in use. A chat on
 * screen already just becomes the one in use, and one that is a tab already
 * is brought there. Any other is shown as the preview tab, so the tabs kept
 * open are never replaced.
 */
export function show(p: Panes, id: string): Panes {
  if (id === p.left) return { ...p, inUse: 'left' };
  if (id === p.right) return { ...p, inUse: 'right' };
  const pane = paneInUse(p);
  if (p.ids.includes(id)) return { ...p, inUse: pane, [pane]: id };
  return previewIn(p, id, pane);
}

/** ⌘-click or a middle click: a tab that stays, after the one in use; shown at once unless `background`. */
export function openTab(p: Panes, id: string, background: boolean): Panes {
  p = keep(p, id);
  if (!p.ids.includes(id)) p = insert(p, id, p[paneInUse(p)] ?? p.left);
  if (background && p.left) return p;
  return show(p, id);
}

/** ⌥-click: shown on the right, beside the left chat, as a tab that stays; the right pane is then the one in use. */
export function openBeside(p: Panes, id: string): Panes {
  p = keep(p, id);
  if (id === p.right) return { ...p, inUse: 'right' };
  if (!p.left) return keep(show(p, id), id);
  if (id === p.left) {
    // Already on the left: it moves over, and the right one (if any) takes its place.
    return p.right && isChat(p.right) ? { ...p, left: p.right, right: id, inUse: 'right' } : p;
  }
  const next = id === NEW_CHAT ? p : insert(p, id, p.left);
  return { ...next, right: id, inUse: 'right' };
}

/**
 * Closes a tab. The right one closing ends the split; the left one closing
 * shows its neighbour, and the last one leaves no chat on screen.
 */
export function closeTab(p: Panes, id: string): Panes {
  const at = p.ids.indexOf(id);
  const ids = p.ids.filter((tab) => tab !== id);
  let next: Panes = { ...p, ids, preview: p.preview === id ? null : p.preview };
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
 * chats, as tabs. A left chat that is not a tab comes as the preview, as a
 * click would bring it (Back from a preview tab steps back in it); one on the
 * right was put there on purpose, and stays.
 */
export function fromAddress(p: Panes, left: string, right: string | null): Panes {
  let next = p.ids.includes(left) ? p : previewIn(p, left, 'left');
  if (isChat(right) && right !== left) next = keep(insert(next, right, left), right);
  return { ...next, left, right: right === left ? null : right, inUse: right && right !== left ? p.inUse : 'left' };
}

/** Lets go of tabs for chats that are gone (deleted), unless on screen. */
export function prune(p: Panes, known: ReadonlySet<string>): Panes {
  const ids = p.ids.filter((id) => known.has(id) || id === p.left || id === p.right);
  if (ids.length === p.ids.length) return p;
  return { ...p, ids, preview: p.preview && ids.includes(p.preview) ? p.preview : null };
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
  const ids = Array.isArray(s.ids) ? [...new Set(s.ids.filter((id): id is string => typeof id === 'string' && new RegExp(`^${ID}$`, 'i').test(id)))] : [];
  // The address says what is on screen; these are what comes back on returning to the chats from another page.
  const left = typeof s.left === 'string' && ids.includes(s.left) ? s.left : null;
  const right = left && typeof s.right === 'string' && s.right !== left && ids.includes(s.right) ? s.right : null;
  // Tabs saved before there were previews are all kept.
  const preview = typeof s.preview === 'string' && ids.includes(s.preview) ? s.preview : null;
  return { ids, left, right, inUse: s.inUse === 'right' && right ? 'right' : 'left', preview };
}
