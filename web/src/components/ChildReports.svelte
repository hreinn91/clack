<script lang="ts">
  import type { ChildReport, Item } from '../../../shared/protocol';
  import { nameOf, STATUS_LABEL } from '../lib/children';
  import { app } from '../lib/state.svelte';
  import Markdown from './Markdown.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // Reports from sub sessions: the ones Clack passed on to this chat's agent
  // (`reports`), or, in a sub session, the one it made with report_to_parent
  // (`item`). Each says how the work went, with the chat a click away.
  let { reports = [], item }: { reports?: ChildReport[]; item?: Extract<Item, { kind: 'tool' }> } = $props();

  /** A child's own report call, read back as a report to show. */
  const own = $derived.by((): ChildReport | undefined => {
    if (!item || !chat.id) return undefined;
    const input = (item.input ?? {}) as { status?: unknown; summary?: unknown };
    const status = input.status === 'blocked' || input.status === 'failed' ? input.status : 'done';
    return { chatId: chat.id, status, summary: String(input.summary ?? '') };
  });
  const shown = $derived(own ? [own] : reports);
  const parent = $derived(chat.meta?.parent);
  let open = $state<Record<string, boolean>>({});

  const titleOf = (id: string) => app.sessions.find((chat) => chat.sessionId === id)?.title;
</script>

<div class="reports">
  <p class="head">
    {#if own}
      Reported back to
      {#if parent}<a href={`#/s/${parent.chatId}`}><strong>{nameOf(parent.chatId, parent.persona)}</strong> · {parent.title}</a>{:else}the chat that started this one{/if}
    {:else}
      {reports.length === 1 ? 'A sub session reported back' : `${reports.length} sub sessions reported back`}, and their reports were passed on:
    {/if}
  </p>
  <ul>
    {#each shown as report (report.chatId)}
      {@const long = report.summary.length > 280 || report.summary.split('\n').length > 5}
      <li class:open={open[report.chatId]} class:long>
        <p class="who">
          {#if own}
            <span class="state {report.status}">{STATUS_LABEL[report.status]}</span>
          {:else}
            <a href={`#/s/${report.chatId}`} title="Open this chat"><strong>{report.name ?? nameOf(report.chatId)}</strong>{titleOf(report.chatId) ? ` · ${titleOf(report.chatId)}` : ''}</a>
            <span class="state {report.status}">{STATUS_LABEL[report.status]}{report.unreported ? ' · no report, its last reply' : ''}</span>
          {/if}
        </p>
        <div class="summary"><Markdown text={report.summary} /></div>
        {#if long}
          <button class="more" onclick={() => (open[report.chatId] = !open[report.chatId])}>{open[report.chatId] ? 'Show less' : 'Show all'}</button>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  .reports {
    display: grid;
    gap: 6px;
    margin: 4px 0;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-left: 3px solid var(--accent);
    border-radius: 10px;
    background: var(--surface);
  }

  p {
    margin: 0;
  }

  .head {
    color: var(--muted);
    font-size: 13px;
  }

  .head a,
  .who a {
    color: inherit;
    text-decoration: none;
  }

  .head a:hover,
  .who a:hover {
    text-decoration: underline;
  }

  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li + li {
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .who {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 13.5px;
  }

  .state {
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
  }

  .state.done {
    color: var(--presence);
  }

  .state.blocked,
  .state.failed {
    color: var(--danger);
  }

  .summary {
    font-size: 14px;
  }

  /* Long reports are cut to a few lines until asked for. */
  li.long:not(.open) .summary {
    max-height: 7.5em;
    overflow: hidden;
    mask-image: linear-gradient(to bottom, #000 70%, transparent);
  }

  .summary :global(> :first-child) {
    margin-top: 0;
  }

  .more {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--link);
    font-size: 12.5px;
  }
</style>
