import { jumped } from './chatScroll';
// Find in a chat: looks for text in the conversation as it is drawn, so what
// is found is what can be read (markdown already formatted, tables, code), and
// marks it with the CSS Custom Highlight API, which colours ranges of text
// without changing the page Svelte manages.

/** One place the text was found. */
export type FindMatch = {
  range: Range;
  /** Inside something folded away (a tool call's details, thinking): opened when it is gone to. */
  folded: boolean;
  /** What it is folded in, for the list: the tool's name, "Thinking" or "Steps". */
  place?: string;
  /** The message it is in, to group the list by. */
  message: Element | null;
  /** The text around it, for the list, on one line. */
  before: string;
  text: string;
  after: string;
};

/**
 * Parts of the thread that are not the conversation: names and times,
 * buttons, icons, spinners. A diagram's text is looked in (it is drawn in a
 * button that zooms it), but not the styles inside its drawing.
 */
const SKIP =
  'style, script, svg:not(figure.diagram svg), button:not(.mention):not(.card):not(.canvas), .gutter, .message > .main > header, .day, .working, [aria-hidden="true"], [data-find-skip]';
/** Elements whose text is its own block: a match never runs from one into the next. A diagram's labels each are one. */
const BLOCK =
  'p, li, td, th, pre, h1, h2, h3, h4, h5, h6, div, summary, blockquote, dt, dd, figcaption, section, article, details, text, foreignObject';
/** Put between blocks in the searched text; nothing typed can match it. */
const BREAK = '\u0000';
/** More than this many matches are not looked for: the search asks to be narrowed instead. */
export const MATCH_LIMIT = 5000;

/** The text of a query as a pattern: literal, with any run of spaces matching any run of white space. */
function pattern(query: string, caseSensitive: boolean): RegExp {
  const source = query
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  return new RegExp(source, caseSensitive ? 'gu' : 'giu');
}

/** Whether a node sits inside a <details>' folded part rather than its summary, which always shows. */
function foldedIn(node: Node, root: Element): HTMLDetailsElement[] {
  const out: HTMLDetailsElement[] = [];
  let details = node.parentElement?.closest('details') ?? null;
  while (details && root.contains(details)) {
    const summary = details.querySelector(':scope > summary');
    if (!summary?.contains(node)) out.push(details);
    details = details.parentElement?.closest('details') ?? null;
  }
  return out;
}

function placeOf(node: Node): string | undefined {
  const element = node.parentElement;
  if (!element) return undefined;
  if (element.closest('figure.diagram')) return 'Diagram';
  const tool = element.closest('details.tool');
  if (tool) return tool.querySelector(':scope > summary .name')?.textContent?.trim() || 'Tool call';
  if (element.closest('details.thinking')) return 'Thinking';
  return 'Steps';
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** Looks for `query` in the conversation under `root`, in the order it reads. */
export function findInChat(root: Element, query: string, caseSensitive: boolean): { matches: FindMatch[]; capped: boolean } {
  if (!query.trim()) return { matches: [], capped: false };
  const skipped = new Map<Element, boolean>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      let skip = skipped.get(parent);
      if (skip === undefined) {
        skip = !!parent.closest(SKIP);
        skipped.set(parent, skip);
      }
      return skip ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });

  // All the text in one string, with a break between blocks, and where each text node starts in it.
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  let block: Element | null = null;
  let previous: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? '';
    if (!value) continue;
    const own = node.parentElement?.closest(BLOCK) ?? null;
    if (own !== block) {
      text += BREAK;
      block = own;
    } else if (
      node.previousSibling?.nodeName === 'BR' ||
      (node.parentElement !== previous && (node.parentElement?.nodeName === 'tspan' || previous?.nodeName === 'tspan'))
    ) {
      // Lines broken with <br>, and a diagram label's words or lines (one <tspan> each), read with a space between.
      text += ' ';
    }
    previous = node.parentElement;
    nodes.push(node as Text);
    starts.push(text.length);
    text += value;
  }

  /** The text node a position in the text is in: the last one starting at or before it (before it, for an end). */
  const at = (index: number, end: boolean) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (end ? starts[mid]! < index : starts[mid]! <= index) low = mid;
      else high = mid - 1;
    }
    return { node: nodes[low]!, offset: index - starts[low]! };
  };

  const matches: FindMatch[] = [];
  const regex = pattern(query, caseSensitive);
  let capped = false;
  for (let found = regex.exec(text); found; found = regex.exec(text)) {
    if (!found[0].length) {
      regex.lastIndex++;
      continue;
    }
    if (matches.length >= MATCH_LIMIT) {
      capped = true;
      break;
    }
    const from = at(found.index, false);
    const to = at(found.index + found[0].length, true);
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    const folded = foldedIn(from.node, root).length > 0;
    const diagram = !!from.node.parentElement?.closest('figure.diagram');
    const before = text.slice(Math.max(0, found.index - 48), found.index);
    const after = text.slice(found.index + found[0].length, found.index + found[0].length + 72);
    matches.push({
      range,
      folded,
      ...(folded || diagram ? { place: placeOf(from.node) } : {}),
      message: from.node.parentElement?.closest('.message') ?? null,
      before: oneLine(before.slice(before.lastIndexOf(BREAK) + 1)).trimStart(),
      text: oneLine(found[0]),
      after: oneLine(after.split(BREAK)[0]!).trimEnd(),
    });
  }
  return { matches, capped };
}

