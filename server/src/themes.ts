import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_BACKGROUND_BYTES, parseTheme, SAVED_ID, type NamedTheme } from '../../shared/themes.mts';
import { rasterFormat } from './avatar.ts';
import { config } from './config.ts';
import { FileError } from './files.ts';

async function directory(images = false): Promise<string> {
  const root = join(config.dataDir, 'theme');
  await mkdir(root, { recursive: true });
  if (await realpath(root) !== root) throw new FileError(403, 'The theme directory cannot be used.');
  if (!images) return root;
  const dir = join(root, 'images');
  await mkdir(dir, { recursive: true });
  if (await realpath(dir) !== dir) throw new FileError(403, 'The theme images directory cannot be used.');
  return dir;
}

// Publish a complete file exclusively, including when two devices save at once.
async function publish(dir: string, name: string, bytes: Buffer | string): Promise<boolean> {
  const tmp = join(dir, '.' + randomUUID());
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
    await link(tmp, join(dir, name));
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  } finally {
    await rm(tmp, { force: true });
  }
}

export async function listThemes(): Promise<NamedTheme[]> {
  const dir = await directory();
  const themes: NamedTheme[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^saved-[a-f0-9]{64}\.json$/.test(entry.name)) continue;
    const raw = await readFile(join(dir, entry.name), 'utf8');
    try {
      const theme = parseTheme(JSON.parse(raw), entry.name.slice(0, -5));
      if (theme) themes.push(theme);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
    }
  }
  return themes.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveTheme(value: unknown): Promise<NamedTheme> {
  const input = value as { name?: unknown } | null;
  const name = typeof input?.name === 'string' ? input.name.trim().normalize('NFC') : '';
  if (!name || name.length > 64) throw new FileError(400, 'Give the theme a name of up to 64 characters.');
  const id = 'saved-' + createHash('sha256').update(name.toLowerCase()).digest('hex');
  const theme = parseTheme(value, id);
  if (!theme) throw new FileError(400, 'The theme settings are invalid.');
  if (theme.background) {
    const path = join(await directory(true), theme.background.image);
    if (!(await lstat(path).catch(() => undefined))?.isFile()) throw new FileError(400, 'Upload the background picture again before saving.');
  }
  if (!await publish(await directory(), id + '.json', JSON.stringify(theme, null, 2) + '\n')) {
    throw new FileError(409, 'A saved theme already has that name. Choose another name.');
  }
  return theme;
}

/** A saved theme, by its id; throws 404 when there is none. */
async function savedFile(id: unknown): Promise<{ dir: string; file: string; theme: NamedTheme }> {
  if (typeof id !== 'string' || !SAVED_ID.test(id)) throw new FileError(400, 'That is not a saved theme.');
  const dir = await directory();
  const file = join(dir, id + '.json');
  // Only a file Clack wrote: never a link to somewhere else.
  const raw = (await lstat(file).catch(() => undefined))?.isFile() ? await readFile(file, 'utf8').catch(() => undefined) : undefined;
  const theme = raw === undefined ? null : parseTheme(JSON.parse(raw), id);
  if (!theme) throw new FileError(404, 'That saved theme is gone.');
  return { dir, file, theme };
}

/** Saves changes to a saved theme. Its name stays (the id comes from it): another name is a new theme. */
export async function updateTheme(id: unknown, value: unknown): Promise<NamedTheme> {
  const { dir, file, theme: before } = await savedFile(id);
  const theme = parseTheme({ ...(value as object), name: before.name }, before.id);
  if (!theme) throw new FileError(400, 'The theme settings are invalid.');
  if (theme.background && !(await lstat(join(await directory(true), theme.background.image)).catch(() => undefined))?.isFile()) {
    throw new FileError(400, 'Upload the background picture again before saving.');
  }
  // Written whole beside it, then put in its place: a reader never sees half a file.
  const tmp = join(dir, '.' + randomUUID());
  try {
    await writeFile(tmp, JSON.stringify(theme, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
  return theme;
}

/**
 * Deletes a saved theme. Its picture stays in data/theme/images: a browser may
 * still show it as its own background, and it can be deleted on the Data page.
 */
export async function deleteTheme(id: unknown): Promise<void> {
  const { file } = await savedFile(id);
  await rm(file, { force: true });
}

export async function saveBackground(bytes: unknown): Promise<{ image: string }> {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new FileError(400, 'Choose a background picture.');
  if (bytes.length > MAX_BACKGROUND_BYTES) throw new FileError(413, 'Choose a picture of 8 MB or less.');
  const type = rasterFormat(bytes);
  if (!type) throw new FileError(415, 'Choose a PNG, JPEG or WebP picture.');
  const image = createHash('sha256').update(bytes).digest('hex') + '.' + type.ext;
  const dir = await directory(true);
  if (!await publish(dir, image, bytes) && !(await lstat(join(dir, image))).isFile()) {
    throw new FileError(403, 'The theme image file cannot be used.');
  }
  return { image };
}
