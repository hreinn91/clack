<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { api } from '../lib/api';
  import { chatsForFile, relativeChatFile } from '../lib/editorChats';
  import { holdResizing } from '../lib/resizing';
  import { app } from '../lib/state.svelte';
  import { baseName, parentOf, workspace } from '../lib/workspace.svelte';
  import Chat from './Chat.svelte';

  let { path, open, onclose }: { path?: string; open: boolean; onclose: () => void } = $props();
  const root = $derived(path ? workspace.rootOf(path) : undefined);
  const parent = $derived(path && parentOf(path));
  const canCreate = $derived(root && parent && !(root.sessions && root.path === parent)
    && !parent.slice(root.path.length).split('/').some(part => part.startsWith('.')));
  const sessions = $derived(app.emptyChat ? [app.emptyChat, ...app.sessions] : app.sessions);
  const candidates = $derived(path && root
    ? chatsForFile(path, root.path, sessions, folder => workspace.pathOfFolder(folder), app.recentChats) : []);
  const current = $derived(app.currentChat);
  const cwd = $derived(app.meta?.cwd ?? (current && workspace.pathOfFolder(current.folder)) ?? undefined);
  const outside = $derived(path && cwd && !relativeChatFile(path, cwd));
  let creating = $state(false);
  let error = $state('');
  let generation = 0;
  onDestroy(() => { generation++; app.setEditorChat(null); });
  let height = $state(42);
  let expanded = $state(false);
  let panel = $state<HTMLElement>();
  let dragging = false;
  let createButton = $state<HTMLButtonElement>();

  $effect(() => {
    if (!open) {
      generation++;
      expanded = false;
      error = '';
      return;
    }
    if (!app.editorChatId && app.sessionsLoaded && root && !creating) {
      const id = candidates[0]?.sessionId ?? null;
      if (id) untrack(() => app.setEditorChat(id));
    }
  });

  $effect(() => {
    if (open && createButton) createButton.focus();
  });

  async function create() {
    if (creating || !parent || !canCreate) return;
    const folder = parent;
    const request = ++generation;
    creating = true;
    error = '';
    try {
      const { sessionId } = await api<{ sessionId: string }>('/api/sessions', { folder, existingFolder: true });
      if (request !== generation || !open || app.route.name !== 'edit' || parent !== folder) return;
      app.setEditorChat(sessionId);
    } catch (err) {
      if (request === generation) error = err instanceof Error ? err.message : String(err);
    } finally { creating = false; }
  }

  function switchChat(id: string | null) {
    generation++;
    error = '';
    app.setEditorChat(id);
  }

  function setHeight(percent: number) {
    height = Math.min(78, Math.max(25, percent));
  }

  /**
   * The space the chat shares with the file, and where the chat ends (the history panel may be under it),
   * measured as a drag starts: measuring at each step would lay the page out again.
   */
  let bounds: { height: number; bottom: number } | undefined;
  /** Ends the page's resizing (lib/resizing.ts) when the drag does. */
  let releaseResizing: (() => void) | undefined;
  onDestroy(() => releaseResizing?.());

  function resize(event: PointerEvent) {
    if (dragging && bounds) setHeight(100 * (bounds.bottom - event.clientY) / bounds.height);
  }
</script>

