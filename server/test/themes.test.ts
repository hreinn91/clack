import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { colorKeys, MAX_BACKGROUND_BYTES } from '../../shared/themes.mts';

const data = mkdtempSync(join(tmpdir(), 'clack-theme-'));
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN = 'theme-test';
const { deleteTheme, listThemes, saveBackground, saveTheme, updateTheme } = await import('../src/themes.ts');
after(() => rmSync(data, { force: true, recursive: true }));

const palette = {
  ...Object.fromEntries(colorKeys.map(key => [key, '#335577'])),
  name: 'November', dark: false, ansi: Array(16).fill('#224455'),
  font: 'geist', codeFont: 'fira-code', size: '16', background: null,
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uMAAAAASUVORK5CYII=', 'base64');

test('saving snapshots and pictures survives fresh reads and concurrent saves', async () => {
  assert.deepEqual(await listThemes(), []);
  const [first, second] = await Promise.all([saveBackground(png), saveBackground(png)]);
  assert.deepEqual(first, second);
  assert.deepEqual(readdirSync(join(data, 'theme', 'images')), [first.image]);
  assert.deepEqual(readFileSync(join(data, 'theme', 'images', first.image)), png);
  const theme = { ...palette, background: { image: first.image, sidebar: true } };
  const writes = await Promise.allSettled([saveTheme(theme), saveTheme(theme)]);
  assert.equal(writes.filter(r => r.status === 'fulfilled').length, 1);
  const [saved] = await listThemes();
  assert.ok(saved);
  assert.deepEqual(saved, { ...theme, id: saved.id });
  assert.deepEqual(JSON.parse(readFileSync(join(data, 'theme', saved.id + '.json'), 'utf8')), saved);
  await assert.rejects(saveTheme({ ...theme, name: ' NOVEMBER ' }), { status: 409 });
});

test('rejects invalid colours, image references, active content and oversized uploads', async () => {
  for (const change of [{ name: '  ' }, { bg: 'url(https://example.com)' }, { ansi: ['red'] }, { size: '48px' },
    { background: { image: '../avatar.png', sidebar: true } }, { background: { image: 'f'.repeat(64) + '.png', sidebar: true } }]) {
    await assert.rejects(saveTheme({ ...palette, ...change }), { status: 400 });
  }
  await assert.rejects(saveBackground(Buffer.from('<svg></svg>')), { status: 415 });
  await assert.rejects(saveBackground(Buffer.alloc(MAX_BACKGROUND_BYTES + 1)), { status: 413 });
  writeFileSync(join(data, 'theme', 'saved-' + 'e'.repeat(64) + '.json'), '{');
  symlinkSync(join(data, 'missing'), join(data, 'theme', 'saved-' + 'c'.repeat(64) + '.json'));
  assert.equal((await listThemes()).length, 1);
});

test('a saved theme can be changed under its own name, and deleted', async () => {
  const saved = await saveTheme({ ...palette, name: 'Changing' });
  const changed = await updateTheme(saved.id, { ...palette, name: 'Another name', bg: '#112233', size: '17' });
  assert.equal(changed.id, saved.id);
  assert.equal(changed.name, 'Changing', 'the name stays: another name is another theme');
  assert.equal(changed.bg, '#112233');
  assert.equal((await listThemes()).find((t) => t.id === saved.id)?.size, '17');

  // A picture's strength is kept; one that is not a strength is refused.
  const [picture] = [await saveBackground(png)];
  const faint = await updateTheme(saved.id, { ...palette, background: { image: picture.image, sidebar: false, strength: 'faint' } });
  assert.deepEqual(faint.background, { image: picture.image, sidebar: false, strength: 'faint' });
  await assert.rejects(updateTheme(saved.id, { ...palette, background: { image: picture.image, sidebar: false, strength: 'loud' } }), { status: 400 });

  await deleteTheme(saved.id);
  assert.ok(!(await listThemes()).some((t) => t.id === saved.id));
  await assert.rejects(deleteTheme(saved.id), { status: 404 });
  await assert.rejects(updateTheme(saved.id, palette), { status: 404 });
  await assert.rejects(deleteTheme('../avatar'), { status: 400 });
  // The link planted earlier is not a saved theme, even though its name looks like one.
  await assert.rejects(deleteTheme('saved-' + 'c'.repeat(64)), { status: 404 });
});
