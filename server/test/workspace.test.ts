import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// The real path: on macOS the temporary folder is a link (/var → /private/var), and Clack works with real paths.
const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-workspace-')));
const data = join(base, 'data');
const elsewhere = join(base, 'elsewhere');
const notAdded = join(base, 'not-added');
mkdirSync(join(data, 'sessions'), { recursive: true });
mkdirSync(elsewhere, { recursive: true });
mkdirSync(notAdded, { recursive: true });
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
const ws = await import('../src/workspace.ts');
const { addRoot } = await import('../src/folders.ts');
after(() => rmSync(base, { recursive: true, force: true }));

const sessions = join(data, 'sessions');

function put(path: string, text: string | Buffer = 'x') {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

async function refused(promise: Promise<unknown>, status: number) {
  await assert.rejects(promise, (err: { status?: number }) => err.status === status);
}

test('the roots are data/sessions and the folders added from this computer', async () => {
  await addRoot(elsewhere);
  const roots = ws.workspaceRoots();
  assert.deepEqual(
    roots.map((root) => [root.path, root.sessions]),
    [
      [sessions, true],
      [elsewhere, false],
    ],
  );
});

test('a folder lists every entry, hidden ones too: folders first, then files, by name', async () => {
  put(join(sessions, 'site', '.env'), 'SECRET=1');
  put(join(sessions, 'site', 'b10.ts'));
  put(join(sessions, 'site', 'b9.ts'));
  mkdirSync(join(sessions, 'site', '.config'), { recursive: true });
  mkdirSync(join(sessions, 'site', 'src'), { recursive: true });
  const listing = await ws.listFolder(join(sessions, 'site'));
  assert.deepEqual(
    listing.entries.map((entry) => `${entry.kind}:${entry.name}`),
    ['dir:.config', 'dir:src', 'file:.env', 'file:b9.ts', 'file:b10.ts'],
  );
  assert.equal(listing.repo, undefined);
});

test('in a git repository, what git ignores is marked, and the repository is named', async () => {
  const repo = join(sessions, 'repo');
  put(join(repo, '.gitignore'), 'secret.txt\nbuild/\n');
  put(join(repo, 'secret.txt'));
  put(join(repo, 'build', 'out.js'));
  put(join(repo, 'main.ts'), 'export const a = 1;\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');

  const top = await ws.listFolder(sessions);
  assert.equal(top.entries.find((entry) => entry.name === 'repo')?.repo, true);
  const listing = await ws.listFolder(repo);
  assert.equal(listing.repo, repo);
  const ignored = listing.entries.filter((entry) => entry.ignored).map((entry) => entry.name);
  assert.deepEqual(ignored.sort(), ['build', 'secret.txt']);

  // Changed and new files show in git's status, and one file's diff can be read.
  put(join(repo, 'main.ts'), 'export const a = 2;\n');
  put(join(repo, 'new.ts'));
  const status = await ws.workspaceGit(repo);
  assert.equal(status?.repo, repo);
  assert.deepEqual(status?.changes.map((change) => `${change.status}:${change.path}`).sort(), ['modified:main.ts', 'untracked:new.ts']);
  const diff = await ws.workspaceDiff(repo, { path: 'main.ts', area: 'unstaged' }, false);
  assert.match(diff.diff, /-export const a = 1;\n\+export const a = 2;/);
  await refused(ws.workspaceDiff(join(repo, 'build'), { path: 'main.ts', area: 'unstaged' }, false), 400);
});

test('compact Git diffs can request more context around a change or the whole file', async () => {
  const repo = join(sessions, 'context');
  const path = 'example.txt';
  const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}\n`);
  put(join(repo, path), lines.join(''));
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'add', '.']);
  lines[59] = 'edited\n';
  put(join(repo, path), lines.join(''));
  const change = { path, area: 'unstaged' };
  const compact = await ws.workspaceDiff(repo, change, false);
  const expanded = await ws.workspaceDiff(repo, { ...change, context: '14' }, false);
  const whole = await ws.workspaceDiff(repo, change, true);
  assert.match(compact.diff, /@@ -57,7 \+57,7 @@/);
  assert.match(expanded.diff, /@@ -46,29 \+46,29 @@/);
  assert.match(whole.diff, /@@ -1,120 \+1,120 @@/);
});

test('review compares the working copy with the index or HEAD and scopes status before listing files', async () => {
  const repo = join(sessions, 'review');
  const path = 'src/a[1].txt';
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  put(join(repo, path), 'original\n');
  git('init', '-q');
  git('add', '.');
  assert.deepEqual(await ws.workspaceReviewBase(repo, path, 'staged'), { original: '' });
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');
  put(join(repo, path), 'staged\n');
  git('add', '.');
  put(join(repo, path), 'working\n');
  put(join(repo, 'src-old', 'other.txt'));
  assert.deepEqual(await ws.workspaceReviewBase(repo, path, 'unstaged'), { original: 'staged\n' });
  assert.deepEqual(await ws.workspaceReviewBase(repo, path, 'staged'), { original: 'original\n' });
  assert.deepEqual(await ws.workspaceReviewBase(repo, 'src-old/other.txt', 'untracked'), { original: '' });
  const focused = await ws.workspaceGit(repo, join(repo, 'src'));
  assert.equal(focused?.head, execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
  assert.deepEqual(focused?.changes.map(c => [c.path, c.area]), [[path, 'staged'], [path, 'unstaged']]);
  assert.equal((await ws.workspaceGit(repo, elsewhere))?.changes.length, 0);
  symlinkSync(join(repo, path), join(repo, 'link'));
  assert.deepEqual(await ws.workspaceReviewBase(repo, 'link', 'untracked'), { original: null });
  await refused(ws.workspaceReviewBase(repo, '../outside', 'unstaged'), 400);
});

test('nothing outside the roots can be reached, also not by way of a symlink', async () => {
  put(join(notAdded, 'secret.txt'), 'no');
  put(join(data, 'notes', 'note.md'), 'not a root');
  await refused(ws.readWorkspaceFile(join(notAdded, 'secret.txt')), 403);
  await refused(ws.readWorkspaceFile(join(data, 'notes', 'note.md')), 403);
  await refused(ws.listFolder(data), 403);
  await refused(ws.readWorkspaceFile('sessions/site/.env'), 400);
  await refused(ws.readWorkspaceFile(join(sessions, 'site', '..', '..', 'notes', 'note.md')), 403);

  symlinkSync(join(notAdded, 'secret.txt'), join(sessions, 'site', 'leak.txt'));
  symlinkSync(notAdded, join(sessions, 'site', 'leak-dir'));
  await refused(ws.readWorkspaceFile(join(sessions, 'site', 'leak.txt')), 403);
  await refused(ws.listFolder(join(sessions, 'site', 'leak-dir')), 403);
  await refused(ws.saveWorkspaceFile(join(sessions, 'site', 'leak.txt'), 'changed', undefined), 403);
  assert.equal(readFileSync(join(notAdded, 'secret.txt'), 'utf8'), 'no');
  await refused(ws.createEntry(join(sessions, 'site', 'leak-dir', 'new.txt'), 'file'), 403);
});

test('a file opens as text with its line endings, or as a picture, binary, or read-only', async () => {
  put(join(elsewhere, 'win.txt'), 'one\r\ntwo\r\n');
  put(join(elsewhere, 'unix.txt'), 'one\ntwo\n');
  put(join(elsewhere, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  put(join(elsewhere, 'data.bin'), Buffer.from([1, 0, 2, 0]));
  put(join(elsewhere, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  put(join(elsewhere, 'big.log'), 'x'.repeat(5 * 1024 * 1024));

  const win = await ws.readWorkspaceFile(join(elsewhere, 'win.txt'));
  assert.equal(win.kind, 'text');
  assert.equal(win.text, 'one\r\ntwo\r\n');
  assert.equal(win.eol, 'crlf');
  assert.equal(win.readOnly, undefined);
  assert.equal((await ws.readWorkspaceFile(join(elsewhere, 'unix.txt'))).eol, 'lf');
  assert.equal((await ws.readWorkspaceFile(join(elsewhere, 'pic.png'))).kind, 'image');
  assert.equal((await ws.readWorkspaceFile(join(elsewhere, 'data.bin'))).kind, 'binary');
  assert.match((await ws.readWorkspaceFile(join(elsewhere, 'latin1.txt'))).readOnly ?? '', /not UTF-8/);
  const big = await ws.readWorkspaceFile(join(elsewhere, 'big.log'));
  assert.equal(big.truncated, true);
  assert.equal(big.text?.length, 256 * 1024);
  assert.match(big.readOnly ?? '', /too large/);
});

test('saving writes the file, unless it changed on disk since it was opened', async () => {
  const path = join(elsewhere, 'edit.ts');
  put(path, 'let a = 1;\n');
  const opened = await ws.readWorkspaceFile(path);
  const saved = await ws.saveWorkspaceFile(path, 'let a = 2;\n', opened.modified);
  assert.equal(readFileSync(path, 'utf8'), 'let a = 2;\n');
  assert.equal(saved.modified, statSync(path).mtimeMs);

  // Someone else (an agent) writes it; saving from the old copy is refused and says what is there now.
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(path, 'let a = 3;\n');
  await assert.rejects(ws.saveWorkspaceFile(path, 'let a = 4;\n', saved.modified), (err: unknown) => {
    assert.ok(err instanceof ws.SaveConflict);
    assert.equal(err.file.text, 'let a = 3;\n');
    return true;
  });
  assert.equal(readFileSync(path, 'utf8'), 'let a = 3;\n');
  // Without a base (keep mine), it is written.
  await ws.saveWorkspaceFile(path, 'let a = 4;\n', undefined);
  assert.equal(readFileSync(path, 'utf8'), 'let a = 4;\n');

  const times = await ws.statFiles([path, join(elsewhere, 'gone.ts'), join(notAdded, 'secret.txt')]);
  assert.equal(times[path], statSync(path).mtimeMs);
  assert.equal(times[join(elsewhere, 'gone.ts')], null);
  assert.equal(times[join(notAdded, 'secret.txt')], null);
});

test('files and folders can be made, renamed and deleted, but not the roots', async () => {
  await ws.createEntry(join(elsewhere, 'docs'), 'dir');
  await ws.createEntry(join(elsewhere, 'docs', 'a.md'), 'file');
  assert.equal(readFileSync(join(elsewhere, 'docs', 'a.md'), 'utf8'), '');
  await refused(ws.createEntry(join(elsewhere, 'docs', 'a.md'), 'file'), 409);
  // "docs/.." is the added folder itself, whose place is outside every root.
  await refused(ws.createEntry(join(elsewhere, 'docs', '..'), 'file'), 403);

  await ws.renameEntry(join(elsewhere, 'docs', 'a.md'), join(elsewhere, 'docs', 'b.md'));
  assert.ok(existsSync(join(elsewhere, 'docs', 'b.md')));
  put(join(elsewhere, 'docs', 'c.md'));
  await refused(ws.renameEntry(join(elsewhere, 'docs', 'b.md'), join(elsewhere, 'docs', 'c.md')), 409);
  await refused(ws.renameEntry(join(elsewhere, 'docs'), join(elsewhere, 'docs', 'inner')), 400);
  await refused(ws.renameEntry(join(elsewhere, 'docs', 'b.md'), join(sessions, 'b.md')), 400);
  await refused(ws.renameEntry(elsewhere, join(base, 'moved')), 403);
  await refused(ws.renameEntry(sessions, join(data, 'moved')), 403);

  // Deleting a link deletes the link, not what it points to.
  symlinkSync(join(elsewhere, 'docs', 'c.md'), join(elsewhere, 'link.md'));
  await ws.deleteEntry(join(elsewhere, 'link.md'));
  assert.ok(existsSync(join(elsewhere, 'docs', 'c.md')));
  await ws.deleteEntry(join(elsewhere, 'docs'));
  assert.ok(!existsSync(join(elsewhere, 'docs')));
  await refused(ws.deleteEntry(elsewhere), 403);
  await refused(ws.deleteEntry(sessions), 403);
  assert.ok(existsSync(elsewhere) && existsSync(sessions));
});

test('search finds matching lines, as typed, by case or by regular expression', async () => {
  const dir = join(elsewhere, 'find');
  put(join(dir, 'a.ts'), 'const Alpha = 1;\nconst beta = 2;\n');
  put(join(dir, 'b.md'), 'alpha and omega\n');
  put(join(dir, 'c.bin'), Buffer.from([0x61, 0x6c, 0x70, 0x68, 0x61, 0]));
  const plain = await ws.searchFiles(dir, 'alpha');
  assert.deepEqual(
    plain.results.map((result) => [result.path, result.matches.map((match) => `${match.line}:${match.column}`)]),
    [
      [join(dir, 'a.ts'), ['1:7']],
      [join(dir, 'b.md'), ['1:1']],
    ],
  );
  const cased = await ws.searchFiles(dir, 'Alpha', { caseSensitive: true });
  assert.deepEqual(cased.results.map((result) => result.path), [join(dir, 'a.ts')]);
  const regex = await ws.searchFiles(dir, 'const \\w+ = 2', { regex: true });
  assert.equal(regex.results[0]?.matches[0]?.line, 2);
  await refused(ws.searchFiles(dir, '(', { regex: true }), 400);

  const all = await ws.allFiles(dir);
  assert.deepEqual(all.files, ['a.ts', 'b.md', 'c.bin']);
});
