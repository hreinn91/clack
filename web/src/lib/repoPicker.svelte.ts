import { gitBrowser } from './gitBrowser.svelte';

// Choosing a repository in Edit mode, for its pull requests or its history
// (RepoPicker.svelte): searchable, with the ones chosen lately first. Shown
// from the app, so it sits over everything wherever it was asked for.

const RECENT_KEY = 'clack.recentRepos';
const RECENT_MAX = 8;

function saved(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export type RepoPurpose = 'pulls' | 'history';

class RepoPicker {
  /** What it is open for; null while closed. */
  asked = $state<{ purpose: RepoPurpose; current?: string; pick: (path: string) => void } | null>(null);
  /** Chosen lately, the latest first. Remembered by this browser. */
  recent = $state<string[]>(saved());

  open(purpose: RepoPurpose, current: string | undefined, pick: (path: string) => void) {
    this.asked = { purpose, current, pick };
    void gitBrowser.findRepositories();
  }

  close() {
    this.asked = null;
  }

  choose(path: string) {
    const asked = this.asked;
    this.asked = null;
    this.remember(path);
    asked?.pick(path);
  }

  remember(path: string) {
    this.recent = [path, ...this.recent.filter((other) => other !== path)].slice(0, RECENT_MAX);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(this.recent));
    } catch {
      // Not remembered this time.
    }
  }
}

export const repoPicker = new RepoPicker();
