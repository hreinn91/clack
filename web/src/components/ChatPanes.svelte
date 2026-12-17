<script lang="ts">
  import { holdResizing } from '../lib/resizing';
  import { NEW_CHAT } from '../lib/panes';
  import { app } from '../lib/state.svelte';
  import Editor from './Editor.svelte';
  import Chat from './Chat.svelte';
  import ChatTabs from './ChatTabs.svelte';
  import NewChat from './NewChat.svelte';

  // The main chat stays mounted as the editor opens on its left or another
  // chat opens on its right. Narrow windows show just the active pane.

  let { onmenu }: { onmenu: () => void } = $props();

  const MIN_CHAT = 380;
  const MIN_EDITOR = 420;
  const RATIO_KEY = 'clack.splitRatio';
  const EDITOR_RATIO_KEY = 'clack.editorRatio';
  const DEFAULT_CHAT_SHARE = 0.45;

  let root = $state<HTMLElement>();
  let panesBox = $state<HTMLElement>();
  let width = $state(0);
  let chatRatio = $state(savedRatio(RATIO_KEY, 0.5));
  // Keep the existing preference as the chat's share, even though it now sits on the right.
  let chatShare = $state(savedRatio(EDITOR_RATIO_KEY, DEFAULT_CHAT_SHARE));
  const editing = $derived(app.editorBeside);
  const ratio = $derived(editing ? 1 - chatShare : chatRatio);
  let dragging = $state(false);

  const split = $derived(editing || !!app.panes.right);
  const minLeft = $derived(editing ? MIN_EDITOR : MIN_CHAT);
  const fits = $derived(width === 0 || width >= minLeft + MIN_CHAT + 8);
  const sideBySide = $derived(split && fits && !app.editorExpanded);
  const tabPlacement = $derived.by(() => {
    if (app.editorExpanded || (app.panes.ids.length < 2 && !app.panes.right)) return null;
    return editing && sideBySide ? 'chat' : 'shared';
  });
  const inUse = $derived(editing
    ? (app.editorExpanded || app.editorActive ? 'editor' : 'chat')
    : (app.paneInUse === 'right' ? 'second' : 'chat'));
  const showChat = $derived(!split || sideBySide || inUse === 'chat');
  const showEditor = $derived(sideBySide || inUse === 'editor');
  const showSecond = $derived(sideBySide || inUse === 'second');
  // The divider position is always measured from the left edge.
  const minRatio = $derived(width ? Math.max(0.1, minLeft / width) : 0.1);
  // The divider's hit area overlaps the panes, leaving a one-pixel rule between them.
  const maxRatio = $derived(width ? Math.min(0.9, 1 - (MIN_CHAT + 1) / width) : 0.9);
  const shownRatio = $derived(Math.min(maxRatio, Math.max(minRatio, ratio)));
  /** A pane this narrow shows its header's chips without their words, leaving the title room. */
  const COMPACT = 880;
  const chatCompact = $derived(sideBySide && width * (editing ? 1 - shownRatio : shownRatio) < COMPACT);

  function savedRatio(key: string, fallback: number): number {
    const saved = Number(localStorage.getItem(key));
    return saved >= 0.1 && saved <= 0.9 ? saved : fallback;
  }

  function saveRatio(next: number) {
    const value = Math.min(maxRatio, Math.max(minRatio, next));
    if (editing) chatShare = 1 - value;
    else chatRatio = value;
    try {
      localStorage.setItem(editing ? EDITOR_RATIO_KEY : RATIO_KEY, String(editing ? chatShare : chatRatio));
    } catch {
      // Not remembered this time; the divider still moves.
    }
  }

  $effect(() => {
    const box = root;
    if (!box) return;
    const observer = new ResizeObserver(() => (width = box.clientWidth));
    observer.observe(box);
    width = box.clientWidth;
    return () => observer.disconnect();
  });

  /** Where the panes are, measured as a drag starts: they stay put while it goes on, and measuring at each step would lay out both chats again. */
  let dragBox: DOMRect | undefined;

  // Two long chats are not laid out in full at every step of the drag.
  $effect(() => {
    if (dragging) return holdResizing();
  });

  function drag(event: PointerEvent) {
    if (!dragging || !dragBox) return;
    saveRatio((event.clientX - dragBox.left) / dragBox.width);
  }

  function activate(pane: 'chat' | 'second' | 'editor') {
    if (editing) app.editorActive = pane === 'editor';
    else app.usePane(pane === 'second' ? 'right' : 'left');
  }

  function resetRatio() {
    saveRatio(editing ? 1 - DEFAULT_CHAT_SHARE : 0.5);
  }

  function dividerKey(event: KeyboardEvent) {
    const step = event.shiftKey ? 0.1 : 0.03;
    if (event.key === 'ArrowLeft') saveRatio(shownRatio - step);
    else if (event.key === 'ArrowRight') saveRatio(shownRatio + step);
    else if (event.key === 'Home' || event.key === 'Enter') resetRatio();
    else return;
    event.preventDefault();
  }
