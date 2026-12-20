<script lang="ts">
  import type { Item } from '../../../shared/protocol';
  import Entry from './Entry.svelte';

  // One entry of a reply in the Pure raw view: as plain text, as it was
  // written. The Markdown is not formatted, the thinking is in full, and a
  // tool call shows its whole input and output. Messages typed, notices and
  // the rest show as in the other views (Entry).

  let { item }: { item: Item } = $props();

  /** Lines of a tool's output shown before "Show all": a whole file read would make the chat slow to scroll. */
  const LINES = 400;
  let whole = $state(false);

  const input = $derived(item.kind === 'tool' ? (typeof item.input === 'string' ? item.input : JSON.stringify(item.input, null, 2) ?? '') : '');
  const output = $derived(item.kind === 'tool' ? (item.result?.text ?? '') : '');
  const outputLines = $derived(output.split('\n'));
  const shownOutput = $derived(whole || outputLines.length <= LINES ? output : outputLines.slice(0, LINES).join('\n'));
  const planText = $derived(item.kind === 'plan'
    ? item.markdown ?? item.steps.map((step) => `- [${step.status === 'completed' ? 'x' : step.status === 'in_progress' ? '~' : ' '}] ${step.label}`).join('\n')
    : '');
</script>

{#if item.kind === 'text'}
  <pre class="raw" class:sub={item.parent} data-item={item.id}>{item.text}</pre>
{:else if item.kind === 'thinking'}
  <div class="part" class:sub={item.parent}>
    <span class="tag">thinking</span>
    <pre class="raw quiet">{item.text}</pre>
  </div>
{:else if item.kind === 'tool'}
  <div class="part" class:sub={item.parent}>
    <span class="tag">tool <b>{item.name}</b>{#if item.parent} · from a subagent{/if}</span>
    <pre class="raw io" aria-label={`Input to ${item.name}`}>{input}</pre>
    {#if item.result}
      <span class="tag" class:error={item.result.isError}>{item.result.isError ? 'error' : 'result'}</span>
      <pre class="raw io" class:error={item.result.isError} aria-label={`Output of ${item.name}`}>{shownOutput}</pre>
      {#if shownOutput !== output}
        <button class="more" onclick={() => (whole = true)}>Show all {outputLines.length.toLocaleString()} lines</button>
      {/if}
    {:else}
      <span class="tag">no result yet</span>
    {/if}
  </div>
{:else if item.kind === 'plan'}
  <div class="part">
    <span class="tag">plan</span>
    <pre class="raw">{planText}</pre>
  </div>
{:else}
  <Entry {item} />
{/if}

<style>
  .raw {
    margin: 0 0 0.75em;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font: 13px/1.5 var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .part {
    margin: 0 0 0.75em;
  }

  .part .raw {
    margin: 0 0 4px;
  }

  .tag {
    display: block;
    margin: 0 0 2px;
    color: var(--muted);
    font: 11.5px var(--mono);
  }

  .tag b {
    color: var(--text);
    font-weight: 600;
  }

  .quiet {
    color: var(--muted);
  }

  .io {
    padding: 6px 8px;
    border-left: 2px solid var(--border-strong);
    background: var(--sunken);
    font-size: 12px;
  }

  .error {
    color: var(--danger);
  }

  .io.error {
    border-left-color: var(--danger);
  }

  .sub {
    margin-left: 14px;
  }

  .more {
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: none;
    color: var(--text);
    font-size: 12px;
  }

  .more:hover {
    background: var(--hover);
  }
</style>
