<script lang="ts" module>
  import type { EditorState } from '@codemirror/state';

  /** Each open file's editor state (its undo history, cursor and folds), by its tab, kept while the tab is open. */
  const states = new Map<string, EditorState>();
  /** Where each file was scrolled to. */
  const scrolls = new Map<string, number>();

  /** A closed tab's state goes. */
  export function forget(id: string) {
    states.delete(id);
    scrolls.delete(id);
  }
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type * as Editor from '../lib/codeEditor';
  import { api } from '../lib/api';
  import { baseName, isMarkdown, parentOf, workspace, type Tab } from '../lib/workspace.svelte';

  // The editor for a text file (see lib/codeEditor), fetched the first time
  // a file is opened. One view; each tab's own state is swapped in.

  let {
    tab,
    formatted,
    compare,
    git = false,
    oncursor,
  }: {
    tab: Tab;
    /** For Markdown: formatted as it is typed, or the source. */
    formatted: boolean;
    /** What is on disk, to compare the text with; null when not comparing. */
    compare: string | null;
    git?: boolean;
    oncursor: (line: number, column: number) => void;
  } = $props();

  let host = $state<HTMLElement>();
  let lib = $state.raw<typeof Editor>();
  let view = $state.raw<Editor.EditorView>();
  /** The tab whose state is in the view, and the text version it last took from outside. */
  let shown: { id: string; version: number } | null = null;

  onMount(() => {
    let gone = false;
    void import('../lib/codeEditor').then((loaded) => {
      if (gone || !host) return;
      lib = loaded;
      view = new loaded.EditorView({ parent: host });
    });
    return () => {
      gone = true;
      if (view && shown) {
        states.set(shown.id, view.state);
        scrolls.set(shown.id, view.scrollDOM.scrollTop);
      }
      view?.destroy();
    };
  });

  function make(current: Tab): EditorState {
    const editor = lib!;
    const file = current.file!;
    const state = editor.fileState({
      path: current.path,
      text: current.text,
      eol: file.eol ?? 'lf',
      readOnly: !!file.readOnly,
      formatted,
      // The tab is looked up by its id each time, so a rename does not lose edits.
      onchange: (text) => {
        const live = workspace.tabs.find((other) => other.id === current.id);
        if (live) workspace.edit(live.path, text);
      },
      onsave: () => {
        const live = workspace.tabs.find((other) => other.id === current.id);
        if (live) void workspace.saveNow(live.path);
      },
      oncursor: (line, column) => oncursor(line, column),
    });
    // The language arrives later, for this file's state wherever it is by then.
    void editor.languageFor(current.path).then((language) => {
      if (!language) return;
      const effect = editor.slots.language.reconfigure(language);
      if (view && shown?.id === current.id) view.dispatch({ effects: effect });
      else {
        const kept = states.get(current.id);
        if (kept) states.set(current.id, kept.update({ effects: effect }).state);
      }
    });
    return state;
  }

  // Another tab picked: its state goes in, the one before is kept for later.
  $effect(() => {
    const current = tab;
    const editor = lib;
    const live = view;
    if (!editor || !live || !current.file) return;
    if (shown?.id !== current.id) {
      if (shown) {
        states.set(shown.id, live.state);
        scrolls.set(shown.id, live.scrollDOM.scrollTop);
      }
      const kept = states.get(current.id);
      live.setState(kept ?? make(current));
      shown = { id: current.id, version: current.version };
      live.scrollDOM.scrollTop = scrolls.get(current.id) ?? 0;
      if (kept && kept.sliceDoc() !== current.text) editor.replaceText(live, current.text);
      const head = live.state.selection.main.head;
      const line = live.state.doc.lineAt(head);
      oncursor(line.number, head - line.from + 1);
    }
  });

  // The text was replaced from outside (read again from disk, or the disk's version taken in a conflict).
  $effect(() => {
    const version = tab.version;
    const text = tab.text;
    const live = view;
    if (!lib || !live || !shown || shown.id !== tab.id || version === shown.version) return;
    shown.version = version;
    if (live.state.sliceDoc() !== text) lib.replaceText(live, text);
  });

  // A line to show (from a search result, or a link).
  $effect(() => {
    let line = tab.line;
    const live = view;
    if (!lib || !live || shown?.id !== tab.id) return;
    let end = tab.end;
    if (tab.find && !line) {
      const find = tab.find.replace(/\r\n/g, '\n').trimEnd();
      const offset = find ? tab.text.indexOf(find) : -1;
      if (offset >= 0) {
        line = tab.text.slice(0, offset).split('\n').length;
        end = line + find.split('\n').length - 1;
      }
    }
    tab.find = undefined;
    if (!line) return;
    lib.goToLine(live, line, end);
    tab.line = tab.end = undefined;
    live.focus();
  });

  $effect(() => {
    const on = formatted;
    const live = view;
    if (lib && live && shown?.id === tab.id) live.dispatch({ effects: lib.slots.format.reconfigure(lib.formatFor(tab.path, on)) });
  });

  // Use the same HEAD comparison as staged review, including the old path
  // of a rename. A clean file already has the committed text in memory.
  const markerSource = $derived.by(() => {
    if (git || compare !== null || tab.gone || tab.file?.readOnly || (formatted && isMarkdown(tab.path))) return null;
    const repo = workspace.repoOf(tab.path);
    if (!repo) return null;
    const path = tab.path.slice(repo.repo.length + 1);
    const entry = workspace.listings[parentOf(tab.path)]?.entries.find(row => row.name === baseName(tab.path));
    if (entry?.ignored || entry?.link || path.split('/').includes('.git')) return null;
    const change = workspace.changeOf(tab.path);
    if (change?.binary || change?.area === 'conflict') return null;
    if (!change && !repo.truncated) return 'disk';
    const query = new URLSearchParams({ repo: repo.repo, path, area: 'staged', ...(change?.from ? { from: change.from } : {}) });
    return `/api/workspace/git/base?${query}`;
  });
  const head = $derived(workspace.repoOf(tab.path)?.head);

  $effect(() => {
    const original = compare;
    const live = view;
    const editor = lib;
    const id = tab.id;
    if (!editor || !live || shown?.id !== id) return;
    const slot = editor.slots.compare;
    // Uninstall the previous baseline, including one cached in this tab’s EditorState.
    // CodeMirror keeps existing state fields when reconfiguring an installed extension.
    live.dispatch({ effects: slot.reconfigure([]) });
    if (original !== null) {
      live.dispatch({ effects: slot.reconfigure(git ? editor.compareGit(original) : editor.compareWith(original)) });
      return;
    }
    const source = markerSource;
    if (!source) return;
    void head;
    if (source === 'disk') {
      // Capture once. Autosaving a keystroke must not move this baseline.
      const text = untrack(() => tab.file?.text);
      if (text !== undefined) live.dispatch({ effects: slot.reconfigure(editor.gitGutter(text)) });
      return;
    }
    let active = true;
    void api<{ original: string | null }>(source).then(({ original }) => {
      if (active && shown?.id === id && original !== null) {
        live.dispatch({ effects: slot.reconfigure(editor.gitGutter(original)) });
      }
    }).catch(() => { /* An unavailable Git baseline must never block editing. */ });
    return () => { active = false; };
  });

  $effect(() => {
    const readOnly = !!tab.file?.readOnly;
    const live = view;
    if (lib && live && shown?.id === tab.id) live.dispatch({ effects: lib.slots.editable.reconfigure(lib.editableIf(!readOnly)) });
  });

  /** Puts the keyboard in the editor. */
  export function focus() {
    view?.focus();
  }
</script>

<div class="code-field" bind:this={host}>
  {#if !view}<p class="loading"><span class="spinner"></span> Opening the editor…</p>{/if}
</div>

<style>
  .code-field {
    position: relative;
    height: 100%;
    min-height: 0;
  }

  .code-field :global(.cm-editor) {
    height: 100%;
  }

  .loading {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 18px 24px;
    color: var(--muted);
  }
</style>
