import type { CommitDetail, GitCommit, GitHistory, RevisionDiff, RevisionFile } from '../../shared/protocol.ts';
import { FileError } from './files.ts';
import { git, hunks, MAX_DIFF_CHARS, numstat } from './git.ts';
import { workspaceRepo } from './workspace.ts';

type Query = Record<string, unknown>;

// Historical paths may have been deleted. Pass literal repository-relative names to Git,
// never resolve them against today's working tree.
function pathName(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0') || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new FileError(400, 'Invalid repository path.');
  }
  return value;
}

function scopeOf(q: Query) {
  return q.scope ? pathName(q.scope) : '';
}

export async function historyPage(q: Query): Promise<GitHistory> {
  const repo = await workspaceRepo(q.repo);
  const scope = scopeOf(q);
  const file = q.file ? pathName(q.file) : '';
  if (file && scope && !file.startsWith(scope + '/')) throw new FileError(400, 'This file is outside the focused folder.');
  const skip = Number(q.skip ?? 0);
  if (!Number.isSafeInteger(skip) || skip < 0) throw new FileError(400, 'Invalid history position.');
  const search = typeof q.q === 'string' ? q.q.trim().toLowerCase() : '';
  // Scan a bounded window when filtering so a rare match cannot block on an entire large history.
  const limit = search ? 1500 : 50;
  if (!await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')) return { commits: [] };
  // The whole history is drawn as a graph, which needs every commit after the ones made on it,
  // even those made in the same second: --date-order sees to that.
  const graph = !file && !scope && !search;
  const log = await git(repo, [
    '--literal-pathspecs', 'log', '--no-show-signature', '--no-ext-diff', '--no-textconv', '--decorate=full',
    ...(graph ? ['--date-order'] : []),
    '-z', '--format=%x00%H%x00%P%x00%D%x00%an%x00%at%x00%s', '--skip=' + skip, '-n', String(limit + 1),
    ...(file ? ['--follow', '--name-only'] : []), 'HEAD', '--', ...(file || scope ? [file || scope] : []),
  ]);
  const parts = log.split('\0');
  const commits: GitHistory['commits'] = [];
  // The leading NUL separates records from the optional list of names. Git
  // reports the file's name at that commit, including before a rename.
  for (let i = 0, scanned = 0; i + 6 < parts.length; scanned++) {
    if (commits.length === 50 || scanned >= limit) return { commits, next: skip + scanned };
    i++;
    const sha = parts[i++]!;
    const parents = parts[i++]!.split(' ').filter(Boolean);
    const refs = decorations(parts[i++]!);
    const author = parts[i++]!;
    const at = Number(parts[i++]) * 1000;
    const subject = parts[i++]!;
    const path = file && parts[i] ? parts[i]!.replace(/^\n/, '') : undefined;
    while (parts[i]) i++;
    if (scope && path && !path.startsWith(scope + '/')) continue;
    if (search && ![sha, author, subject].some(text => text.toLowerCase().includes(search))) continue;
    commits.push({ sha, author, subject, at, path, parents, ...(refs.length ? { refs } : {}) });
  }
  return { commits };
}

/** git's list of the refs at a commit ("HEAD -> refs/heads/main, tag: refs/tags/v1"), told apart by kind. */
function decorations(text: string): NonNullable<GitCommit['refs']> {
  const refs: NonNullable<GitCommit['refs']> = [];
  for (const entry of text.split(', ').filter(Boolean)) {
    const head = /^HEAD -> refs\/heads\/(.+)$/.exec(entry);
    if (head) refs.push({ kind: 'head', name: head[1]! });
    else if (entry === 'HEAD') refs.push({ kind: 'head', name: 'HEAD' });
    else if (entry.startsWith('tag: refs/tags/')) refs.push({ kind: 'tag', name: entry.slice('tag: refs/tags/'.length) });
    else if (entry.startsWith('refs/heads/')) refs.push({ kind: 'branch', name: entry.slice('refs/heads/'.length) });
    // A remote's own HEAD only says which of its branches is the default one.
    else if (entry.startsWith('refs/remotes/') && !entry.endsWith('/HEAD')) refs.push({ kind: 'remote', name: entry.slice('refs/remotes/'.length) });
  }
  return refs;
}

// Merge commits are compared with the first parent. --root also handles the initial commit.
async function comparison(q: Query) {
  const repo = await workspaceRepo(q.repo);
  const sha = q.sha;
  if (typeof sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new FileError(400, 'Invalid commit.');
  try {
    await git(repo, ['merge-base', '--is-ancestor', sha, 'HEAD']);
  } catch {
    throw new FileError(404, 'This commit is no longer in the current history. Refresh to see the latest commits.');
  }
  const parents = await git(repo, ['rev-list', '--parents', '-1', sha]);
  const parent = parents.trim().split(' ')[1];
  const args = ['--literal-pathspecs', 'diff-tree', '-r', '-M', '--no-commit-id', '--root',
    '--no-color', '--no-textconv', '--no-ext-diff', ...(parent ? [parent] : []), sha];
  return { repo, sha, args, parent };
}

const statuses: Record<string, RevisionFile['status']> = {
  A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'type changed',
};

export async function commitDetail(q: Query): Promise<CommitDetail> {
  const { repo, sha, args, parent } = await comparison(q);
  const scope = scopeOf(q);
  const paths = scope ? [scope] : [];
  const [message, names, stats] = await Promise.all([
    git(repo, ['log', '--no-show-signature', '-1', '--format=%B', sha]),
    git(repo, [...args, '--name-status', '-z', '--', ...paths]),
    git(repo, [...args, '--numstat', '-z', '--', ...paths]),
  ]);
  const counts = numstat(stats);
  const parts = names.split('\0');
  const files: RevisionFile[] = [];
  for (let i = 0; i < parts.length && parts[i];) {
    const code = parts[i++]![0]!;
    const from = code === 'R' || code === 'C' ? parts[i++] : undefined;
    const path = parts[i++]!;
    files.push({ area: 'commit', path, from, status: statuses[code] ?? 'modified', ...counts.get(path) });
  }
  return { message: message.trim(), parent, files };
}

export async function commitDiff(q: Query): Promise<RevisionDiff> {
  const { repo, args } = await comparison(q);
  const path = pathName(q.path);
  const from = q.from ? pathName(q.from) : undefined;
  const whole = q.whole === '1';
  const context = whole ? 2147483647 : Math.min(100000, Math.max(3, Math.trunc(Number(q.context)) || 3));
  const result: RevisionDiff = { path, from, whole, binary: false, tooLarge: false, truncated: false, diff: '' };
  const out = await git(repo, [...args, '-p', '-U' + context, '--', ...(from ? [from] : []), path]);
  if (/^Binary files .* differ$/m.test(out)) return { ...result, binary: true };
  const diff = hunks(out);
  if (diff.length > MAX_DIFF_CHARS) return { ...result, truncated: true, diff: diff.slice(0, diff.lastIndexOf('\n', MAX_DIFF_CHARS) + 1) };
  return { ...result, diff };
}
