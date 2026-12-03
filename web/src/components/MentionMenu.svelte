<script lang="ts" module>
  /** The chat folder's files, by chat, for a little while: one @ after another does not ask again. */
  const lists = new Map<string, { files: string[]; at: number }>();
  const FRESH_MS = 30_000;
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import type { ChatFileList } from '../../../shared/protocol';
  import { api } from '../lib/api';
  import { highlight } from '../lib/fuzzy';
  import { insertMention, mentionAt, mentionEntries, suggest, type MentionEntry, type MentionMatch, type MentionQuery } from '../lib/mentions';
  import type { TextField } from '../lib/textField';

  // Typing @ in the message box lists the files and folders of the chat's
  // folder; the arrows and Enter (or a click) put one in the message as @path.
  // Claude Code reads a mentioned file and sends it along with the message.

  let {
    field,
    chatId,
    onpick,
  }: {
    /** The message box: the plain text box or the Markdown editor. */
    field: TextField | undefined;
    chatId: string | null;
    /** The message with the mention in it, and where the cursor goes. */
    onpick: (text: string, caret: number) => void;
  } = $props();

  const id = `mentions-${Math.random().toString(36).slice(2, 8)}`;
  let at = $state<MentionQuery | null>(null);
  let files = $state.raw<string[] | null>(null);
  let failed = $state('');
  let active = $state(0);
  /** An @ that Esc closed the list for: it stays closed until another is typed. */
  let dismissed = $state(-1);

  const entries = $derived(mentionEntries(files ?? []));
  const matches = $derived<MentionMatch[]>(at ? suggest(entries, at.query) : []);
  const open = $derived(!!at && at.start !== dismissed);

  async function load(chat: string) {
    const cached = lists.get(chat);
    if (cached) files = cached.files;
    if (cached && Date.now() - cached.at < FRESH_MS) return;
    try {
      const list = await api<ChatFileList>(`/api/sessions/${chat}/files`);
      lists.set(chat, { files: list.files, at: Date.now() });
      if (chat === chatId) {
        files = list.files;
        failed = '';
      }
    } catch (err) {
      if (chat === chatId) failed = err instanceof Error ? err.message : 'The folder could not be read.';
    }
  }

  /** Where the cursor is now: typing an @ there or not. */
  function look() {
    const box = field;
    const selection = box?.selection();
    if (!box || !selection || selection.start !== selection.end || !box.focused()) {
      at = null;
      return;
    }
    const next = mentionAt(box.value(), selection.start);
    if (next?.start !== at?.start || next?.query !== at?.query) active = 0;
    if (next && next.start !== dismissed) dismissed = -1;
    at = next;
    if (next && chatId) void load(chatId);
  }

  /** The text or the cursor changed in a way the box's own events may not show (the Markdown editor says so). */
  export function refresh() {
    queueMicrotask(look);
  }

  // The list follows the cursor: typing, clicking and moving through the text.
  $effect(() => {
    const box = field?.element;
    if (!box) return;
    const later = () => queueMicrotask(look);
    // Later too: the box loses the focus when it is taken away (switching to or from Markdown), in the middle of an update.
    const away = () => queueMicrotask(() => (at = null));
    for (const name of ['input', 'click', 'keyup', 'focus']) box.addEventListener(name, later);
    box.addEventListener('blur', away);
    return () => {
      for (const name of ['input', 'click', 'keyup', 'focus']) box.removeEventListener(name, later);
      box.removeEventListener('blur', away);
    };
  });

  // Another chat has another folder.
  $effect(() => {
    void chatId;
    files = null;
    failed = '';
    at = null;
  });

  // The message box says it has a list, and which entry is the one Enter would take.
  $effect(() => {
    const box = field?.element;
    if (!box) return;
    box.setAttribute('aria-autocomplete', 'list');
    box.setAttribute('aria-expanded', String(open));
    if (open) box.setAttribute('aria-controls', id);
    else box.removeAttribute('aria-controls');
    if (open && matches[active]) box.setAttribute('aria-activedescendant', `${id}-${active}`);
    else box.removeAttribute('aria-activedescendant');
  });

  async function pick(entry: MentionEntry) {
    const box = field;
    if (!box || !at) return;
    const next = insertMention(box.value(), at, box.selection().start, entry);
    onpick(next.text, next.caret);
    await tick();
    box.select(next.caret);
    look();
  }

  /** Keys meant for the list while it is open. True when the key was used here. */
  export function key(event: KeyboardEvent): boolean {
    if (!open || event.isComposing) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismissed = at!.start;
      return true;
    }
    if (!matches.length) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      return true;
    }
    if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
      event.preventDefault();
      void pick(matches[active]!);
      return true;
    }
    return false;
  }

  /** The name to show, and the folder it is in. */
  function parts(match: MentionMatch): { name: string; dir: string; shift: number } {
    const path = match.folder ? match.path.slice(0, -1) : match.path;
    const cut = path.lastIndexOf('/') + 1;
    return { name: match.path.slice(cut), dir: path.slice(0, cut), shift: cut };
  }
</script>

{#if open}
  <div class="menu" id={id} role="listbox" aria-label="Files and folders to mention">
    {#if failed}
      <p class="note">{failed}</p>
    {:else if !files}
      <p class="note"><span class="spinner"></span> Reading the folder…</p>
    {:else if !matches.length}
      <p class="note">{at?.query ? `Nothing in this folder matches “${at.query}”.` : 'This folder is empty.'}</p>
    {:else}
      {#each matches as match, index (match.path)}
        {@const shown = parts(match)}
        <!-- Clicked with the mouse or a finger; the keyboard uses the arrows and Enter in the message box. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="option"
          id={`${id}-${index}`}
          role="option"
          tabindex="-1"
          aria-selected={index === active}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => void pick(match)}
          onpointermove={() => (active = index)}
        >
          {#if match.folder}
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M1.75 4.25c0-.7.55-1.25 1.25-1.25h3l1.5 1.75H13c.7 0 1.25.55 1.25 1.25v5.75c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" /></svg>
          {:else}
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 1.75h5.5l3.5 3.5v9h-9z" /><path d="M9 1.75v3.5h3.5" /></svg>
          {/if}
          <span class="name">{#each highlight(shown.name, match.positions.filter((p) => p >= shown.shift).map((p) => p - shown.shift)) as run, i (i)}{#if run.hit}<mark>{run.text}</mark>{:else}{run.text}{/if}{/each}</span>
          {#if shown.dir}<span class="dir">{shown.dir}</span>{/if}
        </div>
      {/each}
      <p class="keys" aria-hidden="true">↑↓ to choose · Enter to mention · Esc to close</p>
    {/if}
  </div>
{/if}

<style>
  .menu {
    position: absolute;
    left: 8px;
    bottom: calc(100% + 6px);
    z-index: 30;
    width: min(520px, calc(100% - 16px));
    max-height: 340px;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
    font-size: 13.5px;
  }

  .option {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 4px 8px;
    border-radius: 6px;
    cursor: pointer;
  }

  .option[aria-selected='true'] {
    background: var(--accent-soft);
  }

  .option svg {
    flex: none;
    color: var(--muted);
  }

  .name {
    flex: none;
    max-width: 60%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }

  .dir {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12.5px;
  }

  mark {
    background: none;
    color: var(--accent);
    font-weight: 800;
  }

  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 8px 10px;
    color: var(--muted);
  }

  .keys {
    margin: 4px 0 0;
    padding: 4px 8px 2px;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 11.5px;
  }

  @media (pointer: coarse) {
    .option {
      min-height: 40px;
    }

    .keys {
      display: none;
    }
  }
</style>
