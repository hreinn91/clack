import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { WorkspaceRepos } from '../../shared/protocol.ts';
import { githubSlug } from './pulls.ts';
import { workspaceRoots } from './workspace.ts';

// Every git repository in Clack's folders (data/sessions and the folders added
// from this computer), for choosing one in Edit mode: its pull requests or its
// history. The tree only knows the repositories in folders opened so far, which
// with many folders leaves most of them out. Found by looking a few folders
// down from each top folder, without running git, so hundreds stay quick.

/** How far below a top folder repositories are looked for. */
const MAX_DEPTH = 4;
const MAX_REPOS = 1000;
/** Folders looked into at most, and for how long, before the list is given as it is (truncated). */
const MAX_FOLDERS = 20_000;
const BUDGET_MS = 4000;
/** Kept this long, so opening the list again is instant. */
const CACHE_MS = 30_000;

/** Folders that hold dependencies, builds or caches: never a project of their own. */
const SKIP = new Set(['node_modules', 'bower_components', 'vendor', 'dist', 'build', 'target', 'out', 'venv', '__pycache__', 'Pods', 'DerivedData']);

let cached: { at: number; key: string; result: WorkspaceRepos } | undefined;

export async function workspaceRepos(): Promise<WorkspaceRepos> {
  const roots = workspaceRoots().filter((root) => !root.missing).map((root) => root.path);
  const key = roots.join('\0');
  if (cached && cached.key === key && Date.now() - cached.at < CACHE_MS) return cached.result;
  const result = await scan(roots);
  cached = { at: Date.now(), key, result };
  return result;
}

async function scan(roots: string[]): Promise<WorkspaceRepos> {
  const started = Date.now();
  const repos: WorkspaceRepos['repos'] = [];
  const seen = new Set<string>();
  let folders = 0;
  let truncated = false;
  // Breadth first, so the repositories near the top come before a deep folder runs out the budget.
  let level = roots.map((path) => ({ path, depth: 0 }));
  while (level.length) {
    const next: typeof level = [];
    for (const { path, depth } of level) {
      if (repos.length >= MAX_REPOS || ++folders > MAX_FOLDERS || Date.now() - started > BUDGET_MS) {
        truncated = true;
        break;
      }
      let entries: Dirent[];
      try {
        entries = await readdir(path, { withFileTypes: true });
      } catch {
        continue;
      }
      const git = entries.find((entry) => entry.name === '.git' && (entry.isDirectory() || entry.isFile()));
      if (git) {
        if (!seen.has(path)) {
          seen.add(path);
          const github = await githubOf(join(path, '.git'), git.isFile());
          repos.push({ path, ...(github ? { github } : {}) });
        }
        // What is inside a repository belongs to it (submodules, vendored copies).
        continue;
      }
      if (depth >= MAX_DEPTH) continue;
      for (const entry of entries) {
        // Links are not followed: they could lead out of the folder, or round in a circle.
        if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
        next.push({ path: join(path, entry.name), depth: depth + 1 });
      }
    }
    if (truncated) break;
    level = next;
  }
  repos.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  return { repos, truncated };
}

/** The GitHub.com repository a checkout's remotes point at (origin first), read from its config file. */
async function githubOf(dotGit: string, isFile: boolean): Promise<string | undefined> {
  let dir = dotGit;
  if (isFile) {
    // A worktree or submodule: ".git" names the real git folder; a worktree's config is in the main one.
    const text = await readFile(dotGit, 'utf8').catch(() => '');
    const pointer = /^gitdir:\s*(.+)\s*$/m.exec(text)?.[1];
    if (!pointer) return;
    dir = isAbsolute(pointer) ? pointer : resolve(dirname(dotGit), pointer);
    const common = (await readFile(join(dir, 'commondir'), 'utf8').catch(() => '')).trim();
    if (common) dir = isAbsolute(common) ? common : resolve(dir, common);
  }
  const config = await readFile(join(dir, 'config'), 'utf8').catch(() => '');
  return config ? githubRemote(config) : undefined;
}

/** From a git config file's text: origin's GitHub.com repository, or the first remote's that is on GitHub.com. */
export function githubRemote(config: string): string | undefined {
  let remote: string | undefined;
  let fallback: string | undefined;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    const section = /^\[\s*remote\s+"([^"]+)"\s*\]$/.exec(line);
    if (section) {
      remote = section[1];
      continue;
    }
    if (line.startsWith('[')) {
      remote = undefined;
      continue;
    }
    const url = remote && /^url\s*=\s*(.+)$/.exec(line)?.[1]?.trim();
    const slug = url ? githubSlug(url.replace(/^"(.*)"$/, '$1')) : undefined;
    if (!slug) continue;
    if (remote === 'origin') return slug;
    fallback ??= slug;
  }
  return fallback;
}

/** For the tests: the next call looks again. */
export function forgetRepos(): void {
  cached = undefined;
}
