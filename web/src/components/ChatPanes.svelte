<script lang="ts">
  import { holdResizing } from '../lib/resizing';
  import { NEW_CHAT } from '../lib/panes';
  import { app } from '../lib/state.svelte';
  import Chat from './Chat.svelte';
  import ChatTabs from './ChatTabs.svelte';
  import NewChat from './NewChat.svelte';

  // A chat's page: the tabs, and one chat, or two side by side with a
  // divider between them that can be dragged (double-click resets it). The
  // pane last clicked or typed in is the one in use: clicks in the sidebar,
  // links and shortcuts go to it, and it is outlined while two are shown.
  // Where the window is too narrow for two, one is shown and the tabs switch.

  let { onmenu }: { onmenu: () => void } = $props();

  /** Narrower than this, a chat is cramped: two need twice that, and the divider. */
  const MIN_PANE = 380;
  const RATIO_KEY = 'clack.splitRatio';

  let root = $state<HTMLElement>();
  let panesBox = $state<HTMLElement>();
  let width = $state(0);
  let ratio = $state(savedRatio());
  let dragging = $state(false);

  const split = $derived(!!app.panes.right);
  const fits = $derived(width === 0 || width >= MIN_PANE * 2 + 8);
  const sideBySide = $derived(split && fits);
  const tabs = $derived(app.panes.ids.length >= 2 || split);
  const inUse = $derived(app.paneInUse);
  const showLeft = $derived(!split || sideBySide || inUse === 'left');
  const showRight = $derived(split && (sideBySide || inUse === 'right'));
  /** Each pane keeps at least MIN_PANE: the divider stops there. */
  const shownRatio = $derived(width ? Math.min(1 - MIN_PANE / width, Math.max(MIN_PANE / width, ratio)) : ratio);
  /** A pane this narrow shows its header's chips without their words, leaving the title room. */
  const COMPACT = 880;
  const leftCompact = $derived(sideBySide && width * shownRatio < COMPACT);
  const rightCompact = $derived(sideBySide && width * (1 - shownRatio) < COMPACT);

  function savedRatio(): number {
    const saved = Number(localStorage.getItem(RATIO_KEY));
    return saved > 0.1 && saved < 0.9 ? saved : 0.5;
  }

  function saveRatio(next: number) {
    ratio = Math.min(0.9, Math.max(0.1, next));
    try {
      localStorage.setItem(RATIO_KEY, String(ratio));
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

  function dividerKey(event: KeyboardEvent) {
    const step = event.shiftKey ? 0.1 : 0.03;
    if (event.key === 'ArrowLeft') saveRatio(shownRatio - step);
    else if (event.key === 'ArrowRight') saveRatio(shownRatio + step);
    else if (event.key === 'Home' || event.key === 'Enter') saveRatio(0.5);
    else return;
    event.preventDefault();
  }
</script>

<div class="chat-panes" class:tabbed={tabs} bind:this={root}>
  {#if tabs}<ChatTabs />{/if}
  <div class="panes" class:split={sideBySide} class:dragging bind:this={panesBox}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- Its width is set on the pane itself: a CSS variable on the panes would be inherited by every
         element of both chats, which would all be styled again at each step of a drag. -->
    <section
      class="pane"
      style:flex-basis={sideBySide ? `${shownRatio * 100}%` : null}
      class:compact={leftCompact}
      class:inuse={sideBySide && inUse === 'left'}
      hidden={!showLeft}
      aria-label={sideBySide ? 'Chat on the left' : undefined}
      onpointerdowncapture={() => app.usePane('left')}
      onfocusin={() => app.usePane('left')}
    >
      <Chat session={app.left} {onmenu} />
    </section>
    {#if split}
      {#if sideBySide}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="divider"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the two chats"
          aria-valuemin={10}
          aria-valuemax={90}
          aria-valuenow={Math.round(shownRatio * 100)}
          title="Drag to resize. Double-click to make them even."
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
          ondblclick={() => saveRatio(0.5)}
          onkeydown={dividerKey}
        ></div>
      {/if}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <section
        class="pane"
        class:compact={rightCompact}
        class:inuse={sideBySide && inUse === 'right'}
        hidden={!showRight}
        aria-label="Chat on the right"
        onpointerdowncapture={() => app.usePane('right')}
        onfocusin={() => app.usePane('right')}
      >
        {#if app.panes.right === NEW_CHAT}
          <NewChat into="beside" onclose={() => app.closeSplit()} />
        {:else}
          <Chat session={app.right} {onmenu} />
        {/if}
      </section>
    {/if}
  </div>
</div>

<style>
  .chat-panes {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    min-width: 0;
  }

  /* The tabs are the top row now: they keep clear of a phone's notch, and the chat's header need not. */
  .tabbed .pane :global(.pane-bar) {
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

  /* The chat clicks and shortcuts go to, while two are shown. */
  .pane.inuse::after {
    content: '';
    position: absolute;
    inset: 0 0 auto;
    height: 2px;
    background: var(--accent);
    pointer-events: none;
    z-index: 5;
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
