import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import type { Upload } from '../../shared/protocol.ts';
import { FileError } from './files.ts';
import { config } from './config.ts';
import { insideDir } from './folders.ts';

/** The largest file the UI may hand over, in bytes. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Reduces a name from someone's computer to a plain file name that is safe to create here. */
function cleanName(name: unknown): string {
  const raw = typeof name === 'string' ? name : '';
  const cleaned = basename(raw.replace(/\\/g, '/'))
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._()-]/gu, '_')
    .replace(/^[. ]+/, '')
    .trim()
    .slice(-100);
  return cleaned || 'file';
}

/** Where a chat's attachments are kept: in Clack's data directory, wherever the chat works. */
export function uploadsDir(chatId: string): string {
  return join(config.dataDir, 'uploads', chatId);
}

/**
 * Whether a path (as the agent gives it, from the chat's folder) is one of the
 * chat's own attachments. The agent may read those even when the chat works
 * in a folder elsewhere: they are what the person attached for it to look at.
 */
export function isAttachment(path: unknown, cwd: string, chatId: string): boolean {
  if (typeof path !== 'string' || !path || path.startsWith('~') || path.includes('\0')) return false;
  const dir = uploadsDir(chatId);
  const full = resolve(cwd, path);
  return full !== dir && insideDir(full, dir);
}

/** Saves an attachment in the chat's upload directory, with a unique name. */
export async function saveUpload(sessionId: string, name: unknown, data: Buffer): Promise<Upload> {
  if (data.length > MAX_UPLOAD_BYTES) throw new FileError(413, 'That file is too large to attach.');
  const root = join(config.dataDir, 'uploads');
  const dir = uploadsDir(sessionId);
  for (const folder of [root, dir]) {
    await mkdir(folder, { recursive: true });
    if (await realpath(folder) !== folder) throw new FileError(403, 'The uploads folder of this chat cannot be used.');
  }

  const wanted = cleanName(name);
  const ext = extname(wanted);
  const stem = wanted.slice(0, wanted.length - ext.length);
  for (let n = 1; n <= 500; n++) {
    const candidate = n === 1 ? wanted : `${stem}-${n}${ext}`;
    try {
      // 'wx' fails if the file is already there, instead of replacing it.
      await writeFile(join(dir, candidate), data, { flag: 'wx' });
      return { name: candidate, path: join(dir, candidate), size: data.length };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  throw new FileError(409, 'There are too many files with that name already.');
}
