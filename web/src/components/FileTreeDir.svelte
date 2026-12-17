<script lang="ts">
  import type { GitChange, WorkspaceEntry } from '../../../shared/protocol';
  import { copyText } from '../lib/clipboard';
  import { gitBrowser } from '../lib/gitBrowser.svelte';
  import { app } from '../lib/state.svelte';
  import { workspace } from '../lib/workspace.svelte';
  import ActionMenu from './ActionMenu.svelte';
  import FileTreeDir from './FileTreeDir.svelte';
  import FileTreeName from './FileTreeName.svelte';

  // What is in one folder of the editor's tree. Unfolded folders nest another
  // of these. Hidden files are listed too; what git ignores is dimmed.

  let { path, depth }: { path: string; depth: number } = $props();

  const listing = $derived(workspace.listings[path]);
  const failed = $derived(workspace.listingErrors[path]);
  const indent = (level: number) => `${8 + level * 14}px`;
  const naming = $derived(workspace.naming);
  const creatingHere = $derived(naming && naming.kind !== 'rename' && naming.parent === path ? naming : null);

  const LETTERS: Record<GitChange['status'], string> = {
    modified: 'M',
    added: 'A',
    deleted: 'D',
    renamed: 'R',
    copied: 'C',
    'type changed': 'T',
    untracked: 'U',
    conflict: '!',
  };
  const TONES: Record<GitChange['status'], string> = {
    modified: 'changed',
    renamed: 'changed',
    copied: 'changed',
    'type changed': 'changed',
    added: 'new',
    untracked: 'new',
    deleted: 'gone',
    conflict: 'gone',
  };

  /** A chat in a folder: by its name from data/sessions, or its whole path in an added folder. */
  function startChat(folder: string) {
    const root = workspace.rootOf(folder);
    if (root) void app.newSession(root.sessions ? folder.slice(root.path.length + 1) : folder);
  }

  function actions(entry: WorkspaceEntry, at: string) {
    const fromRoot = () => at.slice((workspace.rootOf(at)?.path.length ?? -1) + 1);
    const common = [
      { label: 'Rename…', run: () => (workspace.naming = { kind: 'rename', path: at }) },
      { label: 'Copy path', run: () => void copyText(at) },
      { label: 'Copy path from its folder', run: () => void copyText(fromRoot()) },
      { label: 'Delete…', run: () => (workspace.deleting = at), danger: true },
    ];
    if (entry.kind === 'dir') {
      return [
        { label: 'New file…', run: () => { workspace.toggle(at, true); workspace.naming = { kind: 'file', parent: at }; } },
        { label: 'New folder…', run: () => { workspace.toggle(at, true); workspace.naming = { kind: 'dir', parent: at }; } },
        { label: 'Start a chat here', run: () => startChat(at) },
        { label: 'Focus on this folder', run: () => app.setFocus(workspace.folderOfPath(at)) },
        ...(entry.repo ? gitBrowser.actions(at) : []),
        ...common,
      ];
    }
    const history = workspace.repoOf(at) ? [{ label: 'View file history', run: () => gitBrowser.fileHistory(at) }] : [];
    return [...history, { label: 'Keep open in a tab', run: () => workspace.open(at, { pin: true }) }, ...common];
  }

  /** Right-click opens the row's ⋯ menu. */
  function menu(event: MouseEvent) {
    const trigger = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.acts .trigger');
    if (!trigger) return;
    event.preventDefault();
    trigger.click();
  }
</script>

