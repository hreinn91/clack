<script lang="ts">
  import SidebarToggle from './SidebarToggle.svelte';

  // The chat window once its last chat is closed: empty until one is picked
  // in the sidebar (or the quick switcher), which then shows here.

  let { onmenu }: { onmenu: () => void } = $props();

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
</script>

<header class="pane-bar">
  <button class="icon-btn menu" aria-label="Open menu" onclick={onmenu}>
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <path d="M3 5.5h14M3 10h14M3 14.5h14" />
    </svg>
  </button>
  <SidebarToggle />
</header>

<div class="empty" role="status">
  <p class="title">No chat open</p>
  <p>Pick one in the sidebar, or press {mac ? '⌘K' : 'Ctrl+K'} to find one.</p>
</div>

<style>
  .empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 24px;
    color: var(--muted);
    font-size: 13px;
    text-align: center;
  }

  .empty p {
    margin: 0;
  }

  .title {
    font-size: 15px;
    font-weight: 700;
  }
</style>
