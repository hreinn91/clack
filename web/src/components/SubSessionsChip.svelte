<script lang="ts">
  import { artifacts } from '../lib/artifacts.svelte';
  import { childrenSum, isBusy, liveStatus } from '../lib/children';
  import { app } from '../lib/state.svelte';

  // The Sub sessions chip beside the chat's title, for a chat that started
  // others: how many, whether any is at work or needs you, and the side panel
  // with a card for each (see SubSessionsPanel). Background, beside it, stays
  // for what the agent runs inside this chat.

  const children = $derived(app.meta?.children ?? []);
  const statuses = $derived(children.map((child) => liveStatus(child)));
  const busy = $derived(statuses.filter((status) => isBusy(status)).length);
  const waiting = $derived(statuses.filter((status) => status === 'waiting').length);
  const shown = $derived(artifacts.panelOpen && artifacts.panelView === 'subsessions' && artifacts.panelChat === app.sessionId?.toLowerCase());
</script>

{#if children.length && app.sessionId}
  <button class="chip" class:open={shown} aria-pressed={shown} title={`The sub sessions this chat started, beside it: ${childrenSum(children)}`}
    onclick={() => artifacts.toggleSubSessions(app.sessionId!)}>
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
  </button>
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

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }
  }
</style>
