<script lang="ts">
  import type { Item } from '../../../shared/protocol';
  import { relativeTo } from '../lib/format';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { searchableOutput } from '../lib/chatFind';
  import ToolInput from './ToolInput.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  let { item }: { item: Extract<Item, { kind: 'tool' }> } = $props();
  let open = $state(false);
  const output = $derived(item.result?.text || '(no output)');

  const status = $derived(
    item.result ? (item.result.isError ? 'error' : 'done') : chat.running ? 'running' : 'stopped',
  );

  /** The file a call read or changed, from the chat's folder, when it is in there: it can be opened in the Files view. */
  const openable = $derived.by(() => {
    const cwd = chat.meta?.cwd;
    if (!cwd || chat.meta?.folderMissing || item.result?.isError) return undefined;
    const f = (item.input && typeof item.input === 'object' ? item.input : {}) as Record<string, unknown>;
    let path = '';
    if (['Read', 'Write', 'Edit', 'MultiEdit'].includes(item.name)) path = typeof f.file_path === 'string' ? f.file_path : '';
    else if (item.name === 'NotebookEdit') path = typeof f.notebook_path === 'string' ? f.notebook_path : '';
    else if (item.name === 'Patch' && Array.isArray(f.changes) && f.changes.length === 1) {
      const change = f.changes[0] as { path?: unknown; kind?: unknown };
      if (change.kind !== 'delete' && typeof change.path === 'string') path = change.path;
    }
    if (!path) return undefined;
    const inside = path.startsWith('/') ? relativeTo(path, cwd) : path;
    if (inside.startsWith('/') || inside.startsWith('../') || inside === '.') return undefined;
    // Where to land: the first line a Read started at, or the text an edit put in.
    const offset = typeof f.offset === 'number' && f.offset > 0 ? Math.floor(f.offset) : 0;
    const edits = Array.isArray(f.edits) ? (f.edits as { new_string?: unknown }[]) : [];
    const put = typeof f.new_string === 'string' ? f.new_string : typeof edits[0]?.new_string === 'string' ? edits[0].new_string : '';
    return { path: inside, at: offset ? { lines: { from: offset, to: offset } } : put.trim() ? { find: put } : undefined };
  });

  /** The one argument that says what this call is about. */
  const summary = $derived.by(() => {
    const f = (item.input && typeof item.input === 'object' ? item.input : {}) as Record<string, unknown>;
    const str = (value: unknown) => (typeof value === 'string' ? value : '');
    const cwd = chat.meta?.cwd;
    switch (item.name) {
      case 'Bash':
        return str(f.command);
      case 'Read':
      case 'Write':
      case 'Edit':
        return relativeTo(str(f.file_path), cwd);
      case 'NotebookEdit':
        return relativeTo(str(f.notebook_path), cwd);
      case 'Glob':
      case 'Grep':
        return str(f.pattern) + (f.path ? ` in ${relativeTo(str(f.path), cwd)}` : '');
      case 'WebFetch':
        return str(f.url);
      case 'WebSearch':
        return str(f.query);
      case 'Agent':
      case 'Task':
        return str(f.description);
      case 'Patch': {
        const changes = Array.isArray(f.changes) ? (f.changes as { path?: string }[]) : [];
        return changes.length === 1 ? relativeTo(str(changes[0]!.path), cwd) : `${changes.length} files`;
      }
      case 'TodoWrite':
        return Array.isArray(f.todos) ? `${f.todos.length} items` : '';
      default:
        return str(Object.values(f).find((value) => typeof value === 'string'));
    }
  });
</script>

<details class="tool" class:sub={item.parent} class:error={status === 'error'} bind:open>
  <summary>
    {#if status === 'running'}
      <span class="spinner"></span>
    {:else}
      <span class="mark" aria-hidden="true">{status === 'done' ? '✓' : status === 'error' ? '✕' : '–'}</span>
    {/if}
    <span class="name">{item.name}</span>
    <span class="summary">{summary}</span>
    {#if status === 'error'}<span class="flag">failed</span>{/if}
  </summary>
  <div class="body">
    {#if openable}
      <button class="open" onclick={() => chatFiles.show(openable.path, openable.at, chat.id ?? undefined)}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" /></svg>
        Open in Files
      </button>
    {/if}
    <ToolInput name={item.name} input={item.input} />
    {#if item.result}
      <p class="label" use:searchableOutput={{ text: () => output, show: () => (open = true) }}>{item.result.isError ? 'Error' : 'Result'}</p>
      {#if open}<pre class="code">{output}</pre>{/if}
    {/if}
  </div>
</details>

<style>
  .open {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    padding: 3px 9px 3px 7px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
  }

  .open:hover {
    border-color: var(--border-strong);
    background: var(--hover);
  }

  .open svg {
    color: var(--muted);
  }

  .tool {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    font-size: 13.5px;
  }

  .tool.sub {
    margin-left: 18px;
  }

  summary {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 5px 10px;
    cursor: pointer;
    list-style: none;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  .mark {
    width: 12px;
    text-align: center;
    color: var(--accent);
    font-size: 12px;
    flex: none;
  }

  .error .mark,
  .flag {
    color: var(--danger);
  }

  .name {
    font-weight: 600;
    flex: none;
  }

  .summary {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--muted);
    font-family: var(--mono);
    font-size: 12.5px;
  }

  .flag {
    font-size: 12px;
    flex: none;
  }

  .body {
    display: grid;
    gap: 8px;
    padding: 2px 10px 10px;
  }

  .label {
    margin: 2px 0 -4px;
    color: var(--muted);
    font-size: 12px;
  }
</style>