</script>

{#snippet divider()}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="divider"
    role="separator"
    aria-orientation="vertical"
    aria-label={editing ? 'Resize chat and editor' : 'Resize the two chats'}
    aria-valuemin={Math.round(minRatio * 100)}
    aria-valuemax={Math.round(maxRatio * 100)}
    aria-valuenow={Math.round(shownRatio * 100)}
    title="Drag to resize. Double-click to reset."
    tabindex="0"
    onpointerdown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      dragBox = panesBox?.getBoundingClientRect();
      dragging = true;
    }}
    onpointermove={drag}
    onpointerup={() => (dragging = false)}
    onpointercancel={() => (dragging = false)}
    ondblclick={resetRatio}
    onkeydown={dividerKey}
  ></div>
{/snippet}

<div class="chat-panes" class:tabbed={tabPlacement === 'shared'} bind:this={root}>
  {#if tabPlacement === 'shared'}<ChatTabs />{/if}
  {#if editing && !fits && !app.editorExpanded}
    <div class="switch" role="group" aria-label="Visible pane">
      <button aria-pressed={showEditor} onclick={() => activate('editor')}>Editor</button>
      <button aria-pressed={showChat} onclick={() => activate('chat')}>Chat</button>
    </div>
  {/if}
  <div class="panes" class:split={sideBySide} class:dragging bind:this={panesBox}>
    {#if editing}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <section
        class="pane editor"
        style:flex-basis={sideBySide ? `${shownRatio * 100}%` : null}
        class:inuse={sideBySide && inUse === 'editor'}
        hidden={!showEditor}
        aria-label={sideBySide ? 'Editor on the left' : 'Editor'}
        onpointerdowncapture={() => activate('editor')}
        onfocusin={() => activate('editor')}
      >
        <Editor {onmenu} />
      </section>
      {#if sideBySide}{@render divider()}{/if}
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <section
      class="pane"
      class:tabbed={tabPlacement === 'chat'}
      style:flex-basis={sideBySide && !editing ? `${shownRatio * 100}%` : null}
      class:compact={chatCompact}
      class:inuse={sideBySide && inUse === 'chat'}
      hidden={!showChat}
      aria-label={sideBySide ? (editing ? 'Chat on the right' : 'Chat on the left') : undefined}
      onpointerdowncapture={() => activate('chat')}
      onfocusin={() => activate('chat')}
    >
      {#if tabPlacement === 'chat'}<ChatTabs />{/if}
      <Chat paneVisible={showChat} session={app.left} onmenu={editing && sideBySide ? undefined : onmenu} />
    </section>
    {#if !editing && app.panes.right}
      {#if sideBySide}{@render divider()}{/if}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <section
        class="pane"
        class:compact={sideBySide && width * (1 - shownRatio) < COMPACT}
        class:inuse={sideBySide && inUse === 'second'}
        hidden={!showSecond}
        aria-label="Chat on the right"
        onpointerdowncapture={() => activate('second')}
        onfocusin={() => activate('second')}
      >
        {#if app.panes.right === NEW_CHAT}
          <NewChat into="beside" onclose={() => app.closeSplit()} />
        {:else}
          <Chat paneVisible={showSecond} session={app.right} {onmenu} />
        {/if}
      </section>
    {/if}
  </div>
</div>

<style>
  .editor { container-type: inline-size; }
  .switch {
    display: flex;
    gap: 3px;
    margin: 5px 10px;
    padding: 3px;
    background: var(--hover);
    border-radius: 8px;
  }
  .switch button {
    flex: 1;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--muted);
    padding: 5px;
    font-weight: 600;
  }
  .switch button[aria-pressed='true'] { background: var(--bg); color: var(--text); }

  .chat-panes {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    min-width: 0;
  }

  /* Only headers below the tabs can leave the safe-area inset to the tab strip. */
  .tabbed :global(.pane-bar) {
    padding-top: 6px;
  }

  .panes {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .pane {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .pane[hidden] {
    display: none;
  }

  .panes.split > .pane:first-child {
    flex-grow: 0;
    flex-shrink: 0;
  }

  /* Keep the active pane marker on the header, below any chat tabs. */
  .pane.inuse > :global(.pane-bar) {
    box-shadow: inset 0 2px var(--accent);
  }

  .divider {
    flex: none;
    width: 7px;
    margin: 0 -3px;
    position: relative;
    z-index: 6;
    cursor: col-resize;
    touch-action: none;
  }

  .divider::before {
    content: '';
    position: absolute;
    inset: 0 3px;
    background: var(--border);
  }

  .divider:hover::before,
  .divider:focus-visible::before,
  .dragging .divider::before {
    inset: 0 2px;
    background: var(--accent);
  }

  .divider:focus-visible {
    outline: none;
  }

  .dragging {
    cursor: col-resize;
    user-select: none;
  }
</style>
