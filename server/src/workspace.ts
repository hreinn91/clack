import { constants, type ReadStream } from 'node:fs';
import { access, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { GitDiff, WorkspaceEntry, WorkspaceFile, WorkspaceGit, WorkspaceListing, WorkspaceRoot, WorkspaceSearch } from '../../shared/protocol.ts';
import { config } from './config.ts';
import { FileError, IMAGE_TYPES, imageAt, listChatFiles } from './files.ts';
import { gitBranch, gitRepo, insideDir, isFolder, listRoots, rootOf } from './folders.ts';
import { gitCheckIgnored, gitFileDiff, gitReviewBase, gitStatus } from './git.ts';

// Edit mode: the files in Clack's folders, to browse, read and change. Only
// data/sessions and the folders added from this computer are reachable, and a
// symlink cannot lead out of them. Paths are absolute, as the tree has them.

/** A folder lists at most this many entries. */
const MAX_ENTRIES = 2000;
/** Files up to this size open to edit; a bigger one shows its start, read-only. */
const MAX_EDIT_BYTES = 4 * 1024 * 1024;
const PEEK_BYTES = 256 * 1024;
/** Searching reads files up to this size, stops after this many matches, and gives up after this long. */
const MAX_SEARCHED_BYTES = 1024 * 1024;
const MAX_MATCHES = 1000;
const MAX_MATCHES_PER_FILE = 100;
const SEARCH_MS = 5000;

const order = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** data/sessions and the folders added from this computer, as the editor's tree starts from them. */
export function workspaceRoots(): WorkspaceRoot[] {
  return [
    { path: config.sessionsDir, label: 'data/sessions', sessions: true, missing: !isFolder(config.sessionsDir) },
    ...listRoots().map((root) => ({ path: root.path, label: root.label, sessions: false, missing: root.missing })),
  ];
}

/** The root a path is in, data/sessions itself included; undefined when it is in none. */
function workspaceRootOf(path: string): string | undefined {
  if (insideDir(path, config.sessionsDir)) return config.sessionsDir;
  return rootOf(path);
}

/** A path from the UI, checked: absolute, in a root, written sensibly. */
function asked(path: unknown): { target: string; root: string } {
  if (typeof path !== 'string' || !path || path.includes('\0') || path.length > 4096 || !isAbsolute(path)) {
    throw new FileError(400, 'That is not a path.');
  }
  const target = resolve(path);
  const root = workspaceRootOf(target);
  if (!root) throw new FileError(403, 'That is not in data/sessions or in a folder added to clack.');
  return { target, root };
}

async function realRoot(root: string): Promise<string> {
  try {
    return await realpath(root);
  } catch {
    throw new FileError(404, 'That folder is not there any more.');
  }
}

/**
 * An existing file or folder: the path as asked, and the real one on disk,
 * which must still be inside its root once symlinks are followed.
 */
async function existing(path: unknown): Promise<{ target: string; real: string; root: string }> {
  const { target, root } = asked(path);
  let real: string;
  try {
    real = await realpath(target);
  } catch {
    throw new FileError(404, 'That file or folder does not exist.');
  }
  const top = await realRoot(root);
  if (!insideDir(real, top)) throw new FileError(403, 'That leads outside its folder.');
  return { target, real, root };
}

/**
 * A place for a new name, or the name itself when it is to be moved or
 * deleted: its folder is followed to where it really is, the name is not (a
 * link is renamed or deleted, never what it points to).
 */
async function placeFor(path: unknown): Promise<{ target: string; real: string; root: string }> {
  const { target, root } = asked(path);
  const name = basename(target);
  if (!name || name === '.' || name === '..' || /[/\\]/.test(name)) throw new FileError(400, 'That is not a name for a file.');
  let folder: string;
  try {
    folder = await realpath(dirname(target));
  } catch {
    throw new FileError(404, 'The folder it is in does not exist.');
  }
  const top = await realRoot(root);
  if (!insideDir(folder, top)) throw new FileError(403, 'That leads outside its folder.');
  return { target, real: join(folder, name), root };
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** A root itself cannot be renamed, moved or deleted from the editor. */
function refuseRoot(target: string, root: string, what: string): void {
  if (target === resolve(root)) throw new FileError(403, `A folder in the tree's top row cannot be ${what} here.`);
}

/** What is in a folder: folders first, then files, by name, with what git ignores marked. */
export async function listFolder(path: unknown): Promise<WorkspaceListing> {
  const { target, real } = await existing(path);
  let dirents;
  try {
    dirents = await readdir(real, { withFileTypes: true });
  } catch {
    throw new FileError(400, 'That is not a folder.');
  }
  const entries: WorkspaceEntry[] = [];
  for (const dirent of dirents.slice(0, MAX_ENTRIES)) {
    const at = join(real, dirent.name);
    try {
      // Follows a link, so a link to a folder opens like one. A broken link is left out.
      const info = await stat(at);
      const entry: WorkspaceEntry = { name: dirent.name, kind: info.isDirectory() ? 'dir' : 'file', size: info.size, modified: info.mtimeMs };
      if (dirent.isSymbolicLink()) entry.link = true;
      if (entry.kind === 'dir' && (await exists(join(at, '.git')))) entry.repo = true;
      entries.push(entry);
    } catch {
      continue;
    }
  }
  entries.sort((a, b) => (a.kind === b.kind ? order(a.name, b.name) : a.kind === 'dir' ? -1 : 1));
  const listing: WorkspaceListing = { path: target, entries, truncated: dirents.length > MAX_ENTRIES };
  const repo = gitRepo(target);
  if (repo) {
    listing.repo = repo.root;
    const from = (name: string) => relative(repo.root, join(target, name)).split(sep).join('/');
    const ignored = await gitCheckIgnored(
      repo.root,
      entries.filter((entry) => entry.name !== '.git').map((entry) => from(entry.name)),
    );
    for (const entry of entries) if (ignored.has(from(entry.name))) entry.ignored = true;
  }
  return listing;
}

/** A file to show or edit: its text when it is text, otherwise what kind of thing it is. */
export async function readWorkspaceFile(path: unknown): Promise<WorkspaceFile> {
  const { target, real } = await existing(path);
  const info = await stat(real);
  if (!info.isFile()) throw new FileError(400, 'That is not a file.');
  const base = { path: target, size: info.size, modified: info.mtimeMs };
  if (IMAGE_TYPES[extname(real).toLowerCase()]) return { ...base, kind: 'image' };

  const handle = await open(real, 'r');
  let bytes: Buffer;
  try {
    const buffer = Buffer.alloc(Math.min(info.size, info.size > MAX_EDIT_BYTES ? PEEK_BYTES : MAX_EDIT_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    bytes = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  // Text files do not contain NUL bytes; almost everything else does early on.
  if (bytes.subarray(0, 8000).includes(0)) return { ...base, kind: 'binary' };

  const file: WorkspaceFile = { ...base, kind: 'text' };
  if (info.size > bytes.length) {
    file.text = new TextDecoder().decode(bytes);
    file.truncated = true;
    file.readOnly = 'This file is too large to edit here; its start is shown.';
  } else {
    try {
      file.text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      // Saved again as UTF-8 it would change: shown, not edited.
      file.text = new TextDecoder().decode(bytes);
      file.readOnly = 'This file is not UTF-8 text, so it is shown but cannot be edited here.';
    }
  }
  file.eol = file.text.includes('\r\n') ? 'crlf' : 'lf';
  if (!file.readOnly) {
    try {
      await access(real, constants.W_OK);
    } catch {
      file.readOnly = 'You cannot write to this file.';
    }
  }
  return file;
}

/** A picture in a root, for the browser to show. Only the picture types in files.ts are served. */
export async function workspaceImage(path: unknown): Promise<{ stream: ReadStream; type: string; size: number }> {
  return imageAt((await existing(path)).real);
}

/** When each of these files last changed (null for one that is gone), to see what changed on disk. */
export async function statFiles(paths: unknown): Promise<Record<string, number | null>> {
  const list = (Array.isArray(paths) ? paths : [paths]).filter((path): path is string => typeof path === 'string').slice(0, 100);
  const times: Record<string, number | null> = {};
  await Promise.all(
    list.map(async (path) => {
      try {
        const info = await stat((await existing(path)).real);
        times[path] = info.isFile() ? info.mtimeMs : null;
      } catch {
        times[path] = null;
      }
    }),
  );
  return times;
}

/** The file changed on disk since it was opened: what is there now, for the editor to compare with. */
export class SaveConflict extends Error {
  file: WorkspaceFile;

  constructor(file: WorkspaceFile) {
    super('This file changed on disk since it was opened.');
    this.file = file;
  }
}

/**
 * Writes an edited file back, in place (it keeps its permissions). `base` is
 * when it last changed as the editor knows it; if it changed since, nothing
 * is written and the conflict says what is there now.
 */
export async function saveWorkspaceFile(path: unknown, text: unknown, base: unknown): Promise<{ modified: number; size: number }> {
  if (typeof text !== 'string') throw new FileError(400, 'What should the file say?');
  const { real } = await existing(path);
  const info = await stat(real);
  if (!info.isFile()) throw new FileError(400, 'That is not a file.');
  if (typeof base === 'number' && info.mtimeMs !== base) throw new SaveConflict(await readWorkspaceFile(path));
  try {
    await access(real, constants.W_OK);
  } catch {
    throw new FileError(403, 'You cannot write to this file.');
  }
  await writeFile(real, text);
  const after = await stat(real);
  return { modified: after.mtimeMs, size: after.size };
}

/** A new, empty file, or a new folder. Nothing already there is touched. */
export async function createEntry(path: unknown, kind: unknown): Promise<{ path: string }> {
  if (kind !== 'file' && kind !== 'dir') throw new FileError(400, 'A file or a folder?');
  const { target, real } = await placeFor(path);
  if (await exists(real)) throw new FileError(409, `There is already something called ${basename(target)} there.`);
  if (kind === 'dir') await mkdir(real);
  else await writeFile(real, '', { flag: 'wx' });
  return { path: target };
}

/** Renames or moves a file or folder within its root. Nothing already at the new place is replaced. */
export async function renameEntry(path: unknown, to: unknown): Promise<{ path: string }> {
  const from = await placeFor(path);
  refuseRoot(from.target, from.root, 'renamed');
  if (!(await exists(from.real))) throw new FileError(404, 'That file or folder does not exist.');
  const dest = await placeFor(to);
  if (dest.root !== from.root) throw new FileError(400, 'It can only be moved within the same folder in the tree.');
  if (dest.real === from.real) return { path: dest.target };
  if (insideDir(dest.real, from.real)) throw new FileError(400, 'A folder cannot go inside itself.');
  // Only a change of capitals (a.txt → A.txt) may find "itself" there on a case-insensitive disk.
  if ((await exists(dest.real)) && dest.real.toLowerCase() !== from.real.toLowerCase()) {
    throw new FileError(409, `There is already something called ${basename(dest.target)} there.`);
  }
  await rename(from.real, dest.real);
  return { path: dest.target };
}

/** Deletes a file, or a folder with everything in it. There is no undoing it; the UI asks first. */
export async function deleteEntry(path: unknown): Promise<void> {
  const { target, real, root } = await placeFor(path);
  refuseRoot(target, root, 'deleted');
  if (!(await exists(real))) throw new FileError(404, 'That file or folder does not exist.');
  // A link goes, not what it points to.
  await rm(real, { recursive: true, force: false });
}

/** Every file in a root (or a folder in one), as paths from there, for quick open. */
export async function allFiles(path: unknown): Promise<{ path: string; files: string[]; truncated: boolean }> {
  const { target } = await existing(path);
  const list = await listChatFiles(target);
  return { path: target, files: list.files, truncated: list.truncated };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The lines that match, in the files of a folder (git's list in a repository: ignored files are left out). */
export async function searchFiles(path: unknown, query: unknown, options: { caseSensitive?: boolean; regex?: boolean } = {}): Promise<WorkspaceSearch> {
  if (typeof query !== 'string' || !query || query.length > 500) throw new FileError(400, 'What should be looked for?');
  let pattern: RegExp;
  try {
    pattern = new RegExp(options.regex ? query : escapeRegExp(query), options.caseSensitive ? 'g' : 'gi');
  } catch {
    throw new FileError(400, 'That is not a regular expression.');
  }
  const { target } = await existing(path);
  const { files } = await listChatFiles(target);
  const search: WorkspaceSearch = { results: [], truncated: false };
  const started = Date.now();
  let total = 0;
  for (const file of files) {
    if (total >= MAX_MATCHES || Date.now() - started > SEARCH_MS) {
      search.truncated = true;
      break;
    }
    const at = join(target, file);
    let text: string;
    try {
      const info = await stat(at);
      if (!info.isFile() || info.size > MAX_SEARCHED_BYTES) continue;
      const data = await readFile(at);
      if (data.subarray(0, 8000).includes(0)) continue;
      text = data.toString('utf8');
    } catch {
      continue;
    }
    const matches: WorkspaceSearch['results'][number]['matches'] = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length && matches.length < MAX_MATCHES_PER_FILE && total < MAX_MATCHES; i++) {
      const line = lines[i]!;
      pattern.lastIndex = 0;
      const found = pattern.exec(line);
      if (!found || !found[0]) continue;
      // Long lines are cut around the match, so the list stays readable.
      const from = Math.max(0, found.index - 60);
      matches.push({ line: i + 1, column: found.index + 1, length: found[0].length, text: line.slice(from, from + 240) });
      total++;
    }
    if (matches.length) search.results.push({ path: join(target, file), matches });
  }
  return search;
}

/** The uncommitted changes in the git repository a folder is in, or null when it is in none. */
export async function workspaceGit(path: unknown, focus?: unknown): Promise<WorkspaceGit | null> {
  const { target } = await existing(path);
  const repo = gitRepo(target);
  if (!repo) return null;
  const status = await gitStatus(repo.root, typeof focus === 'string' && isAbsolute(focus) ? focus : undefined);
  if (!status) return null;
  return { repo: repo.root, head: status.head, branch: gitBranch(repo.root), changes: status.changes, truncated: status.truncated, ahead: status.ahead, behind: status.behind };
}

/** The repository a file or folder is in (its top folder), inside the file tree's boundary. */
export async function workspaceRepoOf(path: unknown): Promise<string> {
  const { target } = await existing(path);
  const found = gitRepo(target);
  if (!found) throw new FileError(400, 'That folder is not in a git repository.');
  return found.root;
}

/** Only repositories inside the same workspace boundary as the file tree. */
export async function workspaceRepo(repo: unknown): Promise<string> {
  const { target } = await existing(repo);
  const found = gitRepo(target);
  if (!found || found.root !== target) throw new FileError(400, 'That is not the top of a git repository.');
  return target;
}

/** One file's changes in its repository, for the diff view. */
export async function workspaceDiff(repo: unknown, change: { path: unknown; from?: unknown; area: unknown; context?: unknown }, whole: boolean): Promise<GitDiff> {
  return gitFileDiff(await workspaceRepo(repo), change, whole);
}


/** The original side of an editable comparison. Only regular checkout files are edited in review. */
export async function workspaceReviewBase(repo: unknown, path: unknown, area: unknown, from?: unknown): Promise<{ original: string | null }> {
  const { target, real } = await existing(repo);
  if (gitRepo(target)?.root !== target) throw new FileError(400, 'Choose a repository.');
  function relativeFile(name: unknown): name is string {
    return typeof name === 'string' && !name.includes('\0') && name.split('/').every(part => !!part && part !== '.' && part !== '..');
  }
  if (!relativeFile(path) || (from !== undefined && !relativeFile(from))) throw new FileError(400, 'Invalid file path.');
  if (area !== 'staged' && area !== 'unstaged' && area !== 'untracked' && area !== 'conflict') throw new FileError(400, 'Unknown change area.');
  const at = join(real, path);
  if (await realpath(at).catch(() => null) !== at || !(await lstat(at)).isFile()) return { original: null };
  return { original: await gitReviewBase(real, path, area, from) };
}
