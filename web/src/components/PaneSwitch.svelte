<script lang="ts">
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { app } from '../lib/state.svelte';

  // At the top of the Files view: the changes review, a click away (in a git repository). The review itself has no need of it.
  let { current }: { current: 'files' | 'changes' } = $props();

  /** The chat whose files the Files view shows, on whichever side it is. */
  const chat = $derived(app.chatFor(chatFiles.chat) ?? app.left);
  const changes = $derived(chat.meta?.gitChanges);

  function review() {
    if (current === 'changes') return;
    chatFiles.close();
    chat.openChanges();
  }
</script>

{#if changes}
  <button aria-current={current === 'changes' ? 'page' : undefined} onclick={review}>
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.5" /><path d="M1.5 8h4M10.5 8h4" /></svg>
    Changes
    {#if changes.files}<span class="n">{changes.files}</span>{/if}
  </button>
{/if}

<style>
  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 2px 10px;
    flex: none;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: none;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
  }

  button:hover {
    color: var(--text);
  }

  button[aria-current='page'] {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
  }

  .n {
    padding: 0 5px;
    border-radius: 5px;
    background: var(--sunken);
    color: var(--muted);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }

  @media (max-width: 600px) {
    button svg {
      display: none;
    }
  }
</style>
