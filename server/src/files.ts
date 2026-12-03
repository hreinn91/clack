import { createReadStream } from 'node:fs';
import type { ReadStream } from 'node:fs';
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import type { ChatFileList, FileEntry, FileListing, FilePreview } from '../../shared/protocol.ts';
import { config } from './config.ts';
import { insideDir, isFolder } from './folders.ts';
import { gitFiles, gitIgnored } from './git.ts';

/** A problem with a path the UI asked for, with the HTTP status that describes it. */
export class FileError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_ENTRIES = 1000;
const MAX_PREVIEW_BYTES = 256 * 1024;

// Pictures the browser can show as they are. SVG is left out: it can carry scripts, so it is shown as text.
export const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/** A path under the data directory as the UI writes it: relative, with forward slashes, '' for the directory itself. */
export function dataPath(absolute: string): string {
  return relative(config.dataDir, absolute).split(sep).join('/');
}

/**
 * Turns a path from the UI into a real path, and refuses anything that is not
 * inside the data directory. Symlinks are followed first, so a link planted
 * in there cannot be used to look elsewhere.
 */
export async function resolveInData(path: unknown): Promise<string> {
  if (typeof path !== 'string' || path.includes('\0') || path.length > 4096) throw new FileError(400, 'That is not a path.');
  // A leading slash would otherwise make the path absolute and ignore the data directory.
  const target = resolve(config.dataDir, path.replace(/^[/\\]+/, ''));
  if (!insideDir(target, config.dataDir)) throw new FileError(403, 'That is outside the data directory.');
  let real: string;
  try {
    real = await realpath(target);
  } catch {
    throw new FileError(404, 'That file or folder does not exist.');
  }
  if (!insideDir(real, config.dataDir)) throw new FileError(403, 'That leads outside the data directory.');
  return real;
}

export async function listDir(path: unknown): Promise<FileListing> {
  const dir = await resolveInData(path);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    throw new FileError(400, 'That is not a folder.');
  }
  const entries: FileEntry[] = [];
  for (const name of names.slice(0, MAX_ENTRIES)) {
    try {
      // Follows symlinks, so a link to a folder opens like one. A broken link is left out.
      const info = await stat(join(dir, name));
      entries.push({ name, kind: info.isDirectory() ? 'dir' : 'file', size: info.size, modified: info.mtimeMs });
    } catch {
      continue;
    }
  }
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
  return { path: dataPath(dir), entries, truncated: names.length > MAX_ENTRIES };
}

/** What the UI needs to show a file: its text if it is text, otherwise what kind of thing it is. */
export async function previewFile(path: unknown): Promise<FilePreview> {
  const file = await resolveInData(path);
  const info = await stat(file);
  if (!info.isFile()) throw new FileError(400, 'That is not a file.');
  const base = { path: dataPath(file), size: info.size, modified: info.mtimeMs };
  if (IMAGE_TYPES[extname(file).toLowerCase()]) return { ...base, kind: 'image' };

  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(info.size, MAX_PREVIEW_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    // Text files do not contain NUL bytes; almost everything else does early on.
    if (bytes.includes(0)) return { ...base, kind: 'binary' };
    return { ...base, kind: 'text', text: new TextDecoder().decode(bytes), truncated: info.size > bytesRead };
  } finally {
    await handle.close();
  }
}

/** Opens a picture for the browser to show. Only the image types above are ever served this way. */
export async function openImage(path: unknown): Promise<{ stream: ReadStream; type: string; size: number }> {
  return imageAt(await resolveInData(path));
}

/**
 * A path in a chat's folder, from the UI, as the real path on disk. Anything
 * outside the folder is refused, also by way of a symlink.
 */
async function resolveInChat(cwd: string, path: unknown): Promise<{ real: string; shown: string }> {
  if (typeof path !== 'string' || !path || path.includes('\0') || path.length > 4096) throw new FileError(400, 'That is not a path.');
  const target = resolve(cwd, path.replace(/^[/\\]+/, ''));
  if (!insideDir(target, cwd)) throw new FileError(403, "That is outside the chat's folder.");
  let real: string;
  try {
    real = await realpath(target);
  } catch {
    throw new FileError(404, 'That file does not exist.');
  }
  if (!insideDir(real, await realpath(cwd))) throw new FileError(403, "That leads outside the chat's folder.");
  return { real, shown: relative(cwd, target).split(sep).join('/') };
}

/**
 * Opens a picture in a chat's folder, by its path from there. This works for
 * chats in any folder, including those outside the data directory.
 */
