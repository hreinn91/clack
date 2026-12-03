<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { workspace } from '../lib/workspace.svelte';

  // A row of the editor's tree being typed into: the name of a new file or
  // folder, or a new name for one. Enter makes it, Esc leaves it.

  let {
    kind,
    parent,
    name = '',
    folder = false,
    indent,
  }: {
    kind: 'file' | 'dir' | 'rename';
    /** The folder it is (or goes) in. */
    parent: string;
    /** For a rename: the name it has now. */
    name?: string;
    folder?: boolean;
    indent: string;
  } = $props();

  // The name it starts with; typing changes it from there.
  let value = $state(untrack(() => name));
  let field = $state<HTMLInputElement>();
  let busy = $state(false);
  const isFolder = $derived(kind === 'dir' || (kind === 'rename' && folder));

  $effect(() => {
    const input = field;
    if (!input) return;
    void tick().then(() => {
      input.focus();
      // Renaming a file picks its name without the extension, ready to type over.
      const dot = kind === 'rename' && !folder ? value.lastIndexOf('.') : -1;
      input.setSelectionRange(0, dot > 0 ? dot : value.length);
    });
  });

  function problem(text: string): string {
    if (!text) return '';
    if (text === '.' || text === '..' || /[/\\]/.test(text)) return 'A name cannot be . or .., nor have / in it.';
    return '';
  }

  const issue = $derived(problem(value.trim()));

  async function done() {
    const text = value.trim();
    if (busy) return;
    if (!text || issue || (kind === 'rename' && text === name)) {
      workspace.naming = null;
      return;
    }
    busy = true;
    const ok = kind === 'rename' ? await workspace.rename(`${parent}/${name}`, text) : await workspace.create(parent, text, kind);
    busy = false;
    if (ok) workspace.naming = null;
    else field?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      void done();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      workspace.naming = null;
    }
  }
</script>

<div class="naming" style:padding-left={indent}>
  <span class="chevron"></span>
  {#if isFolder}
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
      <path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />
    </svg>
  {:else}
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" />
    </svg>
  {/if}
  <input
    bind:this={field}
    bind:value
    aria-label={kind === 'rename' ? `New name for ${name}` : kind === 'dir' ? 'Name of the new folder' : 'Name of the new file'}
    aria-invalid={!!issue}
    placeholder={kind === 'dir' ? 'Folder name' : kind === 'file' ? 'File name' : ''}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    disabled={busy}
    {onkeydown}
    onblur={() => void done()}
  />
</div>
{#if issue}<p class="issue" style:padding-left={indent}>{issue}</p>{/if}

<style>
  .naming {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding-right: 6px;
  }

  .naming svg {
    flex: none;
  }

  .chevron {
    width: 10px;
    flex: none;
  }

  input {
    flex: 1;
    min-width: 0;
    height: 24px;
    padding: 0 6px;
    border: 1px solid var(--chrome-strong, var(--border-strong));
    border-radius: 4px;
    background: var(--bg);
    color: var(--text);
    font: 14px var(--font);
  }

  input[aria-invalid='true'] {
    border-color: var(--danger);
  }

  .issue {
    margin: 0 0 4px 22px;
    color: var(--danger);
    font-size: 12px;
  }
</style>
