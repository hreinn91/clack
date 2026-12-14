<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { LogEntry, LogKind } from '../../../shared/protocol';
  import { providerName } from '../lib/format';
  import { app, type LogFilter } from '../lib/state.svelte';
  import ProviderMark from './ProviderMark.svelte';

  // Tool calls and their results are one thing to a reader, so they share a filter.
  const GROUPS: { key: string; label: string; kinds: LogKind[] }[] = [
    { key: 'prompt', label: 'Prompts', kinds: ['prompt'] },
    { key: 'response', label: 'Responses', kinds: ['response'] },
    { key: 'tool', label: 'Tools', kinds: ['tool', 'tool_result'] },
    { key: 'permission', label: 'Permissions', kinds: ['permission'] },
    { key: 'notice', label: 'Notices', kinds: ['notice'] },
    { key: 'access', label: 'Sign-ins', kinds: ['access'] },
  ];

  const KIND_LABELS: Record<LogKind, string> = {
    prompt: 'prompt',
    response: 'response',
    tool: 'tool',
    tool_result: 'result',
    permission: 'permission',
    notice: 'notice',
    access: 'sign-in',
  };

  const LONG = 600;

  /** How far back the log is read; 0 is all of it. */
  const RANGES: { days: number; label: string; title: string }[] = [
    { days: 1, label: '1d', title: 'The last day' },
    { days: 5, label: '5d', title: 'The last 5 days' },
    { days: 30, label: '30d', title: 'The last 30 days' },
    { days: 90, label: '90d', title: 'The last 90 days' },
    { days: 0, label: 'All', title: 'The whole log' },
  ];

  let shown = $state<Record<string, boolean>>(Object.fromEntries(GROUPS.map((g) => [g.key, true])));
  let search = $state('');
  let days = $state(5);
  const range = $derived(RANGES.find((r) => r.days === days)!);
  /** The next range further back, when there is one. */
  const wider = $derived(RANGES[RANGES.indexOf(range) + 1]);
  let expanded = $state<Record<string, boolean>>({});

  let scroller = $state<HTMLElement>();
  let list = $state<HTMLElement>();
  let follow = true;

  // The log is read from the server's files a page at a time, filtered there, so a page holds a
  // thousand of what is shown (hide Tools, and the prompts and responses go back weeks). Older
  // pages come in when the top is reached; new entries arrive as they are written.

  const kinds = $derived(GROUPS.filter((g) => shown[g.key]).flatMap((g) => g.kinds));
  /** Every kind shown: none named, so the server has nothing to leave out. */
  const allKinds = $derived(GROUPS.every((g) => shown[g.key]));
  /** The search, once typing has paused. */
  let searched = $state('');
  $effect(() => {
    const typed = search;
    const timer = setTimeout(() => (searched = typed), 250);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const filter: LogFilter = { ...(allKinds ? {} : { kinds }), ...(searched.trim() ? { search: searched } : {}), ...(days ? { days } : {}) };
    untrack(() => {
      // Further back only: what is shown stays, and the older pages come in above it.
      if (app.widenLogs(filter)) {
        if (scroller && scroller.scrollTop < 300) void earlier();
        return;
      }
      follow = true;
      void app.loadLogs(filter);
    });
  });

  /** The page before the oldest shown, put in front without moving what is in view. */
  async function earlier() {
    const view = scroller;
    if (!view || !app.logsBefore || app.logsOlder || app.logsLoading) return;
    const from = view.scrollHeight - view.scrollTop;
    await app.loadEarlierLogs();
    await tick();
    if (!follow) view.scrollTop = view.scrollHeight - from;
  }

  const visible = $derived.by(() => {
    const kinds = new Set(GROUPS.filter((g) => shown[g.key]).flatMap((g) => g.kinds));
    const needle = search.trim().toLowerCase();
    return app.logs.filter(
      (entry) =>
        kinds.has(entry.kind) &&
        (!needle ||
          entry.text.toLowerCase().includes(needle) ||
          entry.folder.toLowerCase().includes(needle) ||
          !!entry.device?.toLowerCase().includes(needle) ||
          !!entry.ip?.includes(needle)),
    );
  });

  const today = new Date().toDateString();

  function time(entry: LogEntry): string {
    const date = new Date(entry.ts);
    const clock = date.toLocaleTimeString(undefined, { hour12: false });
    return date.toDateString() === today
      ? clock
      : `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${clock}`;
  }

  function onscroll() {
    if (!scroller) return;
    follow = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    // Near the top: the page before comes in, as in a chat.
    if (!follow && scroller.scrollTop < 300) void earlier();
  }

  $effect(() => {
    app.watchLogs(true);
    return () => app.watchLogs(false);
  });

  const oldest = $derived(visible[0]);

  // Stay on the newest line, like `tail -f`, unless the reader has scrolled up.
  $effect(() => {
    const view = scroller;
    const content = list;
    if (!view || !content) return;
    const observer = new ResizeObserver(() => {
      if (follow) view.scrollTop = view.scrollHeight;
    });
    observer.observe(view);
    observer.observe(content);
    return () => observer.disconnect();
  });
</script>

