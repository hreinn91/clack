import { fuzzyMatch } from './fuzzy.ts';

// @-mentions of files and folders in the message box. Typing @ lists what is
// in the chat's folder; picking one writes @path into the message. Claude
// Code reads a mentioned file and sends it along with the message (a folder
// is listed), as in its own terminal; Codex gets the path and reads it as it
// needs. Pure functions, no Svelte.

/** A file, or a folder (its path ending in "/"), from the chat's folder. */
export type MentionEntry = { path: string; folder: boolean };

/** The @ being typed at the cursor: where it starts and what follows it so far. */
export type MentionQuery = { start: number; query: string };

/** Every file, and every folder the files are in, as entries. */
export function mentionEntries(files: string[]): MentionEntry[] {
  const folders = new Set<string>();
  for (const file of files) {
    for (let at = file.indexOf('/'); at >= 0; at = file.indexOf('/', at + 1)) folders.add(file.slice(0, at + 1));
  }
  return [...[...folders].map((path) => ({ path, folder: true })), ...files.map((path) => ({ path, folder: false }))];
}

/**
 * The mention being typed where the cursor is, if any: an @ at the start or
 * after a space, then no space up to the cursor. An address (name@host) is
 * not one, nor an @ inside a word.
 */
export function mentionAt(text: string, caret: number): MentionQuery | null {
  let start = caret;
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--;
  if (text[start] === '@') {
    const query = text.slice(start + 1, caret);
    // `@"…` is how a path with spaces is written: the quote is not part of what is looked for.
    return { start, query: query.startsWith('"') ? query.slice(1) : query };
  }
  // Inside a quoted path with spaces, still open: `@"docs/my no|`.
  const open = text.lastIndexOf('@"', caret - 1);
  const inside = open >= 0 ? text.slice(open + 2, caret) : '';
  if (open >= 0 && (open === 0 || /\s/.test(text[open - 1]!)) && !/["\n]/.test(inside)) return { start: open, query: inside };
  return null;
}

/** How a path is written in a message: @path, or @"path" when it has spaces. */
export function mentionText(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

/** The entries right inside a folder ('' for the chat's folder itself): folders first, then files, by name. */
function inside(entries: MentionEntry[], folder: string): MentionEntry[] {
  return entries
    .filter((entry) => {
      if (!entry.path.startsWith(folder) || entry.path === folder) return false;
      const rest = entry.path.slice(folder.length);
      const cut = rest.indexOf('/');
      return cut === -1 || cut === rest.length - 1;
    })
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
}

export type MentionMatch = MentionEntry & { positions: number[] };

/**
 * What to offer for what was typed after the @. Nothing typed, or a folder
 * and its "/": what is in that folder. Otherwise the best matches, with the
 * letters in order as in the quick switcher (so "chpane" finds ChangesPane).
 */
export function suggest(entries: MentionEntry[], query: string, limit = 8): MentionMatch[] {
  const folder = query === '' || (query.endsWith('/') && entries.some((entry) => entry.folder && entry.path === query)) ? query : undefined;
  if (folder !== undefined) {
    return inside(entries, folder)
      .slice(0, limit)
      .map((entry) => ({ ...entry, positions: [] }));
  }
  const found: (MentionMatch & { score: number })[] = [];
  const typed = query.toLowerCase();
  for (const entry of entries) {
    const match = fuzzyMatch(query, entry.path);
    if (!match) continue;
    // What was typed is the start of the entry's own name ("sr" for src/, "app" for src/app.ts): that one first.
    const name = (entry.folder ? entry.path.slice(0, -1) : entry.path).split('/').pop()!.toLowerCase();
    const bonus = name.startsWith(typed) ? 3 : 0;
    // Otherwise a folder comes a little behind a file that fits as well: files are what is mostly mentioned.
    found.push({ ...entry, positions: match.positions, score: match.score + bonus - (entry.folder ? 0.3 : 0) });
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _score, ...entry }) => entry);
}

/**
 * Puts a picked entry in place of the @ being typed (and whatever is left of
 * that word after the cursor). A folder stays open, so its contents are offered
 * next; a file is followed by a space, ready for the next word.
 */
export function insertMention(text: string, at: MentionQuery, caret: number, entry: MentionEntry): { text: string; caret: number } {
  const rest = text.slice(caret).replace(/^\S*/, '');
  if (entry.folder) {
    // An open quote for a folder with spaces in its path: closed when a file in it is picked.
    const written = mentionText(entry.path).replace(/"$/, '');
    return { text: text.slice(0, at.start) + written + rest, caret: at.start + written.length };
  }
  const written = mentionText(entry.path) + (rest.startsWith(' ') ? '' : ' ');
  return { text: text.slice(0, at.start) + written + rest, caret: at.start + written.length + (rest.startsWith(' ') ? 1 : 0) };
}

/** A sent message, in runs of plain text and mentioned paths, to show the mentions as links. */
export function splitMentions(text: string): ({ text: string } | { mention: string })[] {
  const parts: ({ text: string } | { mention: string })[] = [];
  const pattern = /(^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const quoted = match[2];
    let path = quoted ?? match[3]!;
    // A full stop or comma right after a mention ends the sentence, not the path.
    const trail = quoted ? '' : (path.match(/[.,;:!?)]+$/)?.[0] ?? '');
    if (trail) path = path.slice(0, -trail.length);
    // Only what looks like a path: an @name on its own is someone, not a file.
    if (!quoted && !/[./]/.test(path)) continue;
    const begin = match.index! + match[1]!.length;
    if (begin > last) parts.push({ text: text.slice(last, begin) });
    parts.push({ mention: path });
    last = begin + 1 + (quoted ? path.length + 2 : path.length);
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