export async function openChatImage(cwd: string, path: unknown): Promise<{ stream: ReadStream; type: string; size: number }> {
  return imageAt((await resolveInChat(cwd, path)).real);
}

/** At most this many files are listed in the Files view. */
const MAX_CHAT_FILES = 10_000;
/** Text files are shown up to this size; the rest of a longer file is left out. */
const MAX_VIEW_BYTES = 1024 * 1024;
/**
 * Folders left out where git cannot say what to ignore: dependencies, builds
 * and caches, which are big and seldom what anyone wants to read.
 */
const SKIPPED_FOLDERS = new Set([
  '.git', 'node_modules', 'bower_components', '.venv', 'venv', '__pycache__', '.mypy_cache', '.pytest_cache', '.tox',
  'dist', 'build', 'target', '.next', '.nuxt', '.svelte-kit', '.cache', '.parcel-cache', '.turbo', 'coverage', '.gradle',
]);

const order = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** In a dependency, build or cache folder, which are never listed. */
const inSkipped = (path: string) => path.split('/').some((part) => SKIPPED_FOLDERS.has(part));

/**
 * The files under a folder (a path from the chat's folder, '' for itself),
 * folder by folder, into `files` until it holds `limit`. Never into symlinked
 * folders (they may lead anywhere, or round in a circle), nor into skipped ones.
 * True when it stopped at the limit.
 */
async function walk(cwd: string, start: string, files: string[], limit: number): Promise<boolean> {
  const queue = [start];
  while (queue.length) {
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await readdir(join(cwd, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) queue.push(path);
      } else if (files.length < limit) {
        files.push(path);
      } else {
        return true;
      }
    }
  }
  return false;
}

/**
 * Every file in a chat's folder, as paths from there. In a git repository,
 * the ones git ignores are left out, unless `ignored` asks for them too (then
 * listed apart, so they can be told apart). Dependency, build and cache
 * folders are always left out.
 */
export async function listChatFiles(cwd: string, options: { ignored?: boolean } = {}): Promise<ChatFileList> {
  if (!isFolder(cwd)) throw new FileError(404, "This chat's folder was deleted.");
  let known: Awaited<ReturnType<typeof gitFiles>>;
  try {
    known = await gitFiles(cwd);
  } catch {
    // git could not answer (not installed, a broken repository): list the folder as it is instead.
  }
  if (!known) {
    const files: string[] = [];
    const truncated = await walk(cwd, '', files, MAX_CHAT_FILES);
    return { files: files.sort(order), truncated };
  }
  const files = known.files.sort(order);
  const list: ChatFileList = { files: files.slice(0, MAX_CHAT_FILES), truncated: files.length > MAX_CHAT_FILES, repoPrefix: known.prefix };
  if (!options.ignored || list.truncated) return list;
  const ignored: string[] = [];
  const room = MAX_CHAT_FILES - list.files.length;
  try {
    for (const entry of await gitIgnored(cwd)) {
      if (inSkipped(entry.replace(/\/$/, ''))) continue;
      if (entry.endsWith('/')) {
        if (await walk(cwd, entry.slice(0, -1), ignored, room)) {
          list.truncated = true;
          break;
        }
      } else if (ignored.length < room) {
        ignored.push(entry);
      } else {
        list.truncated = true;
        break;
      }
    }
  } catch {
    // Without git's answer the ignored files are simply not shown.
  }
  list.ignored = ignored.sort(order);
  return list;
}

/** One file in a chat's folder, to read: its text if it is text, otherwise what kind of thing it is. */
export async function previewChatFile(cwd: string, path: unknown): Promise<FilePreview> {
  const { real, shown } = await resolveInChat(cwd, path);
  const info = await stat(real);
  if (!info.isFile()) throw new FileError(400, 'That is not a file.');
  const base = { path: shown, size: info.size, modified: info.mtimeMs };
  if (IMAGE_TYPES[extname(real).toLowerCase()]) return { ...base, kind: 'image' };
  const handle = await open(real, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(info.size, MAX_VIEW_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (bytes.subarray(0, 8000).includes(0)) return { ...base, kind: 'binary' };
    return { ...base, kind: 'text', text: new TextDecoder().decode(bytes), truncated: info.size > bytesRead };
  } finally {
    await handle.close();
  }
}

export async function imageAt(file: string): Promise<{ stream: ReadStream; type: string; size: number }> {
  const type = IMAGE_TYPES[extname(file).toLowerCase()];
  if (!type) throw new FileError(415, 'Only pictures can be shown this way.');
  const info = await stat(file);
  if (!info.isFile()) throw new FileError(400, 'That is not a file.');
  return { stream: createReadStream(file), type, size: info.size };
}
