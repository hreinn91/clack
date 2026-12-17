import DOMPurify from 'dompurify';
import { Marked, marked } from 'marked';
import { linkTitle } from './linkTitles';
import { splitMentions } from './mentions';

// Single line breaks are kept, as they are when Claude Code prints to a terminal.
marked.setOptions({ gfm: true, breaks: true });

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * What people type in the message box: Markdown too, but HTML in it is shown as typed, as
 * the message box shows it (`Array<string>` or a `<div>` pasted is meant to be read).
 */
const typedMarkdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text, block }) => (block ? `<p>${escapeHtml(text.trimEnd()).replaceAll('\n', '<br>')}</p>` : escapeHtml(text)),
  },
});

// Claude's output is untrusted HTML once rendered: sanitize it, and make
// links open in a new tab without handing them a reference to this window.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/** Read an editor link with the same Markdown and URL rules as the rendered preview. */
export function markdownLinkTitle(source: string): string {
  const fragment = DOMPurify.sanitize(marked.parseInline(source, { async: false }), { RETURN_DOM_FRAGMENT: true });
  const link = fragment?.querySelector<HTMLAnchorElement>('a[href]');
  if (!link) return '';
  // The sanitized fragment belongs to an inert document. Resolve against Clack's page.
  return linkTitle(document.importNode(link, false).href, link.getAttribute('title'));
}

/**
 * Texts rendered lately and their HTML, the most recently used last, so a
 * message shown again (another chat and back, a tab, the Steps or Raw view)
 * is not parsed again. The HTML depends on the text alone: link tooltips are
 * added on hover (linkTitles.ts).
 */
const remembered = new Map<string, string>();
/** Characters kept, of the texts and their HTML together. */
let rememberedSize = 0;
const REMEMBER_LIMIT = 4_000_000;

/** Keys the HTML of a typed message apart from the same text in a reply. */
const TYPED = '\u0001typed\u0001';

/**
 * `remember`: keep the result for the next time this exact text is shown.
 * Left off for text that is still changing (a reply arriving, a note being
 * typed), whose in-between versions would only push out the useful ones.
 * `typed`: a message someone sent (see typedMarkdown), whose @mentions of
 * files become buttons (`button.mention`, with the path in `data-mention`).
 */
export function renderMarkdown(source: string, { remember = false, typed = false }: { remember?: boolean; typed?: boolean } = {}): string {
  const key = typed ? TYPED + source : source;
  const known = remembered.get(key);
  if (known !== undefined) {
    remembered.delete(key);
    remembered.set(key, known);
    return known;
  }
  const mentions: { path: string; raw: string }[] = [];
  const parsed = typed ? typedMarkdown.parse(withPlaceholders(source, mentions), { async: false }) : marked.parse(source, { async: false });
  // Sanitized into a fragment, so the copy buttons go in without the HTML being parsed a second time.
  const fragment = DOMPurify.sanitize(parsed, { RETURN_DOM_FRAGMENT: true });
  if (fragment === null) return '';
  addCopyButtons(fragment);
  if (mentions.length) addMentions(fragment, mentions);
  const holder = document.createElement('template');
  holder.content.append(fragment);
  const html = holder.innerHTML;
  if (remember) keep(key, html);
  return html;
}

/** A mention stands in the text as this while Markdown is read, so `_` or `*` in a path is not formatting. */
const PLACEHOLDER = /\uE000(\d+)\uE001/g;

function withPlaceholders(source: string, mentions: { path: string; raw: string }[]): string {
  let at = 0;
  return splitMentions(source)
    .map((part) => {
      if ('text' in part) {
        at += part.text.length;
        return part.text;
      }
      const quoted = `@"${part.mention}"`;
      const raw = source.startsWith(quoted, at) ? quoted : `@${part.mention}`;
      at += raw.length;
      mentions.push({ path: part.mention, raw });
      return `\uE000${mentions.length - 1}\uE001`;
    })
    .join('');
}

/** The mentions back in place: buttons in the text, and as written inside code and links. */
function addMentions(root: DocumentFragment, mentions: { path: string; raw: string }[]): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue?.includes('\uE000')) found.push(node as Text);
  for (const node of found) {
    const text = node.nodeValue ?? '';
    const asWritten = !!node.parentElement?.closest('code, pre, a');
    const pieces: (string | Node)[] = [];
    let last = 0;
    for (const match of text.matchAll(PLACEHOLDER)) {
      const mention = mentions[Number(match[1])];
      if (!mention) continue;
      pieces.push(text.slice(last, match.index));
      last = match.index + match[0].length;
      if (asWritten) {
        pieces.push(mention.raw);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mention';
      button.dataset.mention = mention.path;
      button.title = mention.path.endsWith('/') ? `Show the files in ${mention.path}` : `Open ${mention.path} in Files`;
      button.textContent = `@${mention.path}`;
      pieces.push(button);
    }
    pieces.push(text.slice(last));
    node.replaceWith(...pieces.filter((piece) => piece !== ''));
  }
}

function keep(source: string, html: string): void {
  const size = source.length + html.length;
  if (size > REMEMBER_LIMIT / 20) return;
  remembered.set(source, html);
  rememberedSize += size;
  for (const [text, old] of remembered) {
    if (rememberedSize <= REMEMBER_LIMIT) break;
    remembered.delete(text);
    rememberedSize -= text.length + old.length;
  }
}

const COPY_ICON =
  '<svg class="code-copy-idle" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">' +
  '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-1h-8v8h1" stroke-linejoin="round"/></svg>' +
  '<svg class="code-copy-done" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M3.5 8.5l3 3 6-7"/></svg>';

/**
 * Puts each code block in a box with a copy button in its corner, shown on
 * hover, or on a tap on a touch screen (see codeCopy.ts). The button is added
 * after sanitizing: it is the app's own markup, not the reply's. A ```mermaid
 * block is left alone, as it becomes a diagram with buttons of its own.
 */
function addCopyButtons(root: DocumentFragment): void {
  for (const pre of root.querySelectorAll('pre')) {
    if (!pre.querySelector(':scope > code') || pre.querySelector(':scope > code.language-mermaid')) continue;
    const box = document.createElement('div');
    box.className = 'code-block';
    pre.replaceWith(box);
    box.append(pre);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy';
    button.title = 'Copy code';
    button.setAttribute('aria-label', 'Copy code');
    button.innerHTML = COPY_ICON;
    box.append(button);
  }
}

/**
 * Ticks or unticks the `index`th task ("- [ ] …") in a markdown text, counted
 * as the preview shows them: lines inside fenced code blocks are not tasks.
 */
export function toggleTask(source: string, index: number): string {
  const lines = source.split('\n');
  let fence = '';
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const opens = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opens) {
      if (!fence) fence = opens[1]!;
      else if (opens[1]!.startsWith(fence)) fence = '';
      continue;
    }
    if (fence) continue;
    const task = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(line);
    if (!task) continue;
    if (seen++ === index) {
      lines[i] = `${task[1]}${task[2] === ' ' ? 'x' : ' '}${line.slice(task[1]!.length + 1)}`;
      return lines.join('\n');
    }
  }
  return source;
}
