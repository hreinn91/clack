import type { GitRef, GitRefs } from '../../shared/protocol.ts';
import { FileError } from './files.ts';
import { git, gitChange } from './git.ts';
import { branchSwitchedIn, chatWorkingIn } from './sessions.ts';
import { workspaceRepoOf } from './workspace.ts';

// Switching a repository to another branch, a remote's branch or a tag, from
// the branch shown under a chat or in Edit mode. Only with nothing
// uncommitted in the files git tracks (new files that git does not track yet
// are fine, unless the switch would write over one: git says so), and not
// while a chat's agent is at work there, as the files would change under it.

/** Refs listed at most, the most recent first. */
const MAX_REFS = 500;

const PREFIX: Record<GitRef['kind'], string> = { branch: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' };

/** What the repository a file or folder is in can switch to. */
export async function gitRefs(path: unknown): Promise<GitRefs> {
  return refsOf(await workspaceRepoOf(path));
}

async function refsOf(repo: string): Promise<GitRefs> {
  const [list, head, branch, status] = await Promise.all([
    git(repo, [
      'for-each-ref', '--sort=-creatordate', `--count=${MAX_REFS + 1}`,
      '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(creatordate:unix)%00%(upstream:short)%00%(subject)',
      'refs/heads', 'refs/remotes', 'refs/tags',
    ]),
    git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => ''),
    // Empty when HEAD is on a commit of its own.
    git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => ''),
    git(repo, ['status', '--porcelain=v1', '--untracked-files=no']),
  ]);
  const refs: GitRef[] = [];
  const lines = list.split('\n').filter(Boolean);
  for (const line of lines.slice(0, MAX_REFS)) {
    const [ref = '', sha = '', peeled = '', at = '', upstream = '', subject = ''] = line.split('\0');
    const kind = (Object.keys(PREFIX) as GitRef['kind'][]).find((k) => ref.startsWith(PREFIX[k]));
    if (!kind) continue;
    const name = ref.slice(PREFIX[kind].length);
    // A remote's own HEAD only says which of its branches is the default one.
    if (kind === 'remote' && name.endsWith('/HEAD')) continue;
    refs.push({ kind, name, sha: peeled || sha, at: Number(at) * 1000, subject, ...(upstream ? { upstream } : {}) });
  }
  const busy = chatWorkingIn(repo);
  return {
    repo,
    ...(branch.trim() ? { branch: branch.trim() } : {}),
    head: head.trim(),
    changed: status.split('\n').filter(Boolean).length,
    ...(busy ? { busy: busy.title ?? 'A chat' } : {}),
    refs,
    truncated: lines.length > MAX_REFS,
  };
}

/** Switches the repository a file or folder is in to a branch, a remote's branch (as a local branch following it) or a tag. */
export async function switchRef(path: unknown, kind: unknown, name: unknown): Promise<GitRefs> {
  const repo = await workspaceRepoOf(path);
  if (kind !== 'branch' && kind !== 'remote' && kind !== 'tag') throw new FileError(400, 'Choose a branch or a tag.');
  // A name starting with "-" would be read as an option.
  if (typeof name !== 'string' || !name || name.startsWith('-') || name.includes('\0') || name.length > 250) {
    throw new FileError(400, 'That is not a branch or a tag.');
  }
  const ref = PREFIX[kind] + name;
  if (!(await exists(repo, ref))) throw new FileError(404, `There is no ${kind === 'tag' ? 'tag' : 'branch'} ${name} any more. Refresh the list.`);
  const before = await refsOf(repo);
  if (before.busy) throw new FileError(409, `${before.busy} is working in this repository. Wait for it to finish, or stop it, then switch.`);
  if (before.changed) {
    throw new FileError(409, `${before.changed} ${before.changed === 1 ? 'file has' : 'files have'} uncommitted changes. Commit or stash them, then switch.`);
  }
  let args: string[];
  if (kind === 'branch') args = ['switch', name];
  else if (kind === 'tag') args = ['switch', '--detach', ref];
  else {
    // origin/feature/x becomes feature/x here, or the branch of that name if there is one already.
    const local = name.slice(name.indexOf('/') + 1);
    if (!local || local.startsWith('-')) throw new FileError(400, 'That is not a branch or a tag.');
    args = (await exists(repo, PREFIX.branch + local)) ? ['switch', local] : ['switch', '--create', local, '--track', name];
  }
  try {
    await gitChange(repo, args);
  } catch (err) {
    throw new FileError(409, err instanceof Error ? err.message : 'git could not switch.');
  }
  branchSwitchedIn(repo);
  return refsOf(repo);
}

async function exists(repo: string, ref: string): Promise<boolean> {
  return !!(await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(() => ''));
}
