import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// Every repository in Clack's folders, for the repository picker in Edit mode.
const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-repos-')));
const data = join(base, 'data');
const code = join(base, 'code');
mkdirSync(join(data, 'sessions'), { recursive: true });
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
const { addRoot } = await import('../src/folders.ts');
const { forgetRepos, githubRemote, workspaceRepos } = await import('../src/repos.ts');
after(() => rmSync(base, { recursive: true, force: true }));

function repo(path: string, config = '') {
  mkdirSync(join(path, '.git'), { recursive: true });
  writeFileSync(join(path, '.git', 'config'), config);
}

test('a remote config gives origin’s GitHub repository first, then any other on GitHub', () => {
  assert.equal(githubRemote('[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/alex/up.git\n[remote "origin"]\n\turl = git@github.com:alex/rain-gauge.git\n'), 'alex/rain-gauge');
  assert.equal(githubRemote('[remote "fork"]\n\turl = https://github.com/alex/fork\n[remote "origin"]\n\turl = https://gitlab.com/alex/x.git\n'), 'alex/fork');
  assert.equal(githubRemote('[remote "origin"]\n\turl = https://gitlab.com/alex/x.git\n'), undefined);
});

test('repositories are found a few folders down, not inside one another or in dependency folders', async () => {
  repo(join(code, 'forecast-api'), '[remote "origin"]\n\turl = https://github.com/alex/forecast-api.git\n');
  repo(join(code, 'clients', 'alex', 'rain-gauge'), '[remote "origin"]\n\turl = git@github.com:alex/rain-gauge.git\n');
  repo(join(code, 'clients', 'alex', 'rain-gauge', 'vendor-lib'));
  repo(join(code, 'node_modules', 'some-package'));
  repo(join(code, '.cache', 'hidden'));
  repo(join(code, 'a', 'b', 'c', 'd', 'too-deep'));
  repo(join(data, 'sessions', 'project'));
  // A worktree: ".git" is a file naming the main checkout's folder, whose config has the remote.
  mkdirSync(join(code, 'forecast-api', '.git', 'worktrees', 'wt'), { recursive: true });
  writeFileSync(join(code, 'forecast-api', '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
  mkdirSync(join(code, 'wt'), { recursive: true });
  writeFileSync(join(code, 'wt', '.git'), `gitdir: ${join(code, 'forecast-api', '.git', 'worktrees', 'wt')}\n`);
  await addRoot(code);
  forgetRepos();
  const { repos, truncated } = await workspaceRepos();
  assert.equal(truncated, false);
  assert.deepEqual(repos, [
    { path: join(code, 'clients', 'alex', 'rain-gauge'), github: 'alex/rain-gauge' },
    { path: join(code, 'forecast-api'), github: 'alex/forecast-api' },
    { path: join(code, 'wt'), github: 'alex/forecast-api' },
    { path: join(data, 'sessions', 'project') },
  ]);
});
