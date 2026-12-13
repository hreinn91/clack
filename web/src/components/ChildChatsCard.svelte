<script lang="ts">
  import type { Item } from '../../../shared/protocol';
  import { childrenSum } from '../lib/children';
  import { app } from '../lib/state.svelte';
  import ChildList from './ChildList.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // Where a chat started sub sessions (start_chats), in its conversation: the
  // chats it started, each with how it stands now, Open and Stop. When the
  // person held off, or the call failed, what came of it instead.
  let { item }: { item: Extract<Item, { kind: 'tool' }> } = $props();

  const marker = $derived(/\[clack-children chat=([0-9a-f-]{36}) ids=([0-9a-f,-]+)\]/i.exec(item.result?.text ?? ''));
  const ids = $derived(marker ? marker[2]!.split(',') : []);
  const children = $derived((chat.meta?.children ?? []).filter((child) => ids.includes(child.chatId)));
  const planned = $derived(
    Array.isArray((item.input as { chats?: unknown })?.chats) ? ((item.input as { chats: { title?: unknown }[] }).chats.map((chat) => String(chat.title ?? ''))) : [],
  );
  /** What came of it when no chats were started: held off, a note back, or an error. */
  const outcome = $derived(item.result && !marker ? item.result.text.split('\n\n')[0]! : '');
</script>

<div class="kids" class:failed={item.result?.isError}>
  <p class="head">
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="1.75" y="1.75" width="5.5" height="4.5" rx="1" /><path d="M4.5 6.25v6a1 1 0 0 0 1 1H9M4.5 9h4.5" />
      <rect x="9" y="7" width="5.25" height="3.75" rx="1" /><rect x="9" y="11.5" width="5.25" height="3.25" rx="1" />
    </svg>
    {#if marker}
      <strong>Started {ids.length} sub {ids.length === 1 ? 'session' : 'sessions'}</strong>
      {#if children.length}<span class="sum">{childrenSum(children)}</span>{/if}
    {:else if !item.result}
      <strong>Starting {planned.length} sub {planned.length === 1 ? 'session' : 'sessions'}…</strong>
    {:else}
      <strong>{item.result.isError ? 'Sub sessions could not be started' : 'No sub sessions were started'}</strong>
    {/if}
  </p>
  {#if children.length}
    <ChildList {children} parentId={chat.id ?? ''} />
  {:else if marker}
    <p class="note">They are no longer this chat's (deleted, or the chat moved on).</p>
  {:else if outcome}
    <p class="note">{outcome}</p>
    {#if planned.length}<p class="planned">Planned: {planned.join(' · ')}</p>{/if}
  {/if}
</div>

<style>
  .kids {
    display: grid;
    gap: 4px;
    margin: 6px 0;
    padding: 10px 12px 8px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
  }

  .kids.failed {
    border-color: color-mix(in srgb, var(--danger) 40%, var(--border));
  }

  p {
    margin: 0;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
  }

  .head svg {
    flex: none;
    color: var(--muted);
  }

  .sum {
    color: var(--muted);
    font-size: 12.5px;
  }

  .note,
  .planned {
    color: var(--muted);
    font-size: 13px;
  }
</style>
