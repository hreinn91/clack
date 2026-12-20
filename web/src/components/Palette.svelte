<script lang="ts">
  import { folderPath, providerName } from '../lib/format';
  import { flatten, libraries, notes, parentOf } from '../lib/notes.svelte';
  import type { ModelAvatar, Provider } from '../../../shared/protocol';
  import { app } from '../lib/state.svelte';
  import Avatar from './Avatar.svelte';
  import Modal from './Modal.svelte';

  // The quick switcher: type a few letters, press Enter, and be in another
  // chat, a new chat, a note, or another page. The open tabs come first.
  // ⌥Enter opens a chat beside the one shown, ⌘Enter (Ctrl+Enter) in a new
  // tab. Opened from the split button or the tabs' +, Enter does that, and
  // only chats (and new ones) are offered.

  /** Where a chat goes: the pane in use (as a click would), a new tab, or beside. */
  type Into = 'go' | 'tab' | 'beside';
  type Entry = {
    id: string; kind: 'chat' | 'new' | 'page' | 'note'; label: string; hint?: string; run: (into: Into) => void;
    /** A chat: the avatar at work in it lately (as its tab shows it), and its agent for when it has none yet. */
    persona?: ModelAvatar; provider?: Provider;
  };

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mode: Into = app.paletteOpen === 'tab' || app.paletteOpen === 'beside' ? app.paletteOpen : 'go';
  const forChats = mode !== 'go';
  const title = mode === 'beside' ? 'Open beside this chat' : mode === 'tab' ? 'Open a chat in a new tab' : 'Go to a chat';

  function openChat(id: string, into: Into) {
    if (into === 'beside') app.openBeside(id);
    else if (into === 'tab') app.openTab(id, false);
    else go(`#/s/${id}`);
  }

  function startChat(folder: string, into: Into) {
    void app.newSession(folder, into === 'go' ? undefined : into);
  }

  $effect(() => {
    for (const library of Object.values(libraries)) if (!library.loaded) void library.load();
  });

  let query = $state('');
  let at = $state(0);
  let list = $state<HTMLElement>();

  const PAGES: { label: string; hash: string }[] = [
    { label: 'Notes', hash: '#/notes' },
    { label: 'Prompt library', hash: '#/prompts' },
    { label: 'Artifacts', hash: '#/artifacts' },
    { label: 'Usage and limits', hash: '#/usage' },
    { label: 'Stats', hash: '#/stats' },
    { label: 'Tools, skills and MCP servers', hash: '#/tools' },
    { label: 'Logs', hash: '#/debug/log' },
    { label: 'Data and terminals', hash: '#/data' },
    { label: 'Theme', hash: '#/theme' },
  ];

  function go(hash: string) {
    location.hash = hash;
  }

  const slug = $derived(folderPath(query));

  const entries = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
    const out: Entry[] = [];

    const editorLabel = app.editorBeside ? 'Close editor' : 'Open editor on left';
    if (mode === 'beside' && matches(editorLabel + ' files edit mode')) {
      out.push({ id: 'editor', kind: 'page', label: editorLabel,
        hint: mac ? '⌘⌥Enter' : 'Ctrl+Alt+Enter', run: () => app.toggleEditor() });
    }
    if (!words.length) {
      out.push({
        id: 'new',
        kind: 'new',
        label: mode === 'beside' ? 'New chat beside…' : mode === 'tab' ? 'New chat in a new tab…' : 'New chat…',
        hint: 'Choose a folder',
        run: (into) => {
          if (into === 'beside') app.openBeside('new');
          else {
            app.newChatInto = into === 'tab' ? 'tab' : null;
            go('#/new');
          }
        },
      });
    }

    // The open tabs first, then the other chats in use, most recent at the top; archived ones only when looked for.
    const tabs = new Set(app.panes.ids);
    const sessions = [...app.sessions].sort((a, b) => Number(tabs.has(b.sessionId)) - Number(tabs.has(a.sessionId)) || (tabs.has(a.sessionId) ? app.panes.ids.indexOf(a.sessionId) - app.panes.ids.indexOf(b.sessionId) : 0));
    for (const session of sessions) {
      if (session.archived ? !words.length || !matches(`${session.title} ${session.folder}`) : !matches(`${session.title} ${session.folder}`)) continue;
      const shown = session.sessionId === app.left.id || session.sessionId === app.right.id;
      out.push({
        id: session.sessionId,
        kind: 'chat',
        label: session.title,
        hint: `${tabs.has(session.sessionId) ? (shown ? 'On screen · ' : 'Open tab · ') : ''}${session.folder} · ${providerName(session.provider)}${session.archived ? ' · archived' : ''}`,
        run: (into) => openChat(session.sessionId, into),
        // An open chat knows its latest avatar before the list of chats is read again.
        persona: app.chatFor(session.sessionId)?.persona ?? session.persona,
        provider: session.provider,
      });
    }

    if (forChats) {
      // A few folders to start a new chat in, and any typed.
      const folders = words.length ? app.pickableFolders.filter((folder) => matches(folder.name) && folder.name !== slug) : app.pickableFolders.slice(0, 4);
      for (const folder of folders) out.push({ id: `folder:${folder.name}`, kind: 'new', label: `New chat in ${folder.name}`, hint: 'Existing folder', run: (into) => startChat(folder.name, into) });
      if (words.length && slug) {
        const known = app.folders.some((folder) => folder.name === slug);
        out.push({ id: 'create', kind: 'new', label: `New chat in ${slug}`, hint: known ? 'Existing folder' : 'New folder', run: (into) => startChat(slug, into) });
      }
    } else if (words.length) {
      for (const library of Object.values(libraries)) {
        for (const { node } of flatten(library.tree)) {
          if (!matches(node.path)) continue;
          const parent = parentOf(node.path);
          out.push({ id: `${library.collection}:${node.path}`, kind: 'note', label: node.title,
            hint: parent ? `${library.label} / ${parent.split('/').join(' / ')}` : library.label, run: () => go(library.href(node.path)) });
        }
      }
      for (const folder of app.pickableFolders) {
        if (!matches(folder.name) || folder.name === slug) continue;
        out.push({ id: `folder:${folder.name}`, kind: 'new', label: `New chat in ${folder.name}`, hint: 'Existing folder', run: (into) => startChat(folder.name, into) });
      }
      if (slug) {
        const known = app.folders.some((folder) => folder.name === slug);
        out.push({ id: 'create', kind: 'new', label: `New chat in ${slug}`, hint: known ? 'Existing folder' : 'New folder', run: (into) => startChat(slug, into) });
      }
      const title = query.trim();
      if (title && !title.includes('/')) out.push({ id: 'note-create', kind: 'new', label: `New note “${title}”`, hint: 'Note', run: () => void notes.create('', title) });
      for (const page of PAGES) {
        if (matches(page.label)) out.push({ id: page.hash, kind: 'page', label: page.label, hint: 'Page', run: () => go(page.hash) });
      }
    } else {
      for (const page of PAGES) out.push({ id: page.hash, kind: 'page', label: page.label, hint: 'Page', run: () => go(page.hash) });
    }
    return out.slice(0, 60);
  });

  // A new search starts again from the best match.
  $effect(() => {
    query;
    at = 0;
  });

  $effect(() => {
    list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });

  function close() {
    app.paletteOpen = false;
  }

  /** ⌥ opens it beside, ⌘ (Ctrl) in a new tab; plain, as the palette was opened for. */
  function intoFor(event: KeyboardEvent | MouseEvent): Into {
    if (event.altKey) return 'beside';
    if (mac ? event.metaKey : event.ctrlKey) return 'tab';
    return mode;
  }

  function choose(entry: Entry | undefined, into: Into = mode) {
    if (!entry) return;
    close();
    // Pages and notes open as usual, whatever was held.
    entry.run(entry.kind === 'chat' || entry.kind === 'new' ? into : 'go');
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (entries.length) at = (at + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      choose(entries[at], intoFor(event));
    }
  }
