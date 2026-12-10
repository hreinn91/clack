<script lang="ts">
  import { tick } from 'svelte';
  import { childrenSum, isBusy, liveStatus } from '../lib/children';
  import { placeBelow } from '../lib/popover';
  import { app } from '../lib/state.svelte';
  import ChildList from './ChildList.svelte';

  // The Child chats chip beside the chat's title, for a chat that started
  // others, and the list it opens: each child chat with how it stands and
  // what it reported, with Open and Stop, and Stop all. (Background, beside it,
  // stays for what the agent runs inside this chat.)

  const children = $derived(app.meta?.children ?? []);
  const statuses = $derived(children.map((child) => liveStatus(child)));
  const busy = $derived(statuses.filter((status) => isBusy(status)).length);
  const waiting = $derived(statuses.filter((status) => status === 'waiting').length);
  const sum = $derived(childrenSum(children));

  let open = $state(false);
  let chip = $state<HTMLButtonElement>();
  let card = $state<HTMLElement>();
  let place = $state({ top: 0, left: 0, width: 460 });
  let stoppingAll = $state(false);

  // Another chat: close.
  $effect(() => {
    app.sessionId;
    open = false;
    stoppingAll = false;
  });

  async function toggle() {
    open = !open;
    if (!open) return;
    if (chip) place = placeBelow(chip, 460);
    await tick();
    card?.focus();
  }

  async function stopAll() {
    if (!app.sessionId) return;
    stoppingAll = true;
    await app.stopChildren(app.sessionId);
    stoppingAll = false;
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    const target = event.target as Node;
    if (open && !chip?.contains(target) && !card?.contains(target)) open = false;
  }}
  onkeydown={(event) => {
    if (open && event.key === 'Escape') {
      open = false;
      chip?.focus();
    }
  }}
  onresize={() => {
    if (open && chip) place = placeBelow(chip, 460);
  }}
/>

{#if children.length}
  <button class="chip" class:open class:busy={busy > 0} bind:this={chip} aria-haspopup="dialog" aria-expanded={open}
    title={`The chats this chat started: ${sum}`} onclick={toggle}>
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="1.75" y="1.75" width="5.5" height="4.5" rx="1" /><path d="M4.5 6.25v6a1 1 0 0 0 1 1H9M4.5 9h4.5" />
      <rect x="9" y="7" width="5.25" height="3.75" rx="1" /><rect x="9" y="11.5" width="5.25" height="3.25" rx="1" />
    </svg>
    <span class="word">Child chats</span>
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
{/if}

{#if open}
  <div class="card" role="dialog" aria-label="Child chats" tabindex="-1" bind:this={card}
    style:top={`${place.top}px`} style:left={`${place.left}px`} style:width={`${place.width}px`}>
    <header>
      <div>
        <h2>Child chats</h2>
        <p>{sum}. Each works on its own in its folder and reports back to this chat; open one to read along or step in.</p>
      </div>
      {#if busy}
        <button class="stop-all" disabled={stoppingAll} onclick={stopAll}>{stoppingAll ? 'Stopping…' : 'Stop all'}</button>
      {/if}
    </header>
    <ChildList {children} parentId={app.sessionId ?? ''} />
  </div>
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

  .card {
    position: fixed;
    z-index: 40;
    display: grid;
    gap: 12px;
    max-height: calc(100dvh - 80px);
    overflow-y: auto;
    padding: 14px 16px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
    font-size: 13.5px;
    white-space: normal;
  }

  .card:focus {
    outline: none;
  }

  header {
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }

  header div {
    flex: 1;
    display: grid;
    gap: 2px;
  }

  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 900;
  }

  header p {
    margin: 0;
    color: var(--muted);
    font-size: 13px;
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

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }
  }
</style>
