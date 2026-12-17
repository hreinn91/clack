<script lang="ts" module>
  // Remembered while Clack is open, as a browser's find bar remembers them.
  let lastQuery = '';
  let lastCase = false;
  let lastFolded = false;
  let lastList = false;

  /**
   * The find bar that is open, if any. The page marks matches for one search
   * at a time, so with two chats side by side, opening it in one closes it in the other.
   */
  let openBar: (() => void) | null = null;

</script>

<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { app } from '../lib/state.svelte';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import { canHighlight, findInChat, locateOutputs, MATCH_LIMIT, paint, rectOf, reveal, unfold, unpaint, type FindMatch } from '../lib/chatFind';
  import { getChat } from '../lib/chatContext';
  import { HISTORY_EVENT } from '../lib/chatScroll';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // Find in chat (Cmd/Ctrl+F): a bar over the top of the conversation that
  // marks every match, steps through them, lists them by message, and shows
  // where they are on the scrollbar. Matches in folded tool calls and
  // thinking are left out unless asked for, and opened when gone to.
  let {
    scroller,
    thread,
    paused = false,
  }: { scroller?: HTMLElement; thread?: HTMLElement; paused?: boolean } = $props();

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl+';
  /** Rows the list shows at most; the counter and the arrows still reach every match. */
  const LIST_LIMIT = 500;

  let shown = $state(false);
  let query = $state(lastQuery);
  let caseSensitive = $state(lastCase);
  let withFolded = $state(lastFolded);
  let listOpen = $state(lastList);
  let all = $state.raw<FindMatch[]>([]);
  let capped = $state(false);
  /** The current match, by its place in `matches`; -1 for none. */
  let index = $state(-1);
  let field = $state<HTMLInputElement>();
  let box = $state<HTMLElement>();
  let listBox = $state<HTMLElement>();
  /** Where the matches are along the scrollbar, as fractions of the conversation's height. */
  let marks = $state.raw<{ at: number; index: number }[]>([]);
  let track = $state({ top: 0, height: 0 });

  const matches = $derived(withFolded ? all : all.filter((match) => !match.folded));
  /** Matches left out because they are folded away in tool calls or thinking. */
  const hidden = $derived(all.length - matches.length);
  const current = $derived(index >= 0 ? matches[index] : undefined);

  $effect(() => {
    lastQuery = query;
    lastCase = caseSensitive;
    lastFolded = withFolded;
    lastList = listOpen;
  });

  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  /** How much of the conversation's top the bar (and the list, when open) covers. */
  function covered(): number {
    if (!box || !scroller) return 0;
    return Math.max(0, box.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + 12);
  }

  /** The match to start from: the first one in sight, else the one nearest to what is in sight. */
  function nearest(list: FindMatch[]): number {
    if (!scroller || !thread || !list.length) return list.length ? 0 : -1;
    const view = scroller.getBoundingClientRect();
    const top = view.top + covered();
    const middle = (top + view.bottom) / 2;
    let best = 0;
    let distance = Infinity;
    for (let i = 0; i < list.length; i++) {
      const rect = rectOf(list[i]!, thread);
      if (!rect) continue;
      if (rect.bottom > top && rect.top < view.bottom) return i;
      const away = Math.abs((rect.top + rect.bottom) / 2 - middle);
      if (away < distance) {
        distance = away;
        best = i;
      }
    }
    return best;
  }

  /**
   * Looks again. A new query goes to the match nearest to what is on screen
   * (keeping the current one if it still matches); a look again because the
   * conversation changed keeps the place without scrolling.
   */
  function search(mode: 'new' | 'refresh') {
    if (!thread || !shown) return;
    const before = current;
    const result = findInChat(thread, query, caseSensitive);
    all = result.matches;
    capped = result.capped;
    const list = matches;
    let next = -1;
    if (list.length) {
      if (before) {
        next = list.findIndex(
          (match) => match.range.startContainer === before.range.startContainer && match.range.startOffset === before.range.startOffset,
        );
      }
      if (next < 0 && mode === 'refresh' && index >= 0) next = Math.min(index, list.length - 1);
      if (next < 0 && anchor) {
        const from = anchor;
        next = list.findIndex((match) => {
          try {
            return match.range.compareBoundaryPoints(Range.START_TO_START, from) >= 0;
          } catch {
            return false;
          }
        });
      }
      if (next < 0) next = nearest(list);
    }
    anchor = null;
    index = next;
    if (mode === 'new' && next >= 0) void go(next);
    else {
      paint(matches, current);
      measure();
    }
  }

  let typing: ReturnType<typeof setTimeout> | undefined;
  function soon() {
    clearTimeout(typing);
    typing = setTimeout(() => search('new'), 70);
  }

  /** Goes to a match: opens what it is folded in, scrolls it into sight and marks it as the current one. */
  async function go(target: number) {
    const found = matches;
    if (!found.length || !thread || !scroller) return;
    index = ((target % found.length) + found.length) % found.length;
    const match = found[index]!;
    // Opening a fold makes the page taller; the chat settles its scroll first.
    if (unfold(match, thread)) {
      await frame();
      await frame();
      if (current !== match) return;
      if (match.output) locateOutputs(found);
    }
    paint(found, match);
    reveal(match, scroller, covered());
    measure();
    if (listOpen) {
      await tick();
      listBox?.querySelector('.row.current')?.scrollIntoView({ block: 'nearest' });
    }
  }

  function step(delta: number) {
    if (!matches.length) return;
    void go(index < 0 ? (delta > 0 ? 0 : matches.length - 1) : index + delta);
  }

  /** Where each match is along the scrollbar. Several on the same pixel row are drawn once. */
  function measure() {
    if (!scroller || !thread || !shown || !matches.length) {
      marks = [];
      return;
    }
    track = { top: scroller.offsetTop, height: scroller.clientHeight };
    const view = scroller.getBoundingClientRect();
    const height = Math.max(scroller.scrollHeight, 1);
    const rows = new Set<number>();
    const out: { at: number; index: number }[] = [];
    for (let i = 0; i < matches.length && i < 2000; i++) {
      const rect = rectOf(matches[i]!, thread);
      if (!rect) continue;
      const at = Math.min(1, Math.max(0, (rect.top - view.top + scroller.scrollTop) / height));
      const row = Math.round(at * track.height);
      if (rows.has(row) && i !== index) continue;
      rows.add(row);
      out.push({ at, index: i });
    }
    marks = out;
  }

  /** Where the picked text was, when the bar was opened with it: the search starts there. */
  let anchor: Range | null = null;

  /** The text picked in the conversation, if it is short enough to look for. */
  function picked(): string {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !thread?.contains(selection.anchorNode)) return '';
    const text = selection.toString().trim();
    if (!text || text.length > 120 || text.includes('\n')) return '';
    anchor = selection.getRangeAt(0).cloneRange();
    return text;
  }

  /** Opens the bar (or goes back to it), with the picked text or the last query in it. */
  export async function show() {
    const text = picked();
    scroller?.dispatchEvent(new Event(HISTORY_EVENT));
    const was = shown;
    if (openBar && openBar !== closeHere) openBar();
    openBar = closeHere;
    shown = true;
    if (text) query = text;
    await tick();
    field?.focus();
    field?.select();
    if (!was || text) search('new');
  }

  /** Closes the bar. From the keyboard, the current match is left selected, so it is still in sight. */
  /** This bar, as the one open. */
  const closeHere = () => close();

  function close(select = false) {
    if (openBar === closeHere) openBar = null;
    const match = current;
    clearTimeout(typing);
    shown = false;
    all = [];
    index = -1;
    marks = [];
    unpaint();
    if (select && match?.range.startContainer.isConnected) {
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(match.range.cloneRange());
    }
  }

  function setCase(on: boolean) {
    caseSensitive = on;
    search('new');
    field?.focus();
  }

  /** Lets matches in folded tool calls and thinking in, or leaves them out, staying on the current one if it can. */
  function setFolded(on: boolean) {
    const keep = current;
    withFolded = on;
    const list = matches;
    index = keep ? list.indexOf(keep) : -1;
    if (index < 0 && list.length) void go(nearest(list));
    else {
      paint(list, current);
      measure();
    }
    field?.focus();
  }

  function fieldKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (event.key === 'Enter' && typing) {
        // Enter straight after typing: the search that was waiting runs first.
        clearTimeout(typing);
        typing = undefined;
        search('new');
        if (!event.shiftKey) return;
      }
      step(event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1);
    }
  }

  function windowKey(event: KeyboardEvent) {
    if (!app.authed || paused || chatFiles.open) return;
    if (app.editorBeside && app.editorActive) return;
    if (app.route.name === 'edit' && !(event.target instanceof Element && event.target.closest('#editor-chat'))) return;
    // Two chats side by side: the keys find in the one in use.
    if (app.route.name === 'session' && chat.pane !== app.paneInUse) return;
    const key = event.key.toLowerCase();
    const modKey = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (key === 'f' && modKey && !event.shiftKey && !event.altKey) {
      // Away from a Mac, Ctrl+F in a terminal is the shell's.
      if (!mac && (event.target as HTMLElement | null)?.closest?.('.xterm')) return;
      event.preventDefault();
      void show();
    } else if (shown && ((key === 'g' && modKey && !event.altKey) || event.key === 'F3')) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  }

  /** Esc anywhere in the bar or its list closes it. */
  function boxKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }

  // Another chat: what was found belonged to the one before.
  $effect(() => {
    chat.id;
    untrack(() => {
      if (shown) close();
    });
  });

  // The conversation changes as replies stream in, steps fold and the view is switched: look again, keeping the place.
  $effect(() => {
    const root = thread;
    if (!shown || !root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (query.trim()) search('refresh');
      }, 250);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  });

  // The marks along the scrollbar follow the conversation's height.
  $effect(() => {
    const view = scroller;
    const content = thread;
    if (!shown || !view || !content) return;
    let pending = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => measure());
    });
    observer.observe(view);
    observer.observe(content);
    return () => {
      cancelAnimationFrame(pending);
      observer.disconnect();
    };
  });

  onDestroy(() => {
    clearTimeout(typing);
    unpaint();
  });

  /** The messages the listed matches are in, in order, each with its matches. */
  const groups = $derived.by(() => {
    const out: { message: Element | null; name: string; time: string; rows: { match: FindMatch; i: number }[] }[] = [];
    matches.slice(0, LIST_LIMIT).forEach((match, i) => {
      const last = out.at(-1);
      if (last && last.message === match.message) last.rows.push({ match, i });
      else {
        out.push({
          message: match.message,
          name: match.message?.querySelector('header .name')?.textContent?.trim() || 'Conversation',
          time: match.message?.querySelector('header time')?.textContent?.trim() ?? '',
          rows: [{ match, i }],
        });
      }
    });
    return out;
  });

  const messages = $derived(new Set(matches.map((match) => match.message)).size);

  /** The text before a match in the list: its last few words. */
  function lead(text: string): string {
    if (text.length <= 26) return text;
    const cut = text.slice(-26);
    const space = cut.indexOf(' ');
    return `…${space >= 0 && space < 12 ? cut.slice(space + 1) : cut}`;
  }

  const count = $derived(
    !query.trim() ? '' : !matches.length ? 'No results' : `${index + 1} of ${matches.length}${capped ? '+' : ''}`,
  );
