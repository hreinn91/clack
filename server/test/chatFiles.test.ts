import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// The real path: on macOS the temporary folder is a link (/var → /private/var), and Clack works with real paths.
const data = realpathSync(mkdtempSync(join(tmpdir(), 'clack-chatfiles-')));
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
const { listChatFiles, previewChatFile } = await import('../src/files.ts');
after(() => rmSync(data, { recursive: true, force: true }));

function put(path: string, text: string | Buffer = 'x') {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

test('a folder that is no git repository is listed whole, without dependencies or builds', async () => {
  const cwd = join(data, 'sessions', 'plain');
  put(join(cwd, 'README.md'), '# Hi');
  put(join(cwd, 'src', 'app.ts'));
  put(join(cwd, 'src', 'lib', 'util10.ts'));
  put(join(cwd, 'src', 'lib', 'util9.ts'));
  put(join(cwd, 'node_modules', 'left-pad', 'index.js'));
  put(join(cwd, 'dist', 'app.js'));
  put(join(cwd, '.env'), 'SECRET=1');
  const list = await listChatFiles(cwd);
  assert.deepEqual(list.files, ['.env', 'README.md', 'src/app.ts', 'src/lib/util9.ts', 'src/lib/util10.ts']);
  assert.equal(list.truncated, false);
  assert.equal(list.repoPrefix, undefined);
});

test("in a git repository, git's own list: ignored files left out, deleted ones too, and where the folder is", async () => {
  const repo = join(data, 'sessions', 'repo');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  put(join(repo, '.gitignore'), 'secret.txt\n');
  put(join(repo, 'web', 'main.ts'));
  put(join(repo, 'web', 'old.ts'));
  put(join(repo, 'web', 'secret.txt'));
  put(join(repo, 'top.md'));
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');
  rmSync(join(repo, 'web', 'old.ts'));
  put(join(repo, 'web', 'new.ts'));

  const whole = await listChatFiles(repo);
  assert.deepEqual(whole.files, ['.gitignore', 'top.md', 'web/main.ts', 'web/new.ts']);
  assert.equal(whole.repoPrefix, '');
  // A chat working in a folder inside the repository sees that folder, and is told where it is.
  const inside = await listChatFiles(join(repo, 'web'));
  assert.deepEqual(inside.files, ['main.ts', 'new.ts']);
  assert.equal(inside.repoPrefix, 'web');
});

test('a file is read as text, a picture or binary, and nothing outside the folder', async () => {
  const cwd = join(data, 'sessions', 'reader');
  put(join(cwd, 'notes.txt'), 'line one\nline two\n');
  put(join(cwd, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  put(join(cwd, 'blob.bin'), Buffer.from([1, 0, 2, 3]));
  put(join(data, 'sessions', 'secret.txt'), 'not yours');
  symlinkSync(join(data, 'sessions', 'secret.txt'), join(cwd, 'link.txt'));

  const text = await previewChatFile(cwd, 'notes.txt');
  assert.equal(text.kind, 'text');
  assert.equal(text.text, 'line one\nline two\n');
  assert.equal(text.path, 'notes.txt');
  assert.equal((await previewChatFile(cwd, 'logo.png')).kind, 'image');
  assert.equal((await previewChatFile(cwd, 'blob.bin')).kind, 'binary');

  const refused = async (path: unknown, status: number) =>
    assert.rejects(previewChatFile(cwd, path), (err: { status?: number }) => err.status === status);
  await refused('../secret.txt', 403);
  await refused('/etc/passwd', 404); // read as notes inside the folder: "etc/passwd", which is not there
  await refused('link.txt', 403);
  await refused('missing.txt', 404);
  await refused('', 400);
});

test('on request, what git ignores is listed apart, but never dependency or build folders', async () => {
  const repo = join(data, 'sessions', 'ignoring');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  put(join(repo, '.gitignore'), '.env\nlogs/\nnode_modules/\nbuild/\n');
  put(join(repo, 'app.ts'));
  put(join(repo, '.env'), 'TOKEN=1');
  put(join(repo, 'logs', 'today.log'));
  put(join(repo, 'logs', 'old', 'may.log'));
  put(join(repo, 'node_modules', 'pkg', 'index.js'));
  put(join(repo, 'build', 'out.js'));
  git('init', '-q');

  const plain = await listChatFiles(repo);
  assert.deepEqual(plain.files, ['.gitignore', 'app.ts']);
  assert.equal(plain.ignored, undefined, 'not unless asked');
  const all = await listChatFiles(repo, { ignored: true });
  assert.deepEqual(all.files, ['.gitignore', 'app.ts']);
  assert.deepEqual(all.ignored, ['.env', 'logs/old/may.log', 'logs/today.log']);
});
