<script lang="ts">
  import { tick } from 'svelte';
  import type { FilePreview } from '../../../shared/protocol';
  import { chatFiles, reference, type LineRange } from '../lib/chatFiles.svelte';
  import { copyText } from '../lib/clipboard';
  import { highlight } from '../lib/diff';
  import type { Hunk } from '../lib/diff';
  import { ago, fileSize, fullDate } from '../lib/format';
  import CopyButton from './CopyButton.svelte';
  import Markdown from './Markdown.svelte';

  // One file from a chat's folder, to read: numbered lines coloured as code,
  // in the same look as the diff view. Markdown can be read rendered, and a
  // picture is shown as one. Nothing here can change the file. Lines can be
  // picked by their numbers, to link to them or mention them in the message.

  let { path }: { path: string } = $props();

  let file = $state.raw<FilePreview | null>(null);
  /** Each line highlighted as code, as HTML (escaped text in spans). */
  let lines = $state.raw<string[]>([]);
  let loading = $state(true);
  let error = $state('');
  /** For Markdown: rendered, or as its source. */
  let rendered = $state(true);
  /** The lines as plain text. */
  let raw = $state.raw<string[]>([]);
  /** The lines picked by their numbers (a click, then shift-click for more), and where the picking began. */
  let picked = $state<LineRange | null>(null);
  let anchor = 0;
  let codeBox = $state<HTMLElement>();
  /** How copying the link went, said on its button for a moment. */
  let linkCopied = $state<'' | 'ok' | 'failed'>('');

  const markdown = $derived(/\.(md|markdown|mdx)$/i.test(path));
  const cut = $derived(path.lastIndexOf('/') + 1);

  /**
   * A link or picture in a Markdown file, as a path from the chat's folder:
   * relative to the file's own folder (or, starting with "/", to the chat's).
   * Undefined for a web address, an anchor, or a path that leads out.
   */
  function resolveFrom(ref: string): string | undefined {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//') || ref.startsWith('#')) return undefined;
    let clean: string;
    try {
      clean = decodeURIComponent(ref.split(/[?#]/)[0] ?? '');
    } catch {
      return undefined;
    }
    if (!clean) return undefined;
    const parts = clean.startsWith('/') ? [] : path.split('/').slice(0, -1);
    for (const part of clean.split('/')) {
      if (part === '..') {
        if (!parts.length) return undefined;
        parts.pop();
      } else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/') || undefined;
  }

  // Resolve pictures and file links against the Markdown file's own folder.
  let renderedBox = $state<HTMLElement>();
  const localLinks = new WeakMap<HTMLAnchorElement, { ref: string; path: string }>();
  $effect(() => {
    const box = renderedBox;
    const shownFile = file;
    if (!box || !shownFile) return;
    for (const img of box.querySelectorAll<HTMLImageElement>('img:not([data-local])')) {
      const at = resolveFrom(img.getAttribute('src') ?? '');
      img.dataset.local = '';
      if (at) img.src = chatFiles.imageUrl(at, shownFile.modified);
    }
    const links = box.querySelectorAll<HTMLAnchorElement>('a[href]');
    if (!links.length) return;
    const files = new Set(chatFiles.list?.files);
    const readmes = new Map<string, string>();
    for (const file of files) {
      if (/\/readme\.md$/i.test(file)) readmes.set(file.toLowerCase(), file);
    }
    for (const link of links) {
      const ref = localLinks.get(link)?.ref ?? link.getAttribute('href')!;
      const at = resolveFrom(ref);
      if (at === undefined) continue;
      const destination = files.has(at) ? at : (readmes.get(`${at.toLowerCase()}/readme.md`) ?? at);
      localLinks.set(link, { ref, path: destination });
      link.href = chatFiles.link(destination);
    }
  });

  /** A link to another file in the folder opens it here, instead of a page that does not exist. */
  function follow(event: MouseEvent) {
    const link = (event.target as Element | null)?.closest?.('a[href]');
    if (!(link instanceof HTMLAnchorElement)) return;
    const local = localLinks.get(link);
    if (local) {
      event.preventDefault();
      chatFiles.selected = local.path;
    } else if (link.getAttribute('href')?.startsWith('#')) {
      event.preventDefault();
    }
  }

  /** The lines of a text, without the empty one after its last line break. */
  function split(text: string): string[] {
    const out = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
    if (out.length > 1 && out.at(-1) === '') out.pop();
    return out;
  }

  // Read again whenever the list is (the agent may have changed the file). The
  // same file unchanged keeps what is shown, and where it is scrolled to.
  let shown = '';
  $effect(() => {
    const at = path;
    void chatFiles.version;
    if (at !== shown) {
      file = null;
      lines = [];
      raw = [];
      rendered = true;
      picked = null;
      shown = at;
    }
    let current = true;
    loading = true;
    error = '';
    (async () => {
      try {
        const next = await chatFiles.read(at);
        if (!current) return;
        const before = file;
        if (before && before.path === next.path && before.modified === next.modified && before.size === next.size) return;
        let html: string[] = [];
        const plain = next.kind === 'text' && next.text ? split(next.text) : [];
        if (plain.length) {
          const hunk: Hunk = { header: '', context: '', lines: plain.map((text, i) => ({ kind: 'context', text, old: i + 1, new: i + 1 })) };
          await highlight([hunk], at);
          html = hunk.lines.map((line) => line.html ?? '');
        }
        if (current) {
          file = next;
          lines = html;
          raw = plain;
          // Lines picked before the file changed may no longer be there.
          if (picked && picked.to > plain.length) picked = null;
        }
      } catch (err) {
        if (current) error = err instanceof Error ? err.message : String(err);
      } finally {
        if (current) loading = false;
      }
    })();
    return () => {
      current = false;
    };
  });

  // Opened at some lines (a link, or a tool call that read or edited them): those are picked and scrolled to.
  $effect(() => {
    const target = chatFiles.target;
    if (!target || target.path !== path || !raw.length) return;
    chatFiles.target = null;
    let range = target.lines ?? null;
    if (!range && target.find) {
      const text = raw.join('\n');
      const find = target.find.replace(/\r\n/g, '\n').replace(/\n+$/, '');
      const at = find ? text.indexOf(find) : -1;
      if (at >= 0) {
        const from = text.slice(0, at).split('\n').length;
        range = { from, to: from + find.split('\n').length - 1 };
      }
    }
    if (!range) return;
    const from = Math.min(range.from, raw.length);
    picked = { from, to: Math.min(Math.max(range.to, from), raw.length) };
    anchor = picked.from;
    rendered = false;
    void scrollTo(picked.from);
  });

  async function scrollTo(line: number) {
    await tick();
    codeBox?.querySelector(`tr[data-n="${line}"]`)?.scrollIntoView({ block: 'center' });
  }

  /** A click on a line's number picks it; shift-click picks up to it; a click on the one picked line lets it go. */
  function pick(event: MouseEvent) {
    const cell = (event.target as Element | null)?.closest?.('td.no');
    const n = Number(cell?.parentElement?.dataset.n);
    if (!n) return;
    if (event.shiftKey && picked) {
      picked = { from: Math.min(anchor, n), to: Math.max(anchor, n) };
      window.getSelection()?.removeAllRanges();
    } else if (picked && picked.from === n && picked.to === n) {
      picked = null;
    } else {
      picked = { from: n, to: n };
      anchor = n;
    }
  }

  const pickedText = $derived(picked ? raw.slice(picked.from - 1, picked.to).join('\n') : '');

  async function copyLink() {
    try {
      await copyText(chatFiles.link(path, picked));
      linkCopied = 'ok';
    } catch {
      linkCopied = 'failed';
    }
    setTimeout(() => (linkCopied = ''), 1600);
  }
</script>

<div class="show">
  <div class="head">
    <div class="file">
      <p class="path" title={path}><span class="dir">{path.slice(0, cut)}</span><strong>{path.slice(cut)}</strong></p>
      <p class="meta">
        {#if file}
          <span>{fileSize(file.size)}</span>
          {#if file.kind === 'text' && lines.length}<span>{lines.length.toLocaleString()} {lines.length === 1 ? 'line' : 'lines'}</span>{/if}
          <span title={fullDate(file.modified)}>Changed {ago(file.modified)}</span>
        {/if}
        {#if loading && file}<span class="spinner small" aria-label="Reading again"></span>{/if}
      </p>
    </div>
    {#if markdown && file?.kind === 'text' && file.text}
      <div class="modes" role="radiogroup" aria-label="How to show it">
        <button role="radio" aria-checked={rendered} class:on={rendered} onclick={() => (rendered = true)}>Preview</button>
        <button role="radio" aria-checked={!rendered} class:on={!rendered} onclick={() => (rendered = false)}>Source</button>
      </div>
    {/if}
    <div class="actions">
      {#if picked}
        <span class="range">
          {picked.from === picked.to ? `Line ${picked.from}` : `Lines ${picked.from}–${picked.to}`}
          <button aria-label="Let the lines go" title="Let the lines go" onclick={() => (picked = null)}>
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </span>
      {/if}
      <button class="act" title={`Mention ${reference(path, picked)} in your message`} onclick={() => chatFiles.mention(path, picked)}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" /><path d="M8 5.5v3M6.5 7h3" /></svg>
        Mention
      </button>
      <button class="act" class:done={linkCopied === 'ok'} class:failed={linkCopied === 'failed'} title={picked ? 'Copy a link to these lines' : 'Copy a link to this file'} onclick={copyLink}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.7.7" /><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.7-.7" /></svg>
        {linkCopied === 'ok' ? 'Copied' : linkCopied === 'failed' ? 'Copy failed' : 'Link'}
      </button>
      {#if file?.kind === 'text' && file.text}
        <CopyButton text={() => (picked ? pickedText : (file?.text ?? ''))} label={picked ? 'Copy these lines' : "Copy the file's text"} size={28} />
      {/if}
    </div>
  </div>

  {#if error}
    <p class="note error" role="alert">{error}</p>
  {:else if !file}
    <p class="note"><span class="spinner"></span> Reading the file…</p>
  {:else if file.kind === 'image'}
    <div class="picture">
      <img src={chatFiles.imageUrl(path, file.modified)} alt={path} />
    </div>
  {:else if file.kind === 'binary'}
    <p class="note">This is not a text file, so there is nothing to show ({fileSize(file.size)}).</p>
  {:else if !file.text}
    <p class="note">This file is empty.</p>
  {:else if markdown && rendered}
    <!-- Links are followed with the keyboard too: Enter on a link is a click. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="rendered" bind:this={renderedBox} onclick={follow}><Markdown text={file.text} /></div>
    {#if file.truncated}<p class="note">Showing the first {fileSize(file.text.length)} of {fileSize(file.size)}.</p>{/if}
  {:else}
    <!-- Focusable so the code can be scrolled with the keyboard. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="code-scroll syntax" tabindex="0" role="region" aria-label={`Contents of ${path}`} bind:this={codeBox}>
      <table>
        <!-- Picking lines is for pointing at them; the keyboard reads the code as text. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <tbody onclick={pick}>
          {#each lines as line, i (i)}
            <tr data-n={i + 1} class:picked={picked !== null && i + 1 >= picked.from && i + 1 <= picked.to}>
              <td class="no" title="Pick this line (shift-click for more)">{i + 1}</td>
              <!-- highlight.js escapes the code; what it adds is only spans with classes. -->
              <td class="text">{@html line}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if file.truncated}<p class="note">Showing the first {fileSize(file.text.length)} of {fileSize(file.size)}. Use the terminal to see the rest.</p>{/if}
    </div>
  {/if}
</div>

<style>
  .show {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
  }

  .file {
    flex: 1 1 200px;
    min-width: 0;
    display: grid;
    gap: 3px;
  }

  .path {
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font: 13.5px var(--mono);
  }

  .dir {
    color: var(--muted);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    margin: 0;
    color: var(--muted);
    font-size: 12.5px;
  }

  .spinner.small {
    width: 11px;
    height: 11px;
  }

  .modes {
    display: flex;
    flex: none;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--sunken);
  }

  .modes button {
    padding: 3px 10px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--muted);
    font-size: 13px;
  }

  .modes button.on {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
  }

  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 16px;
    color: var(--muted);
  }

  .note.error {
    color: var(--danger);
  }

  /* The code in the theme's code colours, as in the diff view. */
  .code-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--code-bg);
    color: var(--code-fg);
    font: 12.5px/1.6 var(--mono);
  }

  .code-scroll:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .code-scroll .note {
    color: var(--code-gutter-text);
  }

  table {
    min-width: 100%;
    border-collapse: collapse;
  }

  td {
    padding: 0;
    vertical-align: top;
  }

  /* Line numbers stay in view while long lines scroll sideways. */
  .no {
    position: sticky;
    left: 0;
    width: 4.6em;
    min-width: 4.6em;
    padding: 0 10px 0 8px;
    background: var(--code-gutter);
    color: var(--code-gutter-text);
    text-align: right;
    user-select: none;
    box-shadow: inset -1px 0 var(--code-hunk);
  }

  .text {
    padding: 0 16px 0 12px;
    white-space: pre;
  }

  .no {
    cursor: pointer;
  }

  .no:hover {
    color: var(--code-fg);
  }

  tr.picked {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  tr.picked .no {
    background: color-mix(in srgb, var(--accent) 30%, var(--code-gutter));
    color: var(--code-fg);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .act {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 9px 0 7px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
  }

  .act:hover {
    border-color: var(--border-strong);
    background: var(--hover);
  }

  .act svg {
    color: var(--muted);
  }

  .act.done {
    border-color: var(--accent);
    color: var(--accent);
  }

  .act.failed {
    border-color: var(--danger);
    color: var(--danger);
  }

  .range {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 4px 0 9px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .range button {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--muted);
  }

  .range button:hover {
    background: var(--hover);
    color: var(--text);
  }

  .rendered {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 18px 24px 32px;
  }

  .rendered > :global(*) {
    max-width: 80ch;
  }

  .picture {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: grid;
    place-items: center;
    padding: 20px;
    /* A checkerboard, so transparent parts of a picture can be told apart. */
    background: repeating-conic-gradient(var(--sunken) 0% 25%, transparent 0% 50%) 50% / 20px 20px;
  }

  .picture img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
</style>
