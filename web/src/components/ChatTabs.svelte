<script lang="ts">
  import { tick } from 'svelte';
  import type { SessionSummary } from '../../../shared/protocol';
  import { app } from '../lib/state.svelte';
  import Avatar from './Avatar.svelte';

  // The chat tabs, above the chats: every chat kept open, the ones on screen
  // marked (with the side each is on, when two are side by side). A click
  // shows a tab in the pane in use, ⌥-click shows it on the right, a middle
  // click or × closes it, and + opens the picker for a new one. The preview
  // tab (a chat a click showed, which the next click replaces) has its title
  // in italics; a double-click keeps it. With the
  // keyboard, ← and → move along the tabs, Enter shows one, ⌥Enter shows it
  // on the right, and Delete closes it.

  let strip = $state<HTMLElement>();
  let rowWidth = $state(0);
  /** Closes the tab in use: not ⌘W, which is the browser's own. */
  const closeKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌃W' : 'Alt+W';

  const left = $derived(app.panes.left);
  const right = $derived(app.panes.right);
  const split = $derived(!!right);
  const inUse = $derived(app.paneInUse);

  /** A tab's chat as the sidebar lists it; a brand-new one is made up from what its pane knows. */
  function summary(id: string): SessionSummary | undefined {
    return app.sessions.find((chat) => chat.sessionId === id) ?? app.chatFor(id)?.currentChat ?? (app.emptyChat?.sessionId === id ? app.emptyChat : undefined);
  }

  function standing(chat: SessionSummary | undefined): string {
    if (!chat) return '';
    if (chat.activity === 'waiting') return 'needs you';
    if (chat.running || chat.activity === 'working') return 'working';
    if (chat.activity === 'done') return 'reply to read';
    return '';
  }

  function pick(event: MouseEvent | KeyboardEvent, id: string) {
    if (event.altKey) app.openBeside(id);
    else app.showChat(id);
  }

  async function close(id: string, focusNext = false) {
    const at = app.panes.ids.indexOf(id);
    app.closeTab(id);
    if (!focusNext) return;
    await tick();
    const tabs = [...(strip?.querySelectorAll<HTMLButtonElement>('button.pick') ?? [])];
    (tabs[Math.min(at, tabs.length - 1)] ?? strip?.querySelector<HTMLButtonElement>('button.add'))?.focus();
  }

  /** ← and → move along the tabs (and to +); the tab with the keyboard is the one Tab reaches. */
  function onkeydown(event: KeyboardEvent) {
    const buttons = [...(strip?.querySelectorAll<HTMLButtonElement>('button.pick, button.add') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    let to = -1;
    if (event.key === 'ArrowRight') to = (at + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') to = (at - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = buttons.length - 1;
    else if ((event.key === 'Delete' || event.key === 'Backspace') && buttons[at]!.dataset.id) {
      event.preventDefault();
      void close(buttons[at]!.dataset.id!, true);
      return;
    }
    if (to === -1) return;
    event.preventDefault();
    buttons.forEach((button, i) => (button.tabIndex = i === to ? 0 : -1));
    buttons[to]!.focus();
  }

  /** The tab Tab lands on: the chat in use, or the left one while the right side is the folder chooser. */
  const focusable = $derived(inUse === 'right' && right && app.panes.ids.includes(right) ? right : left);

  // Opening or resizing the editor can push the active tab beyond the visible row.
  $effect(() => {
    if (!rowWidth || !focusable) return;
    strip?.querySelector('.tab.inuse')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="chat-tabs" role="toolbar" tabindex="-1" aria-label="Chat tabs" aria-orientation="horizontal" bind:this={strip} {onkeydown}>
  <div class="row" bind:clientWidth={rowWidth}>
    {#each app.panes.ids as id (id)}
      {@const chat = summary(id)}
      {@const avatar = app.chatFor(id)?.persona ?? chat?.persona}
      {@const side = id === left ? 'left' : id === right ? 'right' : null}
      {@const status = standing(chat)}
      {@const preview = id === app.panes.preview}
      <div class="tab" class:shown={!!side} class:inuse={!!side && (!split || side === inUse)} class:preview>
        <button
          class="pick"
          data-id={id}
          tabindex={id === focusable ? 0 : -1}
          aria-current={side ? 'true' : undefined}
          title={`${chat?.title ?? 'Chat'}${status ? ` · ${status}` : ''}${side && split ? ` · on the ${side}` : ''}${preview ? '\nPreview: the next chat you click takes its place. Double-click to keep it open' : ''}\n⌥-click to show it on the right`}
          onclick={(event) => pick(event, id)}
          ondblclick={() => app.keepTab(id)}
          onauxclick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            void close(id);
          }}
          onmousedown={(event) => {
            // A middle click closes the tab rather than starting to scroll.
            if (event.button === 1) event.preventDefault();
          }}
          onkeydown={(event) => {
            if (event.key === 'Enter' && event.altKey) {
              event.preventDefault();
              app.openBeside(id);
            }
          }}
        >
          <Avatar kind="model" label={avatar?.name ?? chat?.title ?? 'Chat'} provider={chat?.provider} portrait={avatar?.portrait} size={24} />
          <span class="title">{chat?.title ?? 'Chat'}</span>
          {#if status === 'needs you'}
            <strong class="needs" aria-label="needs you">!</strong>
          {:else if status === 'working'}
            <span class="pulse" aria-label="working"></span>
          {:else if status === 'reply to read'}
            <span class="unread" aria-label="reply to read"></span>
          {/if}
          {#if side && split}
            <svg class="side" width="13" height="13" viewBox="0 0 16 16" aria-label={`on the ${side}`}>
              <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" />
              <rect x={side === 'left' ? 2.5 : 8} y="3.5" width="5.5" height="9" rx="1" fill="currentColor" />
            </svg>
          {/if}
        </button>
        <button class="x" tabindex="-1" aria-label={`Close the tab ${chat?.title ?? ''}`} title={`Close tab${side ? ` (${closeKeys})` : ''}`} onclick={() => void close(id)}>
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
    {/each}
  </div>
  <button class="add" tabindex={focusable ? -1 : 0} aria-label="Open a chat in a new tab" title="Open a chat in a new tab" onclick={() => (app.paletteOpen = 'tab')}>
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  </button>
</div>

<style>
  .chat-tabs {
    display: flex;
    flex: none;
    padding: calc(4px + env(safe-area-inset-top)) 8px 0 0;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .row {
    display: flex;
    min-width: 0;
    gap: 2px;
    padding: 0 2px 0 8px;
    overflow-x: auto;
    scroll-padding-inline: 8px 2px;
    scrollbar-width: none;
  }

  .row::-webkit-scrollbar {
    display: none;
  }

  .tab {
    position: relative;
    display: flex;
    align-items: center;
    width: 220px;
    min-width: 90px;
    border: 1px solid transparent;
    border-bottom: none;
    border-radius: 8px 8px 0 0;
    color: var(--muted);
  }

  /* In the split editor, keep space for a readable title beside the avatar. */
  :global(.pane) .tab {
    min-width: 128px;
  }

  .tab:hover {
    background: var(--hover);
    color: var(--text);
  }

  .tab.shown {
    border-color: var(--border);
    background: var(--bg);
    color: var(--text);
    /* Sits on the line under the strip, as the tab in front does. */
    margin-bottom: -1px;
  }

  .tab.inuse::before {
    content: '';
    position: absolute;
    inset: -1px -1px auto;
    height: 2px;
    border-radius: 8px 8px 0 0;
    background: var(--accent);
  }

  .pick {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 4px 0 8px;
    border: none;
    background: none;
    color: inherit;
    font-size: 13px;
    font-weight: 600;
    text-align: left;
  }

  .pick:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
    border-radius: 6px;
  }

  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* The preview tab: the next chat clicked in the sidebar takes its place. */
  .preview .title {
    font-style: italic;
  }

  .needs {
    color: var(--attention);
    font-weight: 900;
  }

  .pulse,
  .unread {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--presence);
  }

  .pulse {
    animation: pulse 1.2s ease-in-out infinite;
  }

  .unread {
    background: var(--accent);
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  .side {
    flex: none;
    color: var(--accent);
  }

  .x {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    margin-right: 5px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    opacity: 0;
  }

  .tab:hover .x,
  .tab.shown .x,
  .x:focus-visible {
    opacity: 1;
  }

  .x:hover {
    background: var(--hover);
    color: var(--text);
  }

  .add {
    display: grid;
    place-items: center;
    flex: none;
    width: 28px;
    height: 28px;
    margin: 2px 0 0 2px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--muted);
  }

  .add:hover {
    background: var(--hover);
    color: var(--text);
  }

  @media (pointer: coarse) {
    .x {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }
  }
</style>
