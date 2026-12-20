<script lang="ts">
  import { holdResizing } from './lib/resizing';
  import { onMount } from 'svelte';
  import ChatPanes from './components/ChatPanes.svelte';
  import FilesPane from './components/FilesPane.svelte';
  import { chatFiles } from './lib/chatFiles.svelte';
  import ChatDialogs from './components/ChatDialogs.svelte';
  import BranchPicker from './components/BranchPicker.svelte';
  import RepoPicker from './components/RepoPicker.svelte';
  import Editor from './components/Editor.svelte';
  import WorkspaceDialogs from './components/WorkspaceDialogs.svelte';
  import { editHref, workspace } from './lib/workspace.svelte';
  import Data from './components/Data.svelte';
  import Debug from './components/Debug.svelte';
  import Devices from './components/Devices.svelte';
  import Login from './components/Login.svelte';
  import NewChat from './components/NewChat.svelte';
  import NoChat from './components/NoChat.svelte';
  import NoteDialogs from './components/NoteDialogs.svelte';
  import { libraries } from './lib/notes.svelte';
  import Notes from './components/Notes.svelte';
  import Palette from './components/Palette.svelte';
  import Rail from './components/Rail.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import Theme from './components/Theme.svelte';
  import Stats from './components/Stats.svelte';
  import Artifacts from './components/Artifacts.svelte';
  import Help from './components/Help.svelte';
  import Tools from './components/Tools.svelte';
  import Usage from './components/Usage.svelte';
  import { app, SIDEBAR } from './lib/state.svelte';
  import { artifacts, PANEL } from './lib/artifacts.svelte';
  import { voice } from './lib/voice.svelte';
  import ArtifactPanel from './components/ArtifactPanel.svelte';
  import PlanBrowser from './components/PlanBrowser.svelte';
  import { untrack } from 'svelte';

  /** Width of the rail when it is open; folded, it is a slim strip and the sidebar starts there instead. */
  const RAIL = 70;
  /** The sidebar (or the artifacts in its place), whose left edge is where the rail ends. */
  let panel = $state<HTMLElement>();
  const STEP = 16;

  let dragging = $state(false);
  let windowWidth = $state(window.innerWidth);
  const phoneQuery = matchMedia('(max-width: 820px)');
  let phone = $state(phoneQuery.matches);
  phoneQuery.addEventListener('change', (event) => (phone = event.matches));

  /** Plans and artifacts take the place of the chats sidebar. */
  const panelShown = $derived(artifacts.panelOpen && !!app.sessionId);

  function insertPlan(text: string) {
    const id = artifacts.panelChat;
    const chat = app.chatFor(id);
    if (!id || !chat?.insertPlan) return 'Reopen this chat to insert a plan.';
    const error = chat.insertPlan(id, text);
    if (!error && phone) artifacts.closePanel();
    return error;
  }

  /** The chat Files view covers the chat (and the sidebar beside it). */
  const covered = $derived(chatFiles.open);

  // A link to a file: the Files view opens on it once its chat has opened (on either side).
  $effect(() => {
    const link = app.fileLink;
    if (!link || app.chatFor(link.chat)?.meta?.sessionId !== link.chat) return;
    app.fileLink = null;
    untrack(() => chatFiles.show(link.path, link.lines ? { lines: link.lines } : undefined, link.chat));
  });

  // The Files view belongs to one chat: that chat leaving the screen, or going to a page, closes it.
  $effect(() => {
    if (chatFiles.open && (app.route.name !== 'session' || !app.chatFor(chatFiles.chat))) chatFiles.close();
  });

  // While it is open, the list (and the open file) are read again when the agent may have changed
  // them: after git looked at the folder again, and when a turn ends.
  const filesChat = $derived(app.chatFor(chatFiles.chat));
  const filesWatch = $derived(chatFiles.open ? `${filesChat?.meta?.gitChanges?.checkedAt ?? ''}:${filesChat?.running ?? false}` : '');
  let filesSeen = '';
  $effect(() => {
    const watch = filesWatch;
    if (!watch || !filesSeen || watch === filesSeen) {
      filesSeen = watch;
      return;
    }
    filesSeen = watch;
    const timer = setTimeout(() => void chatFiles.refresh(), 500);
    return () => clearTimeout(timer);
  });

  function showChats() {
    artifacts.closePanel();
    app.toggleSidebar(false);
  }

  // Another chat has artifacts and diagrams of its own: the panel closes unless it was opened for a chat on screen.
  $effect(() => {
    const ids = [app.left.id, app.right.id].flatMap((id) => (id ? [id.toLowerCase()] : []));
    untrack(() => {
      if (artifacts.panelOpen && !ids.includes(artifacts.panelChat ?? '')) artifacts.closePanel();
    });
  });
  let widthBeforeDrag = SIDEBAR.initial;

  function startDrag(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    widthBeforeDrag = app.sidebarWidth;
    // The rail is open or folded to a strip: the sidebar starts wherever it ends. Measured once:
    // it stays put during the drag, and measuring at each step would lay the whole page out again.
    dragLeft = panel?.getBoundingClientRect().left ?? RAIL;
    dragging = true;
  }

  let dragLeft = RAIL;

  // A long chat beside the sidebar is not laid out in full at every step of the drag.
  $effect(() => {
    if (dragging) return holdResizing();
  });

  function drag(event: PointerEvent) {
    if (!dragging) return;
    const left = dragLeft;
    const width = event.clientX - left;
    if (panelShown) {
      artifacts.resize(Math.max(PANEL.min, Math.min(width, windowWidth - left - PANEL.chatRoom)));
      return;
    }
    if (width < SIDEBAR.min / 2) {
      // Pulled well past its narrowest, the sidebar gets out of the way altogether,
      // and comes back later at the width it had before this drag.
      app.resizeSidebar(widthBeforeDrag);
      app.toggleSidebar(true);
    } else {
      app.resizeSidebar(width);
    }
  }

  function gripKey(event: KeyboardEvent) {
    if (panelShown) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        artifacts.resize(artifacts.panelWidth(windowWidth) + (event.key === 'ArrowLeft' ? -STEP : STEP));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        showChats();
      }
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const next = app.sidebarWidth + (event.key === 'ArrowLeft' ? -STEP : STEP);
      if (event.key === 'ArrowLeft' && (app.sidebarHidden || next < SIDEBAR.min)) app.toggleSidebar(true);
      else app.resizeSidebar(app.sidebarHidden ? app.sidebarWidth : next);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      app.toggleSidebar();
    }
  }

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);

  function shortcut(event: KeyboardEvent) {
    if (!app.authed) return;
    const key = event.key.toLowerCase();
    // The same keys a chat app uses for these.
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && key === 'd') {
      event.preventDefault();
      if (chatFiles.open) chatFiles.listHidden = !chatFiles.listHidden;
      else if (panelShown) showChats();
      else app.toggleSidebar();
    } else if (key === 'k' && !event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
      // Away from a Mac this is Ctrl+K, which a shell uses to delete to the end of the line: a terminal keeps it.
      if (!mac && (event.target as HTMLElement | null)?.closest?.('.xterm')) return;
      event.preventDefault();
      app.paletteOpen = !app.paletteOpen;
    } else if (key === 'p' && !event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
      // Find a file by its name, as in an editor. Ctrl+P is a shell's previous command: a terminal keeps it.
      if (!mac && (event.target as HTMLElement | null)?.closest?.('.xterm')) return;
      event.preventDefault();
      app.paletteOpen = false;
      workspace.quickOpen = workspace.quickOpen !== true;
    } else if (key === 'e' && !event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
      // Recent files, as in IntelliJ. Ctrl+E is a shell's end of line: a terminal keeps it.
      if (!mac && (event.target as HTMLElement | null)?.closest?.('.xterm')) return;
      event.preventDefault();
      app.paletteOpen = false;
      workspace.quickOpen = workspace.quickOpen === 'recent' ? false : 'recent';
    } else if (key === 'f' && event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
      // Look for text in every file: Edit mode's search, in the sidebar.
      event.preventDefault();
      workspace.view = 'search';
      app.editorSearch = '';
      app.openEditor(workspace.current ? editHref(workspace.current.path) : '#/edit', app.route.name === 'session' ? 'beside' : 'current');
      if (app.sidebarHidden) app.toggleSidebar(false);
    } else if (event.code === 'Space' && event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
      // Voice input: a tap starts recording and another stops it; held, it records until let go.
      // The chat in use: the one last clicked or typed in, when two are side by side.
      const id = app.chatInUse.id;
      if (!app.voiceEnabled || !id) return;
      if (app.editorBeside && app.editorActive) return;
      if (app.route.name === 'edit' && !(event.target instanceof Element && event.target.closest('#editor-chat'))) return;
      event.preventDefault();
      if (!event.repeat) voice.press(id);
    } else if (key === 'w' && !event.shiftKey && (mac ? event.ctrlKey && !event.metaKey && !event.altKey : event.altKey && !event.ctrlKey && !event.metaKey)) {
      // Closes the chat tab in use. ⌘W (Ctrl+W) closes the browser's own tab, and a page cannot have it: so ⌃W, or Alt+W away from a Mac.
      if (app.route.name !== 'session' || (app.editorBeside && app.editorActive)) return;
      event.preventDefault();
      if (!event.repeat) app.closeTabInUse();
    } else if (key === 's' && !event.shiftKey && !event.altKey && (event.metaKey || event.ctrlKey) && app.editor) {
      // Saving happens by itself; this saves now, wherever the keyboard is in Edit mode.
      event.preventDefault();
      if (workspace.current) void workspace.saveNow(workspace.current.path);
    }
  }

  function editorShortcut(event: KeyboardEvent) {
    if (app.route.name !== 'session' || !app.authed || chatFiles.open || event.key !== 'Enter' || !event.altKey ||
      event.shiftKey || event.isComposing || event.defaultPrevented || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
    if (document.querySelector('[aria-modal="true"]') || (event.target instanceof Element && event.target.closest('.xterm, [role="menu"], [role="dialog"]'))) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) app.toggleEditor();
  }

  onMount(() => void app.init());
  $effect(() => {
    void workspace.focus;
    untrack(() => workspace.resetSearch());
  });

  // Show the tree on entering a review on a phone, never when resizing or restoring a split.
  let previousReview: string | undefined;
  $effect(() => {
    void app.route;
    app.fileLoading;
    app.terminalId;
    const review = app.editor?.git || (app.editor?.changes && !app.editor.changes.file) ? app.editor.target : undefined;
    app.drawerOpen = !!review && review !== previousReview && untrack(() => phone);
    previousReview = review;
  });
