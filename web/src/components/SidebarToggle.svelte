<script lang="ts">
  import { artifacts } from '../lib/artifacts.svelte';
  import { app } from '../lib/state.svelte';

  // At the start of every page's header: show or hide the sidebar. In a chat
  // whose artifacts are in the sidebar's place (opened from the Artifacts chip
  // in its header), it brings the chats back. On a phone the header's menu
  // button opens the sidebar instead.

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const panelShown = $derived(artifacts.panelOpen && app.route.name === 'session');
  const hidden = $derived(app.sidebarHidden || panelShown);

  function toggle() {
    if (panelShown) {
      // Showing the chats puts the artifacts away.
      artifacts.closePanel();
      app.toggleSidebar(false);
    } else app.toggleSidebar();
  }
</script>

<span class="toggles">
  <button
    class="toggle"
    aria-label={hidden ? 'Show sidebar' : 'Hide sidebar'}
    aria-pressed={!hidden}
    title={`${hidden ? 'Show' : 'Hide'} sidebar (${mac ? '⌘⇧D' : 'Ctrl+Shift+D'})`}
    onclick={toggle}
  >
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
      <path d="M7.5 3.5v13" />
      {#if !hidden}<path d="M3 5.5h4.5v9H3z" fill="currentColor" stroke="none" opacity="0.55" />{/if}
    </svg>
  </button>
  {#if !app.connected && app.route.name !== 'session'}<span class="offline" role="status">Reconnecting…</span>{/if}
</span>

<style>
  .toggles {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 2px;
    margin-left: -6px;
  }

  .toggle {
    position: relative;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--muted);
  }

  .toggle:hover {
    background: var(--hover);
    color: var(--text);
  }

  .offline {
    margin-left: 6px;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
  }

  /* On a phone the header's menu button opens the sidebar. */
  @media (max-width: 820px) {
    .toggles {
      display: none;
    }
  }
</style>