{#if open}
  <section id="editor-chat" class:expanded bind:this={panel} style:--chat-height={height + '%'} aria-label="Editor chat">
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="grip" role="separator" aria-label="Chat panel height" aria-orientation="horizontal"
      aria-valuenow={Math.round(height)} aria-valuemin={25} aria-valuemax={78} tabindex="0"
      title="Drag to resize chat" onpointerdown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const space = panel?.parentElement?.getBoundingClientRect();
        bounds = space && panel ? { height: space.height, bottom: panel.getBoundingClientRect().bottom } : undefined;
        dragging = true;
        releaseResizing = holdResizing();
      }} onpointermove={resize} onlostpointercapture={() => {
        dragging = false;
        releaseResizing?.();
      }}
      onkeydown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        setHeight(height + (event.key === 'ArrowUp' ? 5 : -5));
      }}></div>
    <div class="bar">
      {#if app.editorChatId}
        <select aria-label="Choose editor conversation" value={app.editorChatId} disabled={creating}
          onchange={event => {
            const id = event.currentTarget.value;
            event.currentTarget.value = app.editorChatId ?? '';
            if (id === 'new') void create(); else switchChat(id);
          }}>
          {#if !candidates.some(chat => chat.sessionId === app.editorChatId)}
            <option value={app.editorChatId}>{current?.title ?? 'New chat'}</option>
          {/if}
          {#each candidates as chat (chat.sessionId)}
            <option value={chat.sessionId}>{chat.title}{chat.sessionId !== app.editorChatId ? ' · ' + chat.folder : ''}</option>
          {/each}
          {#if canCreate}<option value="new">＋ Start a new chat in {baseName(parent!)}</option>{/if}
        </select>
        {#if cwd}<span class="folder" title={cwd}>{workspace.shown(cwd)}</span>{/if}
      {:else}<strong>Chat</strong>{/if}
      <span class="spacer"></span>
      <button class="expand" aria-pressed={expanded} onclick={() => expanded = !expanded}>{expanded ? 'Shrink' : 'Expand'}</button>
      <button class="hide" aria-label="Hide chat and return to file" title="Hide chat and return to file" onclick={onclose}>⌄ <span>Hide chat</span></button>
    </div>
    {#if outside}
      <div class="notice">This file is outside the chat’s folder.
        <button onclick={() => switchChat(candidates[0]?.sessionId ?? null)}>Switch chat for this file</button>
      </div>
    {/if}
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    {#if app.editorChatId}
      {#key app.editorChatId}<Chat embedded editorFile={path} />{/key}
    {:else}
      <div class="empty">
        {#if !workspace.rootsLoaded || !app.sessionsLoaded}
          {#if workspace.error || app.error}<p role="alert">{workspace.error || app.error}</p>
            <button class="btn" onclick={() => { void workspace.loadRoots(); void app.loadSessions(); }}>Try again</button>
          {:else}<p role="status">Finding chats…</p>{/if}
        {:else if canCreate}
          <p>Start a conversation in <strong title={parent}>{workspace.shown(parent!)}</strong>.</p>
          <button class="btn primary" bind:this={createButton} disabled={creating} onclick={create}>{creating ? 'Starting…' : 'Start a new chat here'}</button>
        {:else}<p>Open a file in a chat folder to start a conversation.</p>{/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  section { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0;
    height: clamp(min(235px, 60%), var(--chat-height), 80%); flex: none; border-top: 1px solid var(--border-strong); }
  .grip { position: absolute; top: -5px; inset-inline: 0; height: 9px; cursor: ns-resize; touch-action: none; z-index: 2; }
  .grip:hover, .grip:focus-visible { background: var(--accent-soft); }
  .bar, .notice { display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: var(--surface); font-size: 13px; }
  .bar { border-bottom: 1px solid var(--border); }
  select, .bar button, .notice button { min-width: 0; border: 1px solid var(--border); border-radius: 5px;
    padding: 3px 7px; color: var(--text); background: var(--surface); font: inherit; }
  select { max-width: 55%; text-overflow: ellipsis; font-weight: 600; }
  .folder { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--muted); }
  .bar button, .notice button { flex: none; }
  .spacer { flex: 1; }
  .notice { margin: 0; flex-wrap: wrap; background: var(--accent-soft); }
  .empty { margin: auto; padding: 14px; text-align: center; }
  .empty p { margin: 0 0 8px; overflow-wrap: anywhere; }
  .expand { display: none; }
  @media (max-width: 700px) {
    section { height: 55%; background: var(--bg); }
    section.expanded { height: min(88%, calc(100% - 115px)); }
    .expand { display: inline-block; }
    .grip { display: none; }
    .bar { flex-wrap: wrap; gap: 4px; }
    .folder { order: 1; width: 100%; font-size: 11px; }
  }
</style>