<ul>
  {#if creatingHere}
    <li><FileTreeName kind={creatingHere.kind} parent={path} indent={indent(depth)} /></li>
  {/if}
  {#each listing?.entries ?? [] as entry (entry.name)}
    {@const at = `${path}/${entry.name}`}
    {@const change = entry.kind === 'file' ? workspace.changeOf(at) : undefined}
    {@const changed = entry.kind === 'dir' && workspace.holdsChanges(at)}
    {@const dim = entry.ignored || entry.name === '.git'}
    <li>
      {#if naming?.kind === 'rename' && naming.path === at}
        <FileTreeName kind="rename" parent={path} name={entry.name} folder={entry.kind === 'dir'} indent={indent(depth)} />
      {:else}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="row" class:active={workspace.active === at && app.editMode} class:dim oncontextmenu={menu}>
          {#if entry.kind === 'dir'}
            {@const open = workspace.unfolded[at] === true}
            <button class="main" style:padding-left={indent(depth)} aria-expanded={open} title={at} onclick={() => workspace.toggle(at)}>
              <svg class="chevron" class:open width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" /></svg>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
                <path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />
              </svg>
              <span class="label">{entry.name}</span>
              {#if entry.link}<span class="tag" title="A link to a folder elsewhere">link</span>{/if}
              {#if changed}<span class="dot" title="Something in here is changed or new"></span>{/if}
            </button>
          {:else}
            <button
              class="main"
              style:padding-left={indent(depth)}
              title={`${at}${change ? `\n${change.status}` : ''}`}
              onclick={() => workspace.open(at)}
              ondblclick={() => workspace.open(at, { pin: true })}
            >
              <span class="chevron"></span>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
                <path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" />
              </svg>
              <span class={`label ${change ? TONES[change.status] : ''}`}>{entry.name}</span>
              {#if entry.link}<span class="tag" title="A link to a file elsewhere">link</span>{/if}
              {#if change}<span class={`letter ${TONES[change.status]}`} aria-label={change.status}>{LETTERS[change.status]}</span>{/if}
            </button>
          {/if}
          <span class="acts">
            <ActionMenu label={`More for ${entry.name}`} actions={actions(entry, at)} chrome />
          </span>
        </div>
        {#if entry.kind === 'dir' && workspace.unfolded[at]}
          <FileTreeDir path={at} depth={depth + 1} />
        {/if}
      {/if}
    </li>
  {/each}
  {#if failed}
    <li class="note" style:padding-left={indent(depth)}>{failed}</li>
  {:else if !listing}
    <li class="note" style:padding-left={indent(depth)}>Loading…</li>
  {:else if !listing.entries.length && !creatingHere}
    <li class="note" style:padding-left={indent(depth)}>Empty</li>
  {:else if listing.truncated}
    <li class="note" style:padding-left={indent(depth)}>Only the first 2,000 are listed.</li>
  {/if}
</ul>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: 6px;
  }

  .row:hover,
  .row:focus-within {
    background: var(--chrome-hover);
  }

  /* The open one: a soft tint of the theme's highlight, with a bar of it at the left edge. */
  .row.active {
    position: relative;
    background: var(--chrome-selected);
    color: var(--chrome-strong);
  }

  .row.active::after {
    content: '';
    position: absolute;
    top: 6px;
    bottom: 6px;
    left: 0;
    width: 3px;
    border-radius: 3px;
    background: var(--chrome-selected-bar);
    pointer-events: none;
  }

  /* What git ignores, and git's own folder: there, but seldom what is looked for. */
  .row.dim .main {
    opacity: 0.55;
  }

  .main {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 8px 0 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    font-size: 14px;
    text-align: left;
  }

  .main svg {
    flex: none;
  }

  .chevron {
    width: 10px;
    flex: none;
    opacity: 0.7;
    transition: transform 0.1s;
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* git's word on a file: changed (M) or new (U, A), in the sidebar's own colours for these, readable on it. */
  .changed {
    color: var(--attention);
  }

  .new {
    color: var(--presence);
  }

  .gone {
    color: var(--danger);
  }

  .letter {
    flex: none;
    width: 14px;
    font: 700 11.5px var(--mono);
    text-align: center;
  }

  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    margin-right: 4px;
    border-radius: 50%;
    background: var(--attention);
  }

  .tag {
    flex: none;
    padding: 0 5px;
    border: 1px solid currentColor;
    border-radius: 4px;
    font-size: 10.5px;
    opacity: 0.6;
  }

  .acts {
    display: none;
    flex: none;
    padding-right: 2px;
  }

  .row:hover .acts,
  .row:focus-within .acts {
    display: flex;
  }

  .note {
    height: 26px;
    display: flex;
    align-items: center;
    margin-left: 22px;
    font-size: 13px;
    opacity: 0.7;
  }

  @media (max-width: 820px), (pointer: coarse) {
    .main {
      height: 36px;
    }

    /* Nothing hovers on a touch screen, so the ⋯ is always there. */
    .acts {
      display: flex;
    }
  }
</style>