</script>

<svelte:window onkeydown={windowKey} />

{#if shown}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="find" role="search" aria-label="Find in chat" bind:this={box} data-find-skip onkeydown={boxKey}>
    <div class="bar">
      <div class="field" class:none={!!query.trim() && !matches.length}>
        <svg class="glass" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <circle cx="7" cy="7" r="4.75" /><path d="m10.5 10.5 3.5 3.5" />
        </svg>
        <input
          bind:this={field}
          bind:value={query}
          type="text"
          placeholder="Find in chat"
          aria-label="Find in chat"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          oninput={soon}
          onkeydown={fieldKey}
        />
        <span class="count" role="status" aria-live="polite">{count}</span>
        <button class="opt" aria-pressed={caseSensitive} title="Match capitals exactly" onclick={() => setCase(!caseSensitive)}>Aa</button>
        <button
          class="opt folded"
          aria-pressed={withFolded}
          title={withFolded
            ? 'Leave out tool calls and thinking'
            : `Also look in tool calls and thinking${hidden ? ` (${hidden} more ${hidden === 1 ? 'match' : 'matches'})` : ''}`}
          onclick={() => setFolded(!withFolded)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9.6 2.6a3.4 3.4 0 0 0-4.3 4.3L2 10.2a1.3 1.3 0 0 0 1.8 1.8l3.3-3.3a3.4 3.4 0 0 0 4.3-4.3L9.6 6.2 8 6 7.8 4.4z" />
          </svg>
          {#if hidden && !withFolded}<span class="badge">{hidden > 99 ? '99+' : hidden}</span>{/if}
        </button>
      </div>
      <button class="nav" title={`Previous match (${mod}⇧G or ⇧Enter)`} aria-label="Previous match" disabled={!matches.length} onclick={() => step(-1)}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 10 4.5-4.5 4.5 4.5" /></svg>
      </button>
      <button class="nav" title={`Next match (${mod}G or Enter)`} aria-label="Next match" disabled={!matches.length} onclick={() => step(1)}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 6 4.5 4.5 4.5-4.5" /></svg>
      </button>
      <button class="nav" aria-pressed={listOpen} title={listOpen ? 'Hide the list of matches' : 'List every match'} aria-label="List of matches"
        onclick={() => {
          listOpen = !listOpen;
          field?.focus();
          // The list covers more of the conversation: the current match moves out from under it.
          if (listOpen) {
            void tick().then(() => {
              listBox?.querySelector('.row.current')?.scrollIntoView({ block: 'nearest' });
              if (current && scroller) reveal(current, scroller, covered());
              measure();
            });
          }
        }}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M5.5 4h8M5.5 8h8M5.5 12h8" /><path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" stroke-width="2.2" /></svg>
      </button>
      <button class="nav" title="Close (Esc)" aria-label="Close find" onclick={() => close()}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
      </button>
    </div>

    {#if listOpen}
      <div class="list" bind:this={listBox}>
        {#if !query.trim()}
          <p class="note">Type to find text in this conversation.</p>
        {:else if !matches.length}
          <p class="note">
            Nothing found{caseSensitive ? ' with these capitals' : ''}.
            {#if hidden}<button class="link" onclick={() => setFolded(true)}>Look in tool calls and thinking ({hidden})</button>{/if}
          </p>
        {:else}
          <p class="note head">
            {matches.length}{capped ? '+' : ''} {matches.length === 1 ? 'match' : 'matches'} in {messages} {messages === 1 ? 'message' : 'messages'}
            {#if hidden}· <button class="link" onclick={() => setFolded(true)}>{hidden} more in tool calls and thinking</button>{/if}
          </p>
          {#each groups as group, g (g)}
            <div class="group">
              <p class="who"><span class="name">{group.name}</span>{#if group.time}<span class="time">{group.time}</span>{/if}</p>
              {#each group.rows as row (row.i)}
                <button class="row" class:current={row.i === index} aria-current={row.i === index ? 'true' : undefined}
                  onclick={() => {
                    void go(row.i);
                    field?.focus();
                  }}>
                  <span class="snippet">{lead(row.match.before)}<mark>{row.match.text}</mark>{row.match.after}</span>
                  {#if row.match.place}<span class="place">{row.match.place}</span>{/if}
                </button>
              {/each}
            </div>
          {/each}
          {#if matches.length > LIST_LIMIT}
            <p class="note">The first {LIST_LIMIT} are listed; type more to narrow it down. The arrows reach them all.</p>
          {/if}
        {/if}
        {#if capped}<p class="note">Stopped at {MATCH_LIMIT.toLocaleString()} matches.</p>{/if}
      </div>
    {/if}
    {#if !canHighlight && matches.length}
      <p class="note old">This browser cannot colour the matches; the arrows still go to each one.</p>
    {/if}
  </div>

  {#if marks.length}
    <div class="marks" style:top={`${track.top}px`} style:height={`${track.height}px`} aria-hidden="true">
      {#each marks as mark (mark.index)}
        <span class:current={mark.index === index} style:top={`${mark.at * 100}%`}></span>
      {/each}
    </div>
  {/if}
{/if}

<style>
  .find {
    position: absolute;
    top: 8px;
    right: 22px;
    z-index: 6;
    display: flex;
    flex-direction: column;
    width: min(460px, calc(100% - 28px));
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    box-shadow: var(--shadow);
    overflow: hidden;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 5px;
  }

  .field {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 2px;
    height: 30px;
    padding: 0 3px 0 8px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--bg);
  }

  .field:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }

  .field.none {
    border-color: var(--danger);
    box-shadow: 0 0 0 2px var(--danger-soft);
  }

  .glass {
    flex: none;
    color: var(--muted);
  }

  input {
    flex: 1;
    min-width: 60px;
    height: 100%;
    padding: 0 4px;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font: 14px var(--font);
  }

  .count {
    flex: none;
    padding: 0 4px;
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .field.none .count {
    color: var(--danger);
  }

  .opt,
  .nav {
    position: relative;
    display: inline-grid;
    place-items: center;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--muted);
  }

  .opt {
    width: 24px;
    height: 22px;
    font: 700 11.5px var(--mono);
  }

  .nav {
    width: 28px;
    height: 28px;
  }

  .opt:hover,
  .nav:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text);
  }

  .opt[aria-pressed='true'],
  .nav[aria-pressed='true'] {
    background: var(--accent-soft);
    color: var(--text);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .nav:disabled {
    opacity: 0.4;
  }

  .badge {
    position: absolute;
    top: -5px;
    right: -6px;
    min-width: 15px;
    padding: 0 3px;
    border-radius: 999px;
    background: var(--attention);
    color: #1b1406;
    font: 700 9.5px/14px var(--font);
    text-align: center;
  }

  .list {
    max-height: min(360px, 42vh);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 2px 5px 6px;
    border-top: 1px solid var(--border);
  }

  .note {
    margin: 6px 6px 4px;
    color: var(--muted);
    font-size: 12.5px;
  }

  .note.head {
    margin-bottom: 2px;
  }

  .note.old {
    margin: 0 10px 8px;
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--link);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .group + .group {
    margin-top: 4px;
  }

  .who {
    position: sticky;
    top: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 0;
    padding: 6px 6px 3px;
    background: var(--surface);
    font-size: 12px;
  }

  .who .name {
    font-weight: 700;
  }

  .who .time {
    color: var(--muted);
    font-size: 11.5px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text);
    text-align: left;
    font: 13px var(--font);
  }

  .row:hover {
    background: var(--hover);
  }

  .row.current {
    background: var(--accent-soft);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .snippet {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .snippet mark {
    border-radius: 3px;
    padding: 0 1px;
    background: color-mix(in srgb, var(--attention) 45%, transparent);
    color: inherit;
  }

  .row.current .snippet mark {
    background: var(--attention);
    color: #1b1406;
  }

  .place {
    flex: none;
    max-width: 30%;
    overflow: hidden;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--sunken);
    color: var(--muted);
    font-size: 11px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* Where the matches are, along the right edge of the conversation, over its scrollbar. */
  .marks {
    position: absolute;
    right: 0;
    z-index: 5;
    width: 9px;
    pointer-events: none;
  }

  .marks span {
    position: absolute;
    right: 1px;
    width: 7px;
    height: 3px;
    margin-top: -1px;
    border-radius: 2px;
    background: color-mix(in srgb, var(--attention) 75%, transparent);
  }

  .marks span.current {
    right: 0;
    width: 9px;
    height: 4px;
    background: var(--accent);
    box-shadow: 0 0 0 1px var(--bg);
  }

  @media (max-width: 600px) {
    .find {
      top: 6px;
      right: 8px;
      width: calc(100% - 16px);
    }
  }
</style>