</script>

<Modal {title} onclose={close} top width={620}>
  <label class="field">
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.2 13.2 17 17" />
    </svg>
    <input
      type="text"
      placeholder={forChats ? `${title}, or name a folder to start one in` : 'Go to a chat, or name a folder to start one in'}
      aria-label={forChats ? `${title}, or name a folder to start one in` : 'Go to a chat, or name a folder to start one in'}
      role="combobox"
      aria-expanded="true"
      aria-controls="palette-list"
      aria-activedescendant={entries[at] ? `palette-${at}` : undefined}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      bind:value={query}
      {onkeydown}
    />
  </label>

  <ul id="palette-list" role="listbox" bind:this={list}>
    {#each entries as entry, index (entry.id)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id={`palette-${index}`} role="option" aria-selected={index === at} onpointermove={() => (at = index)} onclick={(event) => choose(entry, intoFor(event))}>
        {#if entry.kind === 'chat'}
          <!-- The chat's latest avatar, or its agent's mark before it has one. -->
          <span class="avatar"><Avatar kind="model" label={entry.persona?.name ?? entry.label} provider={entry.provider} portrait={entry.persona?.portrait} size={24} /></span>
        {:else}
        <span class="icon" aria-hidden="true">
          {#if entry.kind === 'note'}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"><path d="M4 1.75h5l3.25 3.25v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" /><path d="M5.5 8h5M5.5 10.5h3.5" /></svg>
          {:else if entry.kind === 'new'}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
          {:else}
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
          {/if}
        </span>
        {/if}
        <span class="label">{entry.label}</span>
        {#if entry.hint}<span class="hint">{entry.hint}</span>{/if}
      </li>
    {:else}
      <li class="none">Nothing matches.</li>
    {/each}
  </ul>

  <p class="keys">
    <kbd>↑</kbd><kbd>↓</kbd> to move <kbd>↵</kbd> to open
    {#if mode !== 'beside'}<kbd>{mac ? '⌥' : 'Alt'}↵</kbd> beside{/if}
    {#if mode !== 'tab'}<kbd>{mac ? '⌘' : 'Ctrl'}↵</kbd> in a new tab{/if}
    <kbd>esc</kbd> to close
  </p>
</Modal>

<style>
  .field {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 16px;
    border-bottom: 1px solid var(--border);
    color: var(--muted);
  }

  input {
    flex: 1;
    min-width: 0;
    height: 52px;
    padding: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font-size: 17px;
  }

  ul {
    min-height: 0;
    max-height: min(52vh, 440px);
    margin: 0;
    padding: 6px;
    overflow-y: auto;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
    padding: 4px 10px;
    border-radius: 6px;
    cursor: pointer;
  }

  li[aria-selected='true'] {
    background: var(--accent);
    color: var(--accent-ink);
  }

  .icon {
    display: grid;
    flex: none;
    width: 24px;
    place-items: center;
    opacity: 0.75;
  }

  .avatar {
    display: grid;
    flex: none;
    --portrait-size: 24px;
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .hint {
    flex: none;
    max-width: 45%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 12.5px;
    opacity: 0.7;
  }

  .none {
    color: var(--muted);
    cursor: default;
  }

  .keys {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0;
    padding: 8px 16px;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12.5px;
  }

  kbd {
    min-width: 20px;
    padding: 0 5px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--sunken);
    font: 11.5px var(--font);
    text-align: center;
  }

  kbd:not(:first-child):not(kbd + kbd) {
    margin-left: 10px;
  }
</style>
