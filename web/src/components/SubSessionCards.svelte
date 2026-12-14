<script lang="ts">
  import type { ChildChat, ChildStatus } from '../../../shared/protocol';
  import { isBusy, liveStatus, nameOf, personaOf, STATUS_LABEL } from '../lib/children';
  import { ago, folderPlace, fullDate, isOutside, modelName, providerName } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import Avatar from './Avatar.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // The sub sessions the open chat started, as cards, in the dropdown under its
  // Sub sessions chip (see SubSessionsChip): each with its persona and title,
  // how it stands, where and on what it works, and what it reported, with
  // Stop, Delete and Open. The chat's own header lists them, and Clack sends
  // a fresh one whenever one starts, finishes, reports, is stopped or deleted.

  let { onclose }: { onclose: () => void } = $props();

  const parentId = $derived(chat.id ?? '');
  const children = $derived(chat.meta?.children ?? []);
  let stopping = $state<Record<string, boolean>>({});
  let stoppingAll = $state(false);
  let chosen = $state<'all' | 'working' | 'waiting' | 'finished'>('all');
  let now = $state(Date.now());

  // Running times keep counting.
  $effect(() => {
    if (!children.some((child) => isBusy(liveStatus(child)))) return;
    const timer = setInterval(() => (now = Date.now()), 15_000);
    return () => clearInterval(timer);
  });

  const statuses = $derived(new Map(children.map((child) => [child.chatId, liveStatus(child)])));
  const statusOf = (child: ChildChat): ChildStatus => statuses.get(child.chatId) ?? child.status;
  const group = (status: ChildStatus) => (status === 'waiting' ? 'waiting' : status === 'queued' || status === 'working' ? 'working' : 'finished');
  const counts = $derived({
    all: children.length,
    working: children.filter((child) => group(statusOf(child)) === 'working').length,
    waiting: children.filter((child) => group(statusOf(child)) === 'waiting').length,
    finished: children.filter((child) => group(statusOf(child)) === 'finished').length,
  });
  const filters = $derived(
    (
      [
        { value: 'all', label: 'All' },
        { value: 'working', label: 'Working' },
        { value: 'waiting', label: 'Needs you' },
        { value: 'finished', label: 'Finished' },
      ] as const
    ).filter((option) => option.value === 'all' || counts[option.value] > 0),
  );
  // A filter with nothing left in it shows everything.
  const filter = $derived(chosen !== 'all' && counts[chosen] === 0 ? 'all' : chosen);
  const shown = $derived(filter === 'all' ? children : children.filter((child) => group(statusOf(child)) === filter));
  const busy = $derived(counts.working + counts.waiting);

  /** Sub sessions put away in the archive: still listed here, marked. */
  const archivedIds = $derived(new Set(app.sessions.filter((chat) => chat.archived).map((chat) => chat.sessionId)));

  /** When the turn under way started, from the sidebar's list. */
  const startedAt = (child: ChildChat) => app.sessions.find((chat) => chat.sessionId === child.chatId)?.activityAt;

  function since(at: number | undefined): string {
    if (!at) return '';
    const when = ago(at);
    return when === 'now' ? 'just now' : `for ${when}`;
  }

  function open(child: ChildChat) {
    onclose();
    location.hash = `#/s/${child.chatId}`;
  }

  async function stop(child: ChildChat) {
    stopping[child.chatId] = true;
    await app.stopChildren(parentId, [child.chatId]);
    delete stopping[child.chatId];
  }

  /**
   * Deletes a sub session, after the same question as anywhere else (it is for
   * good; its artifacts can be kept). Once gone it leaves the list, and the
   * chip counts one fewer.
   */
  function remove(child: ChildChat) {
    const listed = app.sessions.find((chat) => chat.sessionId === child.chatId);
    app.dialog = {
      kind: 'delete',
      session: listed ?? {
        sessionId: child.chatId,
        provider: child.provider,
        title: child.title,
        folder: child.folder,
        lastModified: child.startedAt,
        running: false,
        archived: false,
        missing: false,
        parent: parentId,
      },
    };
  }

  async function stopAll() {
    stoppingAll = true;
    await app.stopChildren(parentId);
    stoppingAll = false;
  }

  const MODE: Record<ChildChat['mode'], string> = { default: 'Ask before changes', acceptEdits: 'Accept file edits', plan: 'Plan only', auto: 'Auto' };