/** Opens what a match is folded in. True when something opened, and so the page is about to change height. */
export function unfold(match: FindMatch, root: Element): boolean {
  let opened = false;
  for (const details of foldedIn(match.range.startContainer, root)) {
    if (!details.open) {
      details.open = true;
      opened = true;
    }
  }
  return opened;
}

/** The source stands in for diagram labels until the picture comes into view. */
function pendingDiagram(match: FindMatch): Element | null {
  return match.range.startContainer.parentElement?.closest('figure.diagram .waiting') ?? null;
}

/** Where a match is on screen; for one still folded away, where the summary it is folded under is. */
export function rectOf(match: FindMatch, root: Element): DOMRect | null {
  const rect = match.range.getBoundingClientRect();
  if (rect.width || rect.height) return rect;
  const outer = foldedIn(match.range.startContainer, root).at(-1);
  const summary = outer?.querySelector(':scope > summary');
  return (summary ?? pendingDiagram(match))?.getBoundingClientRect() ?? null;
}

/**
 * Scrolls a match into sight: first any box it is in that scrolls on its own
 * (a wide code block, a long tool result), then the conversation, which puts
 * it a little above the middle unless it is in sight already. `top` is how
 * much of the conversation's top is covered (by the find bar).
 */
export function reveal(match: FindMatch, scroller: HTMLElement, top: number): void {
  // The person asked for this match: the chat stops following its end and leaves it in sight.
  jumped(scroller);
  const pending = pendingDiagram(match);
  if (pending) {
    pending.scrollIntoView({ block: 'center', behavior: 'instant' });
    return;
  }
  const pad = 24;
  for (let element = match.range.startContainer.parentElement; element && element !== scroller; element = element.parentElement) {
    const rect = match.range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(style.overflowX)) {
      if (rect.left < box.left + pad) element.scrollLeft -= box.left + pad - rect.left;
      else if (rect.right > box.right - pad) element.scrollLeft += rect.right - box.right + pad;
    }
    if (element.scrollHeight > element.clientHeight && /auto|scroll/.test(style.overflowY)) {
      if (rect.top < box.top + pad || rect.bottom > box.bottom - pad) element.scrollTop += rect.top - (box.top + box.height / 2);
    }
  }
  const rect = match.range.getBoundingClientRect();
  if (!rect.width && !rect.height) return;
  const box = scroller.getBoundingClientRect();
  const visibleTop = box.top + top;
  if (rect.top >= visibleTop + 8 && rect.bottom <= box.bottom - 16) return;
  const room = box.bottom - visibleTop;
  scroller.scrollTop += rect.top - (visibleTop + room * 0.35);
}

/** Whether this browser can colour ranges of text (Chrome 105, Safari 17.2, Firefox 140 and later). */
export const canHighlight = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

/** Colours every match, and the current one more strongly. */
export function paint(matches: FindMatch[], current: FindMatch | undefined): void {
  if (!canHighlight) return;
  CSS.highlights.set('chat-find', new Highlight(...matches.filter((match) => match !== current).map((match) => match.range)));
  if (current) CSS.highlights.set('chat-find-current', new Highlight(current.range));
  else CSS.highlights.delete('chat-find-current');
}

export function unpaint(): void {
  if (!canHighlight) return;
  CSS.highlights.delete('chat-find');
  CSS.highlights.delete('chat-find-current');
}
