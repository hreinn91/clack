import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { editorAddress, parseEditorAddress } from '../../web/src/lib/editorRoute.ts';
import { chatFileLink } from '../../web/src/lib/editorChats.ts';
import { changesHref } from '../../web/src/lib/gitChanges.ts';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clack-review-')));
process.env.CLACK_DATA_DIR = join(dir, 'data');
process.env.CLACK_TOKEN = 'testing';
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
const { commitDetail, commitDiff, historyPage } = await import('../src/gitReview.ts');
const { githubSlug, listPulls, pullDetail, pullFiles } = await import('../src/pulls.ts');
after(() => rmSync(dir, { recursive: true, force: true }));

function repository(name: string) {
  const repo = join(dir, 'data/sessions', name);
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test Author');
  git('config', 'user.email', 'author@example.invalid');
  function commit(message: string) {
    git('add', '.');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  return { repo, git, commit };
}

test('split editor, expand and restore preserve editor targets independently of chat tabs', () => {
  const chat = '00000000-0000-0000-0000-000000000001';
  const review = changesHref({ folder: '/work', file: 'a#b', area: 'unstaged' });
  for (const expanded of [true, false]) {
    const address = editorAddress(review, chat, expanded);
    const parsed = parseEditorAddress(address)!;
    assert.equal(parsed.restore, chat);
    assert.deepEqual(parsed.changes, { folder: '/work', file: 'a#b', area: 'unstaged' });
    assert.equal(editorAddress(parsed.target, chat, expanded), address);
  }
  const link = parseEditorAddress(editorAddress('#/edit?path=%2Fa%20b&line=23', chat));
  assert.equal(link?.path, '/a b');
  assert.equal(link?.line, 23);
  assert.equal(parseEditorAddress('#/edit?path=/work/../bad')?.path, undefined);
  assert.equal(parseEditorAddress('#/s/' + chat + '?beside=new'), undefined);
  assert.equal(parseEditorAddress('#/edit?view=history&repo=/work&file=demo')?.git?.file, 'demo');
});

test('read-only history, scoped commits, rename following and literal paths', async () => {
  const { repo, git, commit } = repository('project');
  assert.deepEqual((await historyPage({ repo })).commits, []);
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src', '[a].txt'), 'one\ntwo\n');
  writeFileSync(join(repo, 'src', 'a.txt'), 'a\n');
  writeFileSync(join(repo, 'outside'), 'misc\n');
  const first = commit('Initial snapshot');
  git('mv', 'src/[a].txt', 'src/new file.txt');
  const rename = commit('Rename example');
  writeFileSync(join(repo, 'outside'), 'updated\n');
  commit('Outside');
  writeFileSync(join(repo, 'src/new file.txt'), 'one\nthree\n');
  writeFileSync(join(repo, 'src/image'), Buffer.from([0, 1, 0]));
  const edit = commit('Edit example');
  git('rm', 'src/new file.txt');
  const deleted = commit('Remove example');
  writeFileSync(join(repo, 'outside'), 'working copy\n');
  const status = git('status', '--porcelain');
  assert.deepEqual((await historyPage({ repo, scope: 'src' })).commits.map(c => c.sha), [deleted, edit, rename, first]);
  assert.deepEqual((await historyPage({ repo, file: 'src/new file.txt' })).commits.map(c => c.sha), [deleted, edit, rename, first]);
  assert.equal((await historyPage({ repo, file: 'src/new file.txt' })).commits.at(-1)?.path, 'src/[a].txt');
  assert.equal((await historyPage({ repo, q: 'aUthor' })).commits.length, 5);
  assert.equal((await historyPage({ repo, q: 'rename' })).commits[0]?.sha, rename);
  assert.equal((await historyPage({ repo, q: first.slice(0, 10) })).commits[0]?.sha, first);
  const initial = await commitDetail({ repo, sha: first, scope: 'src' });
  assert.equal(initial.parent, undefined);
  assert.equal(initial.files.length, 2);
  assert.equal(initial.files[0]?.added, 2);
  const diff = await commitDiff({ repo, sha: first, path: 'src/[a].txt' });
  assert.match(diff.diff, /\+one\n\+two/);
  assert.doesNotMatch(diff.diff, /\+a\n/);
  const renamed = await commitDetail({ repo, sha: rename });
  assert.equal(renamed.files[0]?.from, 'src/[a].txt');
  assert.equal(renamed.files[0]?.status, 'renamed');
  assert.ok((await commitDiff({ repo, sha: edit, path: 'src/image' })).binary);
  assert.match((await commitDiff({ repo, sha: deleted, path: 'src/new file.txt' })).diff, /-three/);
  assert.equal(git('status', '--porcelain'), status);
  assert.equal(git('rev-parse', 'HEAD'), deleted);
  await assert.rejects(commitDetail({ repo, sha: 'HEAD~1' }), /Invalid commit/);
  await assert.rejects(commitDiff({ repo, sha: first, path: '../escape' }), /Invalid repository path/);
  await assert.rejects(historyPage({ repo, scope: 'src', file: 'outside' }), /outside/);
  await assert.rejects(historyPage({ repo: join(repo, 'src') }), /top of a git/);
  symlinkSync(dir, join(repo, 'link'));
  await assert.rejects(historyPage({ repo: join(repo, 'link') }), /outside/);
});

test('history pages cover the current branch and compare a merge with its first parent', async () => {
  const { repo, git, commit } = repository('merged');
  writeFileSync(join(repo, 'a'), 'start');
  commit('start');
  git('checkout', '-qb', 'side');
  writeFileSync(join(repo, 'b'), 'side');
  commit('side');
  git('checkout', '-q', 'main');
  writeFileSync(join(repo, 'a'), 'main');
  const parent = commit('main');
  git('merge', '-q', '--no-edit', 'side');
  const sha = git('rev-parse', 'HEAD');
  const detail = await commitDetail({ repo, sha });
  assert.equal(detail.parent, parent);
  assert.deepEqual(detail.files.map(file => file.path), ['b']);
  // Create commits directly, keeping the working tree unchanged.
  let tip = sha;
  for (let i = 0; i < 48; i++) tip = git('commit-tree', 'HEAD^{tree}', '-p', tip, '-m', 'entry ' + i);
  git('update-ref', 'HEAD', tip);
  const page = await historyPage({ repo });
  assert.equal(page.commits.length, 50);
  assert.equal(page.next, 50);
  const last = await historyPage({ repo, skip: page.next });
  assert.equal(last.commits.length, 2);
  assert.equal(last.next, undefined);
  git('checkout', '-q', '--detach', parent);
  await assert.rejects(commitDetail({ repo, sha }), /current history/);
});

test('GitHub access uses the local remote, pages through drafts and handles missing CLI and login', async () => {
  const { repo, git } = repository('remote');
  assert.equal(githubSlug('git@github.com:org/demo.git'), 'org/demo');
  assert.equal(githubSlug('ssh://git@github.com/org/demo'), 'org/demo');
  assert.equal(githubSlug('https://github.com.evil.example/org/demo'), undefined);
  assert.equal(githubSlug('https://github.com/owner/..'), undefined);
  await assert.rejects(listPulls({ repo }), /no GitHub/);
  git('remote', 'add', 'origin', 'https://github.com/owner/project.git');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const path = process.env.PATH;
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
  process.env.PATH = bin;
  try {
    await assert.rejects(listPulls({ repo }), /Install GitHub CLI/);
    const fake = join(bin, 'gh');
    writeFileSync(fake, '#!/bin/sh\necho "gh auth login" >&2\nexit 1\n', { mode: 0o755 });
    await assert.rejects(listPulls({ repo }), /gh auth login/);
    writeFileSync(fake, '#!' + process.execPath + '\n' + [
      "const arg = process.argv.at(-1), args = process.argv.join(' ');",
      "if (!args.includes('owner/project')) process.exit(1);",
      "if (args.includes('pr view')) console.log(JSON.stringify({body:'Hello',changedFiles:1,statusCheckRollup:[{name:'test', conclusion:'SUCCESS'}]}));",
      "else if (arg.includes('/pulls/7/files?')) console.log(JSON.stringify([{filename:'a', status:'removed', deletions:1, additions:0,patch:'@@ -1 +0,0 @@'}]));",
      "else if (arg.includes('state=open')) console.log(JSON.stringify(Array.from({length:arg.endsWith('page=1') ? 50 : 1}, (_, i)=>({number:i+1,title:'Pull',user:{login:'Dev'},draft:true,updated_at:'2026-01-02',head:{ref:'test'},base:{ref:'main'}}))));",
      "else process.exit(1);",
    ].join('\n'));
    const first = await listPulls({ repo });
    assert.equal(first.pulls.length, 50);
    assert.equal(first.next, 2);
    assert.equal((await listPulls({ repo, page: first.next })).pulls[0]?.draft, true);
    assert.equal((await pullDetail({ repo, number: '7' })).checks?.[0]?.status, 'SUCCESS');
    assert.equal((await pullFiles({ repo, number: '7' })).files[0]?.status, 'deleted');
    await assert.rejects(pullDetail({ repo, number: '--help' }), /Invalid pull/);
  } finally { process.env.PATH = path; }
});

test('chat file links stay in the chat folder and preserve line ranges', () => {
  const local = (link: string) => chatFileLink(link, '/work');
  assert.deepEqual(local('src/app.ts#L12-L20'), { path: 'src/app.ts', lines: { from: 12, to: 20 } });
  assert.equal(local('/work/src/my%20app.ts:25:3')?.lines?.from, 25);
  assert.equal(local('./README.md')?.path, 'README.md');
  for (const link of ['https://example.com', '//example.com', '#readme', '../other', '/work2/file', '%2e%2e/foo', 'mailto:a@b.com']) {
    assert.equal(local(link), undefined);
  }
});
