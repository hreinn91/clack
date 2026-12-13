<script lang="ts">
  import { folderPlace, providerName } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const session = getChat();

  // Where the chat works, written like a shell prompt (spaceship and its
  // kind): the folder, then "on" and the git branch when the folder is in a
  // repository. Clicking it changes the folder.

  const meta = $derived(session.meta);
  const chat = $derived(session.currentChat);
  const folder = $derived(meta?.folder ?? '');
  /** Deep paths keep their last two parts, as prompts usually do. */
  const shown = $derived.by(() => {
    const parts = folderPlace(folder, app.home).replace(/^data\/sessions\//, '').split('/');
    return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : folder;
  });
  const branch = $derived(meta?.gitBranch);
  /** Uncommitted changes, marked on the branch with a star as prompts do. */
  const dirty = $derived((meta?.gitChanges?.files ?? 0) > 0);
  const gone = $derived(meta?.folderMissing ?? false);

  const title = $derived(
    session.running
      ? `Works in ${folderPlace(folder, app.home)}. The folder can be changed once ${providerName(session.provider)} has finished.`
      : `Works in ${folderPlace(folder, app.home)}${branch ? `, on git branch ${branch}${dirty ? ', with uncommitted changes' : ''}` : ''}${gone ? ' (deleted)' : ''}. Click to change the folder.`,
  );
</script>

{#if meta && chat && folder}
  <button
    class="prompt"
    class:gone
    aria-label={title}
    {title}
    disabled={session.running}
    onclick={() => (app.dialog = { kind: 'move', session: chat })}
  >
    <span class="dir">{shown}</span>
    {#if branch}
      <span class="on">on</span>
      <span class="branch">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <circle cx="4.5" cy="3.5" r="1.75" />
          <circle cx="4.5" cy="12.5" r="1.75" />
          <circle cx="11.5" cy="5.5" r="1.75" />
          <path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2.5 2.75-5.6 4.1" />
        </svg>
        {branch}{#if dirty}<span class="star" aria-hidden="true">*</span>{/if}
      </span>
    {/if}
  </button>
{/if}

<style>
  .prompt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--muted);
    font: 12.5px var(--mono);
    white-space: nowrap;
  }

  .prompt:hover:not(:disabled) {
    background: var(--hover);
  }

  .prompt:disabled {
    cursor: default;
  }

  .dir {
    min-width: 0;
    max-width: 30ch;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--link);
    font-weight: 700;
  }

  .gone .dir {
    color: var(--muted);
    text-decoration: line-through;
  }

  .branch {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
    max-width: 24ch;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--series-7);
    font-weight: 700;
  }

  .branch svg {
    flex: none;
  }

  .star {
    margin-left: 1px;
    color: var(--danger);
  }

  .prompt:hover:not(:disabled) .dir {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