{#snippet widen()}
  <button class="link" onclick={() => (days = wider!.days)}>{wider!.days ? `Go back ${wider!.days} days` : 'Show the whole log'}</button>
{/snippet}

<div class="tools">
  <div class="filters" role="group" aria-label="Show">
    {#each GROUPS as group (group.key)}
      <button class="chip" class:on={shown[group.key]} aria-pressed={shown[group.key]} onclick={() => (shown[group.key] = !shown[group.key])}>
        {group.label}
      </button>
    {/each}
  </div>
  <div class="seg" role="group" aria-label="How far back">
    {#each RANGES as r (r.days)}
      <button class:on={days === r.days} aria-pressed={days === r.days} title={r.title} onclick={() => (days = r.days)}>{r.label}</button>
    {/each}
  </div>
  <input type="search" placeholder="Filter by text, folder or device" aria-label="Filter log" bind:value={search} />
</div>

<div class="scroll" bind:this={scroller} {onscroll}>
  <div class="list" bind:this={list}>
    {#if app.logsOlder && visible.length}
      <p class="earlier start">The start of {range.title.toLowerCase()}.{#if wider}{' '}{@render widen()}{/if}</p>
    {:else if app.logsBefore && !app.logsOlder}
      <div class="earlier">
        <button class="load" onclick={earlier} disabled={app.logsLoading}>
          {#if app.logsLoading}<span class="spinner"></span> Loading…{:else}Show earlier entries{/if}
        </button>
      </div>
    {:else if visible.length}
      <p class="earlier start">The start of the log{allKinds && !searched.trim() ? '' : ' for these filters'}.</p>
    {/if}
    {#each visible as entry (entry.id)}
      {@const long = entry.text.length > LONG}
      <div class="entry" class:error={entry.error}>
        <div class="meta">
          <time datetime={new Date(entry.ts).toISOString()}>{time(entry)}</time>
          <span class={`kind ${entry.kind}`}>{KIND_LABELS[entry.kind]}</span>
          {#if entry.kind === 'access'}
            <!-- Sign-in activity belongs to no chat: it says which device did it, and from where. -->
            {#if entry.device}<a href="#/devices" title={`Device ${entry.deviceId ?? ''}`}>{entry.device}</a>{/if}
            {#if entry.ip}<span class="ip" title="Network address the request came from">{entry.ip}</span>{/if}
          {:else}
            <a href={`#/s/${entry.sessionId}`} title="Open this chat">{entry.folder}</a>
          {/if}
          {#if entry.provider}
            <span class="agent {entry.provider}" title={`Ran on ${providerName(entry.provider)}`}><ProviderMark provider={entry.provider} size={11} />{providerName(entry.provider)}</span>
          {/if}
          {#if entry.model}<span class="model">{entry.model}</span>{/if}
        </div>
        <pre>{long && !expanded[entry.id] ? `${entry.text.slice(0, LONG)}…` : entry.text}</pre>
        {#if long}
          <button class="more" onclick={() => (expanded[entry.id] = !expanded[entry.id])}>
            {expanded[entry.id] ? 'Show less' : `Show all ${entry.text.length.toLocaleString()} characters`}
          </button>
        {/if}
      </div>
    {:else}
      <p class="empty">
        {#if app.logsLoading}
          Loading…
        {:else if app.logsOlder}
          Nothing {!allKinds || search.trim() ? 'matches the filters' : 'logged'} in {range.title.toLowerCase()}.{#if wider}{' '}{@render widen()}{/if}
        {:else if !allKinds || search.trim()}
          Nothing matches the filters.
        {:else}
          Nothing logged yet. Send a message in a chat and it shows up here.
        {/if}
      </p>
    {/each}
  </div>
</div>

<footer>
  <span>
    {visible.length.toLocaleString()} {visible.length === 1 ? 'entry' : 'entries'}{#if oldest}, back to {time(oldest)}{/if}{#if app.logsBefore && !app.logsOlder}{' · scroll up for earlier ones'}{/if}
  </span>
  {#if app.logDir}<span class="dir">Full log files on the server: <code>{app.logDir}</code></span>{/if}
</footer>

<style>
  .agent {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--provider-claude);
    font-size: 12px;
    font-weight: 700;
  }

  .agent.codex {
    color: var(--provider-codex);
  }

  .agent.antigravity {
    color: var(--provider-antigravity);
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .chip {
    padding: 4px 11px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--muted);
    font-size: 13px;
  }

  .chip.on {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--text);
  }

  .seg {
    display: inline-flex;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--sunken);
  }

  .seg button {
    height: 26px;
    padding: 0 9px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--muted);
    font-size: 13px;
    font-weight: 700;
    white-space: nowrap;
  }

  .seg button:hover {
    color: var(--text);
  }

  .seg button.on {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 14%);
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  input {
    flex: 1;
    min-width: 160px;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    font-size: 14px;
  }

  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .entry {
    padding: 8px 16px;
    border-bottom: 1px solid var(--border);
  }

  .entry.error {
    background: var(--danger-soft);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    color: var(--muted);
    font: 12.5px var(--mono);
  }

  .meta a {
    color: var(--link);
    text-decoration: none;
  }

  .meta a:hover {
    text-decoration: underline;
  }

  .kind {
    padding: 0 7px;
    border-radius: 999px;
    background: var(--sunken);
    color: var(--text);
  }

  .kind.prompt,
  .kind.response {
    background: var(--accent-soft);
  }

  .kind.response {
    font-weight: 600;
  }

  .kind.access {
    background: var(--accent-soft);
  }

  pre {
    margin: 4px 0 0;
    font: 12.5px/1.5 var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .more {
    margin-top: 2px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--link);
    font-size: 12.5px;
  }

  .earlier {
    display: flex;
    justify-content: center;
    margin: 0;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
  }

  .earlier .load {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--text);
    font-size: 13px;
  }

  .earlier .load:hover:not(:disabled) {
    background: var(--hover);
  }

  .earlier.start {
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.4em;
    color: var(--muted);
    font-size: 12.5px;
  }

  .empty {
    margin: 0;
    padding: 12vh 16px;
    color: var(--muted);
    text-align: center;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 8px 16px calc(8px + env(safe-area-inset-bottom));
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12.5px;
  }

  .dir {
    overflow-wrap: anywhere;
  }

  code {
    font-family: var(--mono);
  }
</style>
