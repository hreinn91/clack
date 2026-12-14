import { marked, type Token } from 'marked';
import { HISTORY_EVENT, jumped } from './chatScroll';
import type { Item } from '../../../shared/protocol';

// The Mermaid diagrams and charts drawn in a chat's replies, for the
// Artifacts panel's overview. Read with the same Markdown reader that draws
// them in the chat, so the list and the chat always agree.

export type ChatDiagram = {
  /** The reply it is in and its place there: "<item id>#<n>". */
  key: string;
  itemId: string;
  /** Which of the reply's diagrams it is, from 0. */
  n: number;
  source: string;
  /** What sort it is, in words: "Flowchart", "Pie chart". */
  kind: string;
  /** The title the diagram gives itself, if any. */
  title?: string;
  ts?: number;
  model?: string;
};

const KINDS: Record<string, string> = {
  flowchart: 'Flowchart',
  graph: 'Flowchart',
  sequencediagram: 'Sequence diagram',
  classdiagram: 'Class diagram',
  statediagram: 'State diagram',
  erdiagram: 'ER diagram',
  gantt: 'Gantt chart',
  pie: 'Pie chart',
  xychart: 'XY chart',
  quadrantchart: 'Quadrant chart',
  journey: 'User journey',
  mindmap: 'Mind map',
  timeline: 'Timeline',
  gitgraph: 'Git graph',
  sankey: 'Sankey chart',
  requirementdiagram: 'Requirement diagram',
  block: 'Block diagram',
  packet: 'Packet diagram',
  architecture: 'Architecture diagram',
  kanban: 'Kanban board',
  radar: 'Radar chart',
  treemap: 'Treemap',
  c4context: 'C4 diagram',
  c4container: 'C4 diagram',
  c4component: 'C4 diagram',
  c4dynamic: 'C4 diagram',
  c4deployment: 'C4 diagram',
};

/** The code without its front matter (--- … ---) and %% comment and settings lines. */
function body(source: string): { lines: string[]; front: string } {
  const text = source.trim();
  const front = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(text);
  const rest = front ? text.slice(front[0].length) : text;
  return { front: front?.[1] ?? '', lines: rest.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('%%')) };
}

/** What sort of diagram Mermaid code draws, in words. */
export function diagramKind(source: string): string {
  const first = body(source).lines[0]?.split(/\s+/)[0] ?? '';
  const word = first.toLowerCase().replace(/-v2$|-beta$/, '');
  return KINDS[word] ?? 'Diagram';
}

/** The title Mermaid code gives its diagram: in its front matter, a `title` line, or its accessible title. */
export function diagramTitle(source: string): string | undefined {
  const { front, lines } = body(source);
  const fromFront = /^\s*title:\s*(.+?)\s*$/m.exec(front)?.[1];
  if (fromFront) return fromFront.replace(/^["']|["']$/g, '');
  for (const line of lines.slice(0, 6)) {
    const titled = /^(?:pie\s+(?:showData\s+)?)?title\s+(.+)$/i.exec(line) ?? /^accTitle\s*:\s*(.+)$/i.exec(line);
    if (titled?.[1]) return titled[1].trim().replace(/^["']|["']$/g, '');
  }
  return undefined;
}

/** A diagram's name to show: its own title, or its kind. */
export function diagramLabel(diagram: Pick<ChatDiagram, 'kind' | 'title'>): string {
  return diagram.title ?? diagram.kind;
}

const cache = new Map<string, string[]>();

/** The ```mermaid blocks in a reply's text, in order (as the chat draws them). */
function mermaidIn(text: string): string[] {
  const known = cache.get(text);
  if (known) return known;
  const out: string[] = [];
  marked.walkTokens(marked.lexer(text), (token: Token) => {
    if (token.type === 'code' && (token.lang ?? '').trim().split(/\s+/)[0] === 'mermaid' && token.text.trim()) out.push(token.text);
  });
  if (cache.size > 500) cache.clear();
  cache.set(text, out);
  return out;
}

/** Every diagram drawn in the conversation's replies, oldest first. */
export function diagramsIn(items: Item[]): ChatDiagram[] {
  const out: ChatDiagram[] = [];
  for (const item of items) {
    if (item.kind !== 'text' || !item.text.includes('mermaid')) continue;
    mermaidIn(item.text).forEach((source, n) => {
      out.push({
        key: `${item.id}#${n}`,
        itemId: item.id,
        n,
        source,
        kind: diagramKind(source),
        ...(diagramTitle(source) ? { title: diagramTitle(source) } : {}),
        ...(item.ts ? { ts: item.ts } : {}),
        ...(item.model ? { model: item.model } : {}),
      });
    });
  }
  return out;
}

/**
 * Brings a diagram into sight in the conversation, opening what it is folded
 * in (a step), and marks it for a moment. False when it is not on the page.
 */
export function showInChat(diagram: ChatDiagram, chatId: string): boolean {
  const pane = document.querySelector(`[data-conversation="${CSS.escape(chatId)}"]`);
  const selector = `[data-item="${CSS.escape(diagram.itemId)}"]`;
  let host = pane?.querySelector(selector);
  if (!host && pane) {
    pane.dispatchEvent(new Event(HISTORY_EVENT));
    host = pane.querySelector(selector);
  }
  const figure = host?.querySelectorAll('figure.diagram')[diagram.n] ?? host;
  if (!figure) return false;
  for (let details = figure.closest('details'); details; details = details.parentElement?.closest('details') ?? null) details.open = true;
  // Asked for: the chat stops following its end, so the diagram stays in sight.
  jumped(figure);
  // Animating across a long conversation would queue every diagram we pass.
  const view = figure.closest('[data-conversation]');
  const far = view && Math.abs(figure.getBoundingClientRect().top - view.getBoundingClientRect().top) > view.clientHeight;
  figure.scrollIntoView({ block: 'center', behavior: far ? 'instant' : 'smooth' });
  // Centre the finished diagram only if the reader is still here.
  if (view && figure.querySelector('.waiting')) {
    const watch = new MutationObserver(() => {
      if (!figure.querySelector('.canvas, .failed')) return;
      watch.disconnect();
      clearTimeout(timeout);
      const box = view.getBoundingClientRect();
      const target = figure.getBoundingClientRect();
      if (target.top < box.bottom && target.bottom > box.top) figure.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    watch.observe(figure, { childList: true, subtree: true });
    const timeout = setTimeout(() => watch.disconnect(), 5000);
  }
  figure.classList.remove('found-here');
  // Restarted, so a second click marks it again.
  void (figure as HTMLElement).offsetWidth;
  figure.classList.add('found-here');
  setTimeout(() => figure.classList.remove('found-here'), 1800);
  return true;
}
