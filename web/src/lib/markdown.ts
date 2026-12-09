import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { linkTitle } from './linkTitles';

// Single line breaks are kept, as they are when Claude Code prints to a terminal.
marked.setOptions({ gfm: true, breaks: true });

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

export function renderMarkdown(source: string): string {
  // Sanitized into a fragment, so the copy buttons go in without the HTML being parsed a second time.
  const fragment = DOMPurify.sanitize(marked.parse(source, { async: false }), { RETURN_DOM_FRAGMENT: true });
  if (fragment === null) return '';
  addCopyButtons(fragment);
  const holder = document.createElement('template');
  holder.content.append(fragment);
  return holder.innerHTML;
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
