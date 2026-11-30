<script lang="ts">
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { app } from '../lib/state.svelte';

  // At the top of the Files view and the changes review: go from one to the
  // other without going back to the chat. Changes is only there in a git repository.
  let { current }: { current: 'files' | 'changes' } = $props();

  const changes = $derived(app.meta?.gitChanges);

  function files() {
    if (current !== 'files') chatFiles.show();
  }

  function review() {
    if (current === 'changes') return;
    chatFiles.close();
    app.openChanges();
  }
</script>

{#if changes}
  <nav class="switch" aria-label="Files or changes">
    <button aria-current={current === 'files' ? 'page' : undefined} onclick={files}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" /></svg>
      Files
    </button>
    <button aria-current={current === 'changes' ? 'page' : undefined} onclick={review}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.5" /><path d="M1.5 8h4M10.5 8h4" /></svg>
      Changes
      {#if changes.files}<span class="n">{changes.files}</span>{/if}
    </button>
  </nav>
{/if}

<style>
  .switch {
    display: flex;
    flex: none;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--sunken);
  }

  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 2px 10px;
    border: 0;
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