</script>

<div class="list">
  <header>
    <div class="heading">
      <h2>Sub sessions<span class="count">{children.length}</span></h2>
      <p class="of">Started by this chat, <strong>{nameOf(parentId, chat.meta?.persona)}</strong></p>
    </div>
    {#if busy}
      <button class="stop-all" disabled={stoppingAll} title="Stop every sub session that is working or waiting to start" onclick={stopAll}>
        {stoppingAll ? 'Stopping…' : 'Stop all'}
      </button>
    {/if}
    <button class="icon-btn" aria-label="Close the sub sessions" title="Close" onclick={onclose}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  </header>

  <div class="scroll">
    {#if filters.length > 2}
      <div class="filters" role="radiogroup" aria-label="Show">
        {#each filters as option (option.value)}
          <button role="radio" aria-checked={filter === option.value} class={option.value} onclick={() => (chosen = option.value)}>
            {option.label}<span class="n">{counts[option.value]}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if shown.length}
      <ul class="cards">
        {#each shown as child (child.chatId)}
          {@const status = statusOf(child)}
          <li>
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="card {status}" onclick={() => open(child)}>
              <div class="top">
                <!-- The persona at work in it: its portrait and name, as on its replies. -->
                <Avatar kind="model" label={nameOf(child.chatId, child.persona)} provider={child.provider} portrait={personaOf(child.chatId, child.persona)?.portrait} size={40} />
                <span class="name" title={providerName(child.provider)}>{nameOf(child.chatId, child.persona)}</span>
                {#if archivedIds.has(child.chatId)}<span class="tag" title="Archived: out of the sidebar's main list">Archived</span>{/if}
                <span class="pill {status}">
                  {#if status === 'working' || status === 'waiting'}<span class="pulse" aria-hidden="true"></span>{/if}
                  {STATUS_LABEL[status]}
                </span>
              </div>
              <a class="title" href={`#/s/${child.chatId}`} title={`Open ${child.title}`}
                onclick={(event) => {
                  event.stopPropagation();
                  onclose();
                }}>{child.title}</a>
              <p class="meta" title={`Works in ${child.folder}, in ${MODE[child.mode]}`}>
                <code>{isOutside(child.folder) ? folderPlace(child.folder, app.home) : child.folder}</code> · {child.model ? modelName(child.model) : providerName(child.provider)} · {MODE[child.mode]}
              </p>
              <div class="body">
                {#if status === 'queued'}
                  <p class="quiet">Waiting for its turn: one chat works in a folder at a time, and only a few at once.</p>
                {:else if status === 'working'}
                  <p class="quiet">At work {since(startedAt(child) ?? now)}.</p>
                {:else if status === 'waiting'}
                  <p class="attention">Needs you: a permission card or a question is waiting in it. Open it to answer.</p>
                {:else if child.report}
                  <p class="report">{#if child.report.unreported}<em>Last reply:</em>{' '}{/if}{child.report.summary}</p>
                {:else}
                  <p class="quiet">It ended without a report.</p>
                {/if}
              </div>
              <div class="foot">
                <span class="when" title={fullDate(child.startedAt)}>Started {ago(child.startedAt) === 'now' ? 'just now' : `${ago(child.startedAt)} ago`}</span>
                {#if isBusy(status)}
                  <button class="stop" disabled={stopping[child.chatId]} title={status === 'queued' ? 'Do not start it' : 'Stop its work'}
                    onclick={(event) => {
                      event.stopPropagation();
                      void stop(child);
                    }}>{stopping[child.chatId] ? 'Stopping…' : 'Stop'}</button>
                {/if}
                <button class="delete" title="Delete this sub session for good (asks first)" aria-label={`Delete ${child.title}`}
                  onclick={(event) => {
                    event.stopPropagation();
                    remove(child);
                  }}>
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5" />
                  </svg>
                  Delete
                </button>
                <span class="open" aria-hidden="true">Open →</span>
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="none">This chat has not started any sub sessions.</p>
    {/if}
  </div>
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 8px 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .heading {
    flex: 1;
    min-width: 0;
    display: grid;
  }

  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 15px;
    font-weight: 800;
  }

  .count {
    padding: 0 6px;
    border-radius: 999px;
    background: var(--sunken);
    font-size: 11.5px;
    font-weight: 700;
    line-height: 17px;
  }

  .of {
    overflow: hidden;
    margin: 0;
    color: var(--muted);
    font-size: 12.5px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .stop-all {
    flex: none;
    padding: 4px 12px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--surface);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
  }

  .stop-all:hover:not(:disabled) {
    border-color: var(--danger);
    color: var(--danger);
  }

  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 12px 14px 14px;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }

  .filters button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 600;
  }

  .filters button:hover {
    background: var(--hover);
    color: var(--text);
  }

  .filters button[aria-checked='true'] {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: var(--accent-soft);
    color: var(--text);
  }

  .filters .waiting .n {
    color: var(--attention);
  }

  .n {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* A card, with a stripe in the colour of how it stands. */
  .card {
    --stripe: var(--border-strong);
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
    height: 100%;
    padding: 12px 12px 10px 15px;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    cursor: pointer;
    transition: border-color 0.12s, box-shadow 0.12s, transform 0.12s;
  }

  .card::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 4px;
    background: var(--stripe);
  }

  .card.working,
  .card.queued {
    --stripe: var(--presence);
  }

  .card.queued {
    --stripe: color-mix(in srgb, var(--presence) 40%, var(--border));
  }

  .card.waiting {
    --stripe: var(--attention);
  }

  .card.done {
    --stripe: var(--accent);
  }

  .card.blocked,
  .card.failed {
    --stripe: var(--danger);
  }

  .card:hover {
    border-color: color-mix(in srgb, var(--accent) 60%, var(--border));
    box-shadow: var(--shadow);
    transform: translateY(-1px);
  }

  .top {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 800;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .tag {
    flex: none;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--sunken);
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 700;
  }

  .pill.working {
    background: color-mix(in srgb, var(--presence) 16%, transparent);
    color: var(--presence);
  }

  .pill.waiting {
    background: color-mix(in srgb, var(--attention) 18%, transparent);
    color: var(--attention);
  }

  .pill.done {
    background: var(--accent-soft);
    color: var(--text);
  }

  .pill.blocked,
  .pill.failed {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .pulse {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    animation: pulse 1.2s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  .title {
    overflow: hidden;
    color: inherit;
    font-size: 14.5px;
    font-weight: 800;
    line-height: 1.3;
    text-decoration: none;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .title:hover {
    text-decoration: underline;
  }

  p {
    margin: 0;
  }

  .meta {
    overflow: hidden;
    color: var(--muted);
    font-size: 12px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .meta code {
    font-size: 11.5px;
  }

  .body {
    flex: 1;
    min-height: 3.2em;
    font-size: 13px;
    line-height: 1.45;
  }

  .report {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 6;
    line-clamp: 6;
    white-space: pre-line;
  }

  .report em {
    color: var(--muted);
    font-style: normal;
    font-weight: 600;
  }

  .quiet {
    color: var(--muted);
  }

  .attention {
    color: var(--attention);
    font-weight: 600;
  }

  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    font-size: 12px;
  }

  .when {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .stop {
    padding: 2px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-size: 12px;
  }

  .stop:hover:not(:disabled) {
    border-color: var(--danger);
    color: var(--danger);
  }

  .delete {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: var(--muted);
    font-size: 12px;
  }

  .delete:hover {
    border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
    background: var(--danger-soft);
    color: var(--danger);
  }

  .open {
    color: var(--link);
    font-weight: 600;
  }

  .none {
    margin: 8px 4px;
    color: var(--muted);
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }

    .card {
      transition: none;
    }
  }
</style>
