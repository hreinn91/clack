<script lang="ts">
  import { tick } from 'svelte';
  import { childrenSum, isBusy, liveStatus } from '../lib/children';
  import { placeBelow } from '../lib/popover';
  import { app } from '../lib/state.svelte';
  import SubSessionCards from './SubSessionCards.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // The Sub sessions chip beside the chat's title, for a chat that started
  // others: how many, whether any is at work or needs you, and the dropdown
  // it opens, with a card for each that scrolls (see SubSessionCards).
  // Background, beside it, stays for what the agent runs inside this chat.

  /** As wide as two cards side by side, or the screen when that is narrower. */
  const WIDTH = 720;

  let open = $state(false);
  let chip = $state<HTMLButtonElement>();
  let drop = $state<HTMLElement>();
  let place = $state({ top: 0, left: 0, width: WIDTH });

  const children = $derived(chat.meta?.children ?? []);
  const statuses = $derived(children.map((child) => liveStatus(child)));
  const busy = $derived(statuses.filter((status) => isBusy(status)).length);
  const waiting = $derived(statuses.filter((status) => status === 'waiting').length);

  // Another chat (one of the sub sessions, opened from a card): close.
  $effect(() => {
    chat.id;
    open = false;
  });

  async function toggle() {
    open = !open;
    if (!open) return;
    if (chip) place = placeBelow(chip, WIDTH);
    await tick();
    drop?.focus();
  }

  function close(focusChip = false) {
    open = false;
    if (focusChip) chip?.focus();
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    // The question Delete asks sits over the dropdown: answering it leaves the dropdown open.
    if (!open || app.dialog) return;
    const target = event.target as Node;
    if (!chip?.contains(target) && !drop?.contains(target)) open = false;
  }}
  onkeydown={(event) => {
    if (open && !app.dialog && event.key === 'Escape') close(true);
  }}
  onresize={() => {
    if (open && chip) place = placeBelow(chip, WIDTH);
  }}
/>

{#if children.length && chat.id}
  <button class="chip" class:open bind:this={chip} aria-haspopup="dialog" aria-expanded={open} title={`The sub sessions this chat started: ${childrenSum(children)}`} onclick={toggle}>
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="1.75" y="1.75" width="5.5" height="4.5" rx="1" /><path d="M4.5 6.25v6a1 1 0 0 0 1 1H9M4.5 9h4.5" />
      <rect x="9" y="7" width="5.25" height="3.75" rx="1" /><rect x="9" y="11.5" width="5.25" height="3.25" rx="1" />
    </svg>
    <span class="word">Sub sessions</span>
    {#if waiting}
      <strong class="needs" title={`${waiting} need${waiting === 1 ? 's' : ''} you`}>{waiting}!</strong>
    {:else if busy}
      <span class="pulse" aria-hidden="true"></span>
    {/if}
    <strong>{children.length}</strong>
    <svg class="caret" width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2 3.5 5 6.5l3-3" />
    </svg>
  </button>

  {#if open}
    <div
      class="drop"
      role="dialog"
      aria-label="Sub sessions"
      tabindex="-1"
      bind:this={drop}
      style:top={`${place.top}px`}
      style:left={`${place.left}px`}
      style:width={`${place.width}px`}
      style:max-height={`calc(100dvh - ${place.top + 12}px)`}
    >
      <SubSessionCards onclose={() => close(true)} />
    </div>
  {/if}
{/if}

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-left: 6px;
    padding: 2px 6px 2px 5px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: none;
    color: inherit;
    font-size: 12px;
    vertical-align: middle;
  }

  .chip:hover,
  .chip.open {
    border-color: var(--border-strong);
    background: var(--hover);
    color: var(--text);
  }

  .chip strong {
    color: var(--text);
    font-weight: 700;
  }

  .chip .needs {
    color: var(--attention);
  }

  .caret {
    opacity: 0.7;
    transition: transform 0.12s;
  }

  .chip.open .caret {
    transform: rotate(180deg);
  }

  .pulse {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--presence);
    animation: pulse 1.2s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  /* Fixed in place: the header line it hangs from clips anything that overflows it. */
  .drop {
    position: fixed;
    z-index: 40;
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 80px);
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow);
    font-size: 13.5px;
    white-space: normal;
  }

  .drop:focus {
    outline: none;
  }

  @media (max-width: 600px) {
    .word {
      display: none;
    }
  }

  /* In a narrow pane, two chats side by side: the title needs the room more. */
  :global(.pane.compact) .word {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }

    .caret {
      transition: none;
    }
  }
</style>
