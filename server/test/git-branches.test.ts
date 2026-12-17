import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// Switching a repository to another branch or tag, from the branch shown in a
// chat or in Edit mode, and the history the graph is drawn from.

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clack-branches-')));
process.env.CLACK_DATA_DIR = join(dir, 'data');
process.env.CLACK_TOKEN = 'testing';
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
const { gitRefs, switchRef } = await import('../src/gitBranches.ts');
const { historyPage } = await import('../src/gitReview.ts');
after(() => rmSync(dir, { recursive: true, force: true }));

function repository(name: string) {
  const repo = join(dir, 'data/sessions', name);
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Alex');
  git('config', 'user.email', 'alex@example.invalid');
  function commit(message: string, file = 'readme.md', text = message) {
    writeFileSync(join(repo, file), text + '\n');
    git('add', '.');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  return { repo, git, commit };
}

test('the history for the graph: each commit with its parents, after every commit made on it, and its refs', async () => {
  const { repo, git, commit } = repository('graph');
  // All in the same second, as a script or a rebase makes them: the order must still hold.
  const first = commit('first');
  git('tag', '-a', 'v1', '-m', 'Release 1');
  git('switch', '-qc', 'wind');
  const side = commit('wind speed', 'wind.txt');
  git('switch', '-q', 'main');
  const main = commit('rain gauge', 'rain.txt');
  git('merge', '-q', '--no-ff', '--no-edit', 'wind');
  const merge = git('rev-parse', 'HEAD');
  const { commits } = await historyPage({ repo });
  const order = commits.map((c) => c.sha);
  assert.equal(order[0], merge);
  for (const c of commits) for (const parent of c.parents ?? []) assert.ok(order.indexOf(parent) > order.indexOf(c.sha), `${c.subject} comes before its parents`);
  assert.deepEqual(commits.find((c) => c.sha === merge)?.parents, [main, side]);
  assert.deepEqual(commits.find((c) => c.sha === first)?.parents, []);
  assert.deepEqual(commits.find((c) => c.sha === merge)?.refs, [{ kind: 'head', name: 'main' }]);
  assert.deepEqual(commits.find((c) => c.sha === side)?.refs, [{ kind: 'branch', name: 'wind' }]);
  assert.deepEqual(commits.find((c) => c.sha === first)?.refs, [{ kind: 'tag', name: 'v1' }]);
});

test('branches, a remote branch and tags to switch to, and switching to each', async () => {
  const { repo, git, commit } = repository('station');
  const first = commit('first');
  git('tag', 'v1');
  git('switch', '-qc', 'forecast');
  const forecast = commit('forecast page', 'forecast.txt');
  git('switch', '-q', 'main');
  commit('main work', 'main.txt');
  // A remote with a branch that is not here yet.
  const origin = join(dir, 'origin.git');
  execFileSync('git', ['clone', '-q', '--bare', repo, origin]);
  git('remote', 'add', 'origin', origin);
  git('push', '-q', 'origin', 'forecast:topic');
  git('fetch', '-q', 'origin');

  const refs = await gitRefs(repo);
  assert.equal(refs.repo, repo);
  assert.equal(refs.branch, 'main');
  assert.equal(refs.changed, 0);
  const names = (kind: string) => refs.refs.filter((r) => r.kind === kind).map((r) => r.name).sort();
  assert.deepEqual(names('branch'), ['forecast', 'main']);
  assert.ok(names('remote').includes('origin/topic'));
  assert.ok(!names('remote').some((name) => name.endsWith('/HEAD')), "a remote's HEAD is left out");
  assert.deepEqual(names('tag'), ['v1']);
  assert.equal(refs.refs.find((r) => r.name === 'v1')?.sha, first);

  let now = await switchRef(repo, 'branch', 'forecast');
  assert.equal(now.branch, 'forecast');
  assert.equal(now.head, forecast);
  now = await switchRef(join(repo, 'forecast.txt'), 'tag', 'v1');
  assert.equal(now.branch, undefined, 'a tag is checked out on its own');
  assert.equal(now.head, first);
  now = await switchRef(repo, 'remote', 'origin/topic');
  assert.equal(now.branch, 'topic', "a remote's branch becomes a branch here");
  assert.equal(git('rev-parse', '--abbrev-ref', 'topic@{upstream}'), 'origin/topic', 'that follows it');
  now = await switchRef(repo, 'remote', 'origin/topic');
  assert.equal(now.branch, 'topic', 'the second time, the branch made the first time');
});

test('not with uncommitted changes, and not to something that is not a ref', async () => {
  const { repo, git, commit } = repository('careful');
  commit('first');
  git('branch', 'other');
  writeFileSync(join(repo, 'readme.md'), 'changed\n');
  assert.equal((await gitRefs(repo)).changed, 1);
  await assert.rejects(switchRef(repo, 'branch', 'other'), /1 file has uncommitted changes/);
  git('add', 'readme.md');
  await assert.rejects(switchRef(repo, 'branch', 'other'), /uncommitted changes/, 'staged changes too');
  git('reset', '-q', '--hard');
  writeFileSync(join(repo, 'notes.txt'), 'not tracked\n');
  assert.equal((await gitRefs(repo)).changed, 0, 'new files git does not track do not count');
  assert.equal((await switchRef(repo, 'branch', 'other')).branch, 'other');
  for (const [kind, name] of [['branch', '-f'], ['branch', 'nowhere'], ['tag', 'other'], ['commit', 'main'], ['branch', '']]) {
    await assert.rejects(switchRef(repo, kind, name), /not a branch|no branch|no tag|Choose a branch/, `${kind} ${name}`);
  }
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'other', 'nothing was switched');
  await assert.rejects(gitRefs(join(dir, 'elsewhere')), /does not exist|outside|not/);
});