</script>

{#snippet sidePanel()}
  {#if artifacts.panel === 'plans' && artifacts.panelChat}
    {#key artifacts.panelChat}
      <PlanBrowser chatId={artifacts.panelChat} oninsert={insertPlan} onclose={() => artifacts.closePanel()} />
    {/key}
  {:else}
    <ArtifactPanel />
  {/if}
{/snippet}

<svelte:window
  onkeydowncapture={editorShortcut}
  onkeydown={shortcut}
  onkeyup={(event) => {
    // Letting go of the voice shortcut. On a Mac, Space's own release may not come while ⌘ is still down, so any of its keys counts.
    if (event.code === 'Space' || event.key === 'Meta' || event.key === 'Control' || event.key === 'Shift') voice.release();
  }}
  onblur={() => voice.release()}
  bind:innerWidth={windowWidth}
/>

{#if app.authed === null}
  <div class="boot"><span class="spinner"></span> Connecting…</div>
{:else if !app.authed}
  <Login />
{:else}
  <div
    class="shell"
    class:dragging
    class:folding={!app.railPinned}
    class:narrow={app.sidebarHidden && !(panelShown && !phone)}
    style:--side-width={`${panelShown && !phone ? artifacts.panelWidth(windowWidth) : app.sidebarHidden ? 0 : app.sidebarWidth}px`}
  >
    <!-- On a wide screen the rail and sidebar are columns of the shell; on a phone they slide in together. -->
    <div class="drawer" class:open={app.drawerOpen}>
      <!-- Folded, the rail is a slim strip at the edge, and comes out over the sidebar when pointed at. -->
      <div class="rail-slot"><Rail /></div>
      <div class="panel" class:away={covered} inert={covered} bind:this={panel}>
        {#if panelShown && !phone}{@render sidePanel()}{:else}<Sidebar />{/if}
      </div>
    </div>
    <!-- The sidebar's right edge: drag it to resize, double-click to go back to the usual width. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="grip"
      class:away={covered}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={0}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={app.sidebarHidden ? 0 : app.sidebarWidth}
      title="Drag to resize. Double-click to reset."
      tabindex="0"
      onpointerdown={startDrag}
      onpointermove={drag}
      onpointerup={() => (dragging = false)}
      onpointercancel={() => (dragging = false)}
      ondblclick={() => (panelShown ? artifacts.resize(Math.round(windowWidth * 0.45)) : app.resizeSidebar(SIDEBAR.initial))}
      onkeydown={gripKey}
    ></div>
    {#if app.drawerOpen}
      <button class="backdrop" aria-label="Close menu" onclick={() => (app.drawerOpen = false)}></button>
    {/if}
    <main class:away={covered} inert={covered}>
      {#if app.route.name === 'session'}
        <ChatPanes onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'empty'}
        <NoChat onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'debug'}
        <Debug onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'data'}
        <Data onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'devices'}
        <Devices onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'theme'}
        <Theme onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'artifacts'}
        <Artifacts onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'stats'}
        <Stats onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'help'}
        <Help onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'notes'}
        {#key app.route.collection}
          <Notes notes={libraries[app.route.collection]} path={app.route.path} onmenu={() => (app.drawerOpen = true)} />
        {/key}
      {:else if app.route.name === 'usage'}
        <Usage onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'tools'}
        <Tools onmenu={() => (app.drawerOpen = true)} />
      {:else if app.route.name === 'edit'}
        <Editor onmenu={() => (app.drawerOpen = true)} />
      {:else}
        <NewChat onmenu={() => (app.drawerOpen = true)} />
      {/if}
    </main>
    {#if chatFiles.open}<FilesPane />{/if}
    <!-- On a phone the artifacts cover the screen; the menu button and the panel's × bring the chat back. -->
    {#if panelShown && phone}<div class="sheet">{@render sidePanel()}</div>{/if}
  </div>
  <ChatDialogs />
  <WorkspaceDialogs />
  <BranchPicker />
  <RepoPicker />
  {#each Object.values(libraries) as library (library.collection)}<NoteDialogs notes={library} />{/each}
  {#if app.paletteOpen}<Palette />{/if}
{/if}

<style>
  .boot {
    height: 100%;
    display: grid;
    grid-auto-flow: column;
    place-content: center;
    align-items: center;
    gap: 10px;
    color: var(--muted);
  }

  .shell {
    display: grid;
    grid-template-columns: 70px var(--side-width) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    height: 100dvh;
    background: linear-gradient(160deg, var(--chrome), var(--chrome-deep) 70%);
    transition: grid-template-columns 0.16s ease;
  }

  /* While dragging, the edge has to keep up with the pointer and nothing should get selected. */
  .shell.dragging {
    transition: none;
    cursor: col-resize;
    user-select: none;
  }

  .drawer {
    display: contents;
  }

  /* Open (pinned), on a phone, or on a screen without a mouse to point with, the rail is just a column. */
  .rail-slot {
    display: contents;
  }

  /*
   * Folded: a 12-pixel strip with a grip in it. Pointing at it (or tabbing
   * into the rail) brings the rail out over the sidebar after a moment's pause,
   * so passing the edge on the way somewhere does not; leaving it folds it
   * back a little after. It stays out while its account menu is open.
   */
  @media (min-width: 821px) and (hover: hover) {
    .shell.folding {
      grid-template-columns: 12px var(--side-width) minmax(0, 1fr);
    }

    .folding .rail-slot {
      display: block;
      grid-column: 1;
      grid-row: 1;
      position: relative;
      z-index: 30;
      min-height: 0;
    }

    .folding .rail-slot::before {
      content: '';
      position: absolute;
      top: 50%;
      left: 4px;
      width: 4px;
      height: 40px;
      margin-top: -20px;
      border-radius: 4px;
      background: var(--chrome-text);
      opacity: 0.28;
      transition: opacity 0.15s;
    }

    .folding .rail-slot:hover::before {
      opacity: 0.6;
    }

    .folding .rail-slot > :global(.rail) {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: 70px;
      border-radius: 0 12px 12px 0;
      background: linear-gradient(160deg, var(--chrome), var(--chrome-deep) 70%);
      transform: translateX(-100%);
      transition: transform 0.16s ease 0.25s, box-shadow 0.16s ease 0.25s;
    }

    .folding .rail-slot:hover > :global(.rail),
    .folding .rail-slot:has(:global(:focus-visible)) > :global(.rail),
    .folding .rail-slot:has(:global(.menu)) > :global(.rail) {
      transform: none;
      box-shadow: 6px 0 24px rgb(0 0 0 / 28%);
      transition: transform 0.16s ease 0.08s, box-shadow 0.16s ease 0.08s;
    }
  }

  @media (min-width: 821px) and (hover: hover) and (prefers-reduced-motion: reduce) {
    .folding .rail-slot > :global(.rail) {
      transition-duration: 0s;
    }
  }

  .panel {
    grid-column: 2;
    grid-row: 1;
    display: grid;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border-top-left-radius: 8px;
    background-color: var(--side);
    background-image: var(--sidebar-photo, none), linear-gradient(180deg, var(--side), var(--side-deep));
    background-size: cover;
    background-position: center;
    /* Fixed, like the page's: the two show one picture between them. (One value for every layer:
       the picture's tint, the picture, and the sidebar's own shading.) */
    background-attachment: var(--photo-attach, scroll);
  }

  /*
   * Scrollbars that always take room (lib/scrollbars.ts): in the sidebar they keep their room, so
   * nothing moves, but show only while it is pointed at or used from the keyboard, as a Mac's do
   * only while scrolling. The colour is inherited by every list inside. WebKit without
   * scrollbar-color (Linux's webview) draws its own instead.
   */
  :global(:root.classic-scrollbars) .panel {
    scrollbar-color: transparent transparent;
  }

  :global(:root.classic-scrollbars) .panel:hover,
  :global(:root.classic-scrollbars) .panel:has(:global(:focus-visible)) {
    scrollbar-color: color-mix(in srgb, var(--chrome-text) 38%, transparent) transparent;
  }

  @supports not (scrollbar-color: auto) {
    :global(:root.classic-scrollbars) .panel :global(::-webkit-scrollbar) {
      width: 12px;
      height: 12px;
      background: transparent;
    }

    :global(:root.classic-scrollbars) .panel :global(::-webkit-scrollbar-thumb) {
      border: 3px solid transparent;
      border-radius: 6px;
      background: transparent padding-box;
    }

    :global(:root.classic-scrollbars) .panel:hover :global(::-webkit-scrollbar-thumb),
    :global(:root.classic-scrollbars) .panel:has(:global(:focus-visible)) :global(::-webkit-scrollbar-thumb) {
      background-color: color-mix(in srgb, var(--chrome-text) 38%, transparent);
    }
  }

  /* Sliding shut clips the sidebar rather than squeezing its text. */
  .panel > :global(.side) {
    min-width: 180px;
  }

  main {
    grid-column: 3;
    grid-row: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background-color: var(--bg);
    /* A background picture from the Theme page, behind every page. */
    background-image: var(--page-photo, none);
    background-size: cover;
    background-position: center;
    background-attachment: var(--photo-attach, scroll);
  }

  .grip {
    grid-column: 3;
    grid-row: 1;
    justify-self: start;
    position: relative;
    z-index: 5;
    width: 9px;
    margin-left: -4px;
    cursor: col-resize;
    touch-action: none;
  }

  .away {
    visibility: hidden;
    pointer-events: none;
  }

  .grip::after {
    content: '';
    position: absolute;
    inset: 0 3px;
    transition: background 0.1s;
  }

  .grip:hover::after,
  .grip:focus-visible::after,
  .dragging .grip::after {
    background: var(--link);
  }

  .grip:focus-visible {
    outline: none;
  }

  @media (min-width: 821px) {
    /* Hidden only once it has slid shut, so it leaves the tab order without vanishing mid-slide. */
    .narrow .panel {
      visibility: hidden;
      transition: visibility 0s 0.16s;
    }

    /* With the sidebar away, the page takes over its rounded corner. */
    .narrow main {
      border-top-left-radius: 8px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .shell {
      transition: none;
    }
  }

  .backdrop {
    display: none;
  }

  .sheet {
    position: fixed;
    inset: 0;
    z-index: 25;
    display: grid;
    background: var(--bg);
  }

  @media (max-width: 820px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr);
    }

    .grip {
      display: none;
    }

    main {
      grid-column: 1;
      grid-row: 1;
    }

    .panel {
      grid-row: auto;
    }

    .drawer {
      display: grid;
      grid-template-columns: 64px minmax(0, 1fr);
      position: fixed;
      inset: 0 auto 0 0;
      z-index: 20;
      width: min(88vw, 340px);
      padding-top: env(safe-area-inset-top);
      background: linear-gradient(160deg, var(--chrome), var(--chrome-deep) 70%);
      transform: translateX(-100%);
      transition: transform 0.2s ease;
      box-shadow: var(--shadow);
    }

    .drawer.open {
      transform: none;
    }

    .backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 10;
      border: 0;
      background: rgb(0 0 0 / 40%);
    }
  }
</style>
