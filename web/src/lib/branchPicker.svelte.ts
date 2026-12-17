import type { GitRef, GitRefs } from '../../../shared/protocol';
import { api } from './api';
import { app } from './state.svelte';
import { workspace } from './workspace.svelte';

// Switching a repository to another branch or tag, from the branch shown under
// a chat or in Edit mode (BranchPicker.svelte). The server refuses while files
// git tracks have uncommitted changes, or while a chat's agent works there.

class BranchPicker {
  /** A file or folder in the repository being switched; null while closed. */
  path = $state<string | null>(null);
  refs = $state.raw<GitRefs>();
  loading = $state(false);
  error = $state('');
  /** The ref being switched to, as `kind:name`, while git does it. */
  switching = $state('');
  #generation = 0;

  open(path: string) {
    this.path = path;
    this.refs = undefined;
    this.error = this.switching = '';
    void this.load();
  }

  close() {
    if (this.switching) return;
    this.#generation++;
    this.path = null;
    this.refs = undefined;
    this.loading = false;
  }

  async load() {
    const path = this.path;
    if (!path) return;
    const generation = ++this.#generation;
    this.loading = true;
    this.error = '';
    try {
      const refs = await api<GitRefs>('/api/workspace/git/refs?' + new URLSearchParams({ path }));
      if (generation === this.#generation) this.refs = refs;
    } catch (error) {
      if (generation === this.#generation) this.error = error instanceof Error ? error.message : 'Could not read the branches.';
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }

  async choose(ref: GitRef) {
    const path = this.path;
    if (!path || this.switching) return;
    this.switching = `${ref.kind}:${ref.name}`;
    this.error = '';
    try {
      const refs = await api<GitRefs>('/api/workspace/git/switch', { path, kind: ref.kind, name: ref.name });
      this.refs = refs;
      this.switching = '';
      this.close();
      await afterSwitch(refs.repo);
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'git could not switch.';
      this.switching = '';
      // What stood in the way may have changed (a file committed, a chat finished): show it as it is now.
      void this.reload();
    }
  }

  /** Reads the list again without hiding the error just shown. */
  private async reload() {
    const path = this.path;
    if (!path) return;
    const generation = ++this.#generation;
    try {
      const refs = await api<GitRefs>('/api/workspace/git/refs?' + new URLSearchParams({ path }));
      if (generation === this.#generation) this.refs = refs;
    } catch {
      // The error shown already says what went wrong.
    }
  }
}

/** The files and branch shown everywhere are read again: the tree, the open tabs, git's status, the chats' folders. */
async function afterSwitch(repo: string) {
  await workspace.loadGit(repo);
  await Promise.all([workspace.refresh(), workspace.check(), app.loadFolders()]);
}

export const branchPicker = new BranchPicker();
