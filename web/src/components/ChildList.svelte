<script lang="ts">
  import type { ChildChat } from '../../../shared/protocol';
  import { chatName } from '../../../shared/names.mts';
  import { isBusy, liveStatus, STATUS_LABEL } from '../lib/children';
  import { folderPlace, isOutside, modelName, providerName } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import ProviderMark from './ProviderMark.svelte';

  // Sub sessions, one row each: their name and title, where and on what they
  // work, how they stand, what they reported, and Open and Stop. In the chat
  // header's Sub sessions list, and in the card start_chats leaves in the chat.
  let { children, parentId }: { children: ChildChat[]; parentId: string } = $props();

  let stopping = $state<Record<string, boolean>>({});

  async function stop(child: ChildChat) {
    stopping[child.chatId] = true;
    await app.stopChildren(parentId, [child.chatId]);
  }

  const MODE: Record<ChildChat['mode'], string> = { default: 'Ask before changes', acceptEdits: 'Accept file edits', plan: 'Plan only', auto: 'Auto' };
</script>

<ul class="children">
  {#each children as child (child.chatId)}
    {@const status = liveStatus(child)}
    <li class="child">
      <span class="mark {child.provider}"><ProviderMark provider={child.provider} size={14} /></span>
      <div class="body">
        <p class="head">
          <a href={`#/s/${child.chatId}`} title="Open this chat"><strong>{chatName(child.chatId)}</strong> · {child.title}</a>
          <span class="state {status}">{#if status === 'working' || status === 'waiting'}<span class="pulse" aria-hidden="true"></span>{/if}{STATUS_LABEL[status]}</span>
        </p>
        <p class="meta" title={`Works in ${child.folder}, on ${providerName(child.provider)}, in ${MODE[child.mode]}`}>
          <code>{isOutside(child.folder) ? folderPlace(child.folder, app.home) : child.folder}</code> · {child.model ? modelName(child.model) : providerName(child.provider)} · {MODE[child.mode]}
        </p>
        {#if child.report && !isBusy(status)}
          <p class="report" title={child.report.summary}>{child.report.unreported ? 'Last reply: ' : ''}{child.report.summary}</p>
        {/if}
      </div>
      {#if isBusy(status)}
        <button class="stop" disabled={stopping[child.chatId]} title={status === 'queued' ? 'Do not start it' : 'Stop its work'} onclick={() => stop(child)}>
          {stopping[child.chatId] ? 'Stopping…' : 'Stop'}
        </button>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .children {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .child {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 8px;
    border-radius: 8px;
  }

  .child:hover {
    background: var(--hover);
  }

  .mark {
    display: grid;
    place-items: center;
    flex: none;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    background: var(--sunken);
  }

  .body {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  p {
    margin: 0;
  }

  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .head a {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: inherit;
    text-decoration: none;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .head a:hover {
    text-decoration: underline;
  }

  .state {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
  }

  .state.working {
    color: var(--presence);
  }

  .state.waiting {
    color: var(--attention);
  }

  .state.failed,
  .state.blocked {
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

  .report {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    color: var(--text);
    font-size: 12.5px;
    opacity: 0.85;
  }

  .stop {
    flex: none;
    padding: 2px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    font-size: 12px;
  }

  .stop:hover:not(:disabled) {
    border-color: var(--danger);
    color: var(--danger);
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }
  }
</style>
