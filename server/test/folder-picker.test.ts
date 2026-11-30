import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'clack-picker-')));
const data = join(temp, 'data');
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN = 'picker-test';
process.env.CLACK_OUTSIDE_FOLDERS = 'on';
const { addRoot, createBrowsedFolder, ensureFolder, listRoots } = await import('../src/folders.ts');
const { config } = await import('../src/config.ts');
after(() => rmSync(temp, { recursive: true, force: true }));

test('create selects the new folder without adding the parent or overwriting anything', async () => {
  const project = await createBrowsedFolder(temp, 'My Project');
  assert.equal(project.path, join(temp, 'My Project'));
  assert.deepEqual(project.entries, []);
  assert.equal(project.added, false);
  assert.deepEqual(listRoots(), []);
  writeFileSync(join(project.path, 'notes'), 'keep');
  await assert.rejects(createBrowsedFolder(temp, 'My Project'), /already exists/);
  await assert.rejects(createBrowsedFolder(project.path, 'notes'), /already exists/);
  const attempts = await Promise.allSettled([createBrowsedFolder(project.path, 'Child'), createBrowsedFolder(project.path, 'Child')]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
});

test('creation requires an allowed parent and a single visible name', async () => {
  const parent = join(temp, 'empty');
  mkdirSync(parent);
  for (const name of ['', ' ', '.', '..', '.hidden', '../other', 'a/b', 'a\\b']) {
    await assert.rejects(createBrowsedFolder(parent, name), /folder name/);
  }
  symlinkSync(data, join(temp, 'alias'));
  await assert.rejects(createBrowsedFolder(join(temp, 'alias'), 'child'), /data directory/);
  await assert.rejects(createBrowsedFolder(null, 'child'), /parent folder/);
  config.outsideFolders = false;
  try {
    await assert.rejects(createBrowsedFolder(parent, 'child'), /only lets chats work in data\/sessions/);
  } finally {
    config.outsideFolders = true;
  }
  assert.deepEqual(readdirSync(parent), []);
});

test('starting in a new child of a deep added tree uses the exact selected folder', async () => {
  const root = join(temp, 'existing');
  const parent = join(root, 'a/b/c/d/e/f/g/h');
  mkdirSync(parent, { recursive: true });
  await addRoot(root);
  const child = await createBrowsedFolder(parent, 'New Project');
  assert.equal(child.added, true);
  assert.equal(await ensureFolder(child.path), join(parent, 'New Project'));
  assert.deepEqual(listRoots().map(entry => entry.path), [root]);
});
