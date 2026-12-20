import { execFile } from 'node:child_process';
import type { PullCommits, PullDetail, PullFiles, PullPage, RevisionFile } from '../../shared/protocol.ts';
import { FileError } from './files.ts';
import { git, MAX_DIFF_CHARS } from './git.ts';
import { workspaceRepo } from './workspace.ts';

type Query = Record<string, unknown>;

// Choose a GitHub remote from this checkout. Only a fixed github.com API endpoint
// receives credentials. Never forward a remote URL or accept a slug from the client.
export function githubSlug(url: string): string | undefined {
  const match = /^(?:https:\/\/(?:[^/@\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([a-z0-9-]+)\/([a-z0-9_.-]+?)\/?$/i.exec(url);
  const name = match?.[2]?.replace(/\.git$/i, '');
  if (!name || name === '.' || name === '..') return;
  return match![1] + '/' + name;
}

async function remoteFor(q: Query) {
  const repo = await workspaceRepo(q.repo);
  const config = await git(repo, ['config', '--local', '-z', '--get-regexp', '^remote\\..*\\.url$']).catch(() => '');
  let fallback: string | undefined;
  for (const entry of config.split('\0')) {
    const [key, url] = entry.split('\n');
    const slug = url && githubSlug(url);
    if (!slug) continue;
    if (key === 'remote.origin.url') return slug;
    fallback ??= slug;
  }
  if (!fallback) throw new FileError(400, 'This repository has no GitHub.com remote.');
  return fallback;
}

function gh<T>(args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile('gh', args, {
      timeout: 20_000, maxBuffer: 24 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_HOST: 'github.com', GH_PAGER: 'cat' },
    }, (error, stdout, stderr) => {
      if (error) {
        const message = error.code === 'ENOENT' ? 'Install GitHub CLI (gh) on the Clack server to browse pull requests.'
          : /rate limit/i.test(stderr) ? 'GitHub rate limit reached. Try again later.'
          : /auth login|not logged|authentication|bad credentials|HTTP 401|GH_TOKEN/i.test(stderr) ? 'Sign in with gh auth login on the Clack server, then refresh.'
          : /HTTP 40[34]|could not resolve to a repository/i.test(stderr) ? 'The server’s GitHub account cannot access this repository.'
          : error.killed ? 'GitHub took too long to respond. Try again.'
          : 'Could not load data from GitHub. Check the server connection and GitHub access.';
        // stderr may include sensitive information. A gh auth failure is not a Clack logout.
        reject(new FileError(502, message));
        return;
      }
      try { resolve(JSON.parse(stdout) as T); }
      catch { reject(new FileError(502, 'GitHub returned an unreadable response.')); }
    });
  });
}

function positive(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new FileError(400, 'Invalid pull request or page number.');
  return n;
}

type Row = {
  number: number; title: string; user: { login: string } | null; draft: boolean;
  updated_at: string; base: { ref: string }; head: { ref: string };
};

export async function listPulls(q: Query): Promise<PullPage> {
  const remote = await remoteFor(q);
  const page = positive(q.page ?? 1);
  const rows = await gh<Row[]>(['api', '--hostname', 'github.com',
    'repos/' + remote + '/pulls?state=open&per_page=50&page=' + page]);
  const pulls = rows.map(row => ({
    number: row.number, title: row.title, author: row.user?.login ?? 'Unknown', draft: !!row.draft,
    at: Date.parse(row.updated_at), head: row.head.ref, base: row.base.ref,
    url: 'https://github.com/' + remote + '/pull/' + row.number,
  }));
  return { remote, pulls, next: rows.length === 50 ? page + 1 : undefined };
}

type Check = { name?: string; context?: string; conclusion?: string; state?: string; status?: string };
export async function pullDetail(q: Query): Promise<PullDetail> {
  const remote = await remoteFor(q);
  const number = positive(q.number);
  const args = ['pr', 'view', String(number), '--repo', 'github.com/' + remote, '--json'];
  // Some private repositories grant read access to pull requests but not Actions.
  try {
    const data = await gh<PullDetail & { statusCheckRollup?: Check[] }>([...args, 'body,changedFiles,statusCheckRollup']);
    const checks = data.statusCheckRollup?.map(c => ({
      name: c.name || c.context || 'Check', status: c.conclusion || c.state || c.status || 'UNKNOWN',
    }));
    return { body: data.body, changedFiles: data.changedFiles, checks };
  } catch (error) {
    if (!(error instanceof FileError) || !error.message.startsWith('Could not load')) throw error;
    return gh<PullDetail>([...args, 'body,changedFiles']);
  }
}

type FileRow = { filename: string; previous_filename?: string; status: string; additions: number; deletions: number; patch?: string };
function fileOf(row: FileRow): RevisionFile {
  const status = row.status === 'removed' ? 'deleted' : row.status === 'renamed' || row.status === 'added' || row.status === 'copied' ? row.status : 'modified';
  return {
    area: 'pull', path: row.filename, from: row.previous_filename, status,
    added: row.additions, deleted: row.deletions,
    patch: row.patch && row.patch.length <= MAX_DIFF_CHARS ? row.patch : undefined,
  };
}

export async function pullFiles(q: Query): Promise<PullFiles> {
  const remote = await remoteFor(q);
  const number = positive(q.number);
  const page = positive(q.page ?? 1);
  const rows = await gh<FileRow[]>(['api', '--hostname', 'github.com',
    'repos/' + remote + '/pulls/' + number + '/files?per_page=30&page=' + page]);
  return { files: rows.map(fileOf), next: rows.length === 30 && page < 100 ? page + 1 : undefined };
}

type CommitRow = {
  sha: string;
  commit: { message: string; author: { name?: string; date?: string } | null };
  author: { login: string } | null;
};
/** The commits of a pull request, oldest first, as GitHub lists them (250 at most). */
export async function pullCommits(q: Query): Promise<PullCommits> {
  const remote = await remoteFor(q);
  const number = positive(q.number);
  const page = positive(q.page ?? 1);
  const rows = await gh<CommitRow[]>(['api', '--hostname', 'github.com',
    'repos/' + remote + '/pulls/' + number + '/commits?per_page=100&page=' + page]);
  const commits = rows.map((row) => {
    const [subject = '', ...rest] = row.commit.message.split('\n');
    return {
      sha: row.sha, subject, message: rest.join('\n').trim(),
      author: row.author?.login ?? row.commit.author?.name ?? 'Unknown',
      at: Date.parse(row.commit.author?.date ?? '') || 0,
    };
  });
  return { commits, next: rows.length === 100 && page < 3 ? page + 1 : undefined };
}

/** The files one commit of a pull request changed, with their patches, from GitHub. */
export async function pullCommitFiles(q: Query): Promise<PullFiles> {
  const remote = await remoteFor(q);
  const sha = q.sha;
  if (typeof sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new FileError(400, 'Invalid commit.');
  const page = positive(q.page ?? 1);
  const row = await gh<{ files?: FileRow[] }>(['api', '--hostname', 'github.com',
    'repos/' + remote + '/commits/' + sha + '?per_page=30&page=' + page]);
  const files = (row.files ?? []).map(fileOf);
  return { files, next: files.length === 30 && page < 100 ? page + 1 : undefined };
}
