import { Chunk, diff } from '@codemirror/merge';
import { EditorState, Prec, StateEffect, StateField, Text, type TransactionSpec } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, gutter, keymap, showTooltip, type Tooltip, type ViewUpdate } from '@codemirror/view';
import { copyText } from './clipboard.ts';

type Kind = 'added' | 'modified' | 'deleted' | 'deletedAfter';
type Span = { first: number; last: number; kind: Kind };
const limits = { scanLimit: 500, timeout: 50 };

// CodeMirror includes an empty cursor line after a final newline. Git doesn't.
function lineCount(doc: Text) {
  return doc.lines - (doc.line(doc.lines).length ? 0 : 1);
}

function lineAt(doc: Text, pos: number) {
  return pos > doc.length ? lineCount(doc) + 1 : doc.lineAt(pos).number;
}

/** One range per run, even for an entire newly added file. */
function spans(base: Text, doc: Text, chunks: readonly Chunk[]): Span[] {
  const result: Span[] = [];
  if (!base.length) return doc.length ? [{ first: 1, last: lineCount(doc), kind: 'added' }] : [];
  function mark(b: number, endB: number, replaced: number) {
    const added = Math.min(b + replaced, endB);
    if (b < added) result.push({ first: b, last: added - 1, kind: 'modified' });
    if (added < endB) result.push({ first: added, last: endB - 1, kind: 'added' });
    if (replaced > endB - b) {
      const row = Math.min(endB, doc.lines);
      result.push({ first: row, last: row, kind: endB > doc.lines ? 'deletedAfter' : 'deleted' });
    }
  }
  for (const chunk of chunks) {
    const a = lineAt(base, chunk.fromA), b = lineAt(doc, chunk.fromB);
    const endA = lineAt(base, chunk.toA), endB = lineAt(doc, chunk.toB);
    const size = endA - a + endB - b;
    if (a === endA || b === endB || size <= 2 || size > 2000) {
      mark(b, endB, endA - a);
      continue;
    }
    // Merge chunks can include unchanged short lines and the line just
    // before an edit at EOF. Refine mixed chunks with one token per line.
    const tokens = new Map<string, number>();
    function encode(text: Text, start: number, end: number) {
      let encoded = '';
      for (let i = start; i < end; i++) {
        const line = text.line(i).text;
        if (!tokens.has(line)) tokens.set(line, tokens.size);
        encoded += String.fromCharCode(tokens.get(line)!);
      }
      return encoded;
    }
    for (const part of diff(encode(base, a, endA), encode(doc, b, endB), limits)) {
      mark(b + part.fromB, b + part.toB, part.toA - part.fromA);
    }
  }
  return result;
}

export type GitLines = { base: Text; chunks: readonly Chunk[]; lines: Span[] };

export function gitLines(original: string) {
  return StateField.define<GitLines>({
    create(state) {
      const doc = state.doc;
      const base = original === state.sliceDoc() ? doc : Text.of(original.split(/\r?\n/));
      const chunks = base === doc || !base.length ? [] : Chunk.build(base, doc, limits);
      return { base, chunks, lines: spans(base, doc, chunks) };
    },
    update(value, tr) {
      if (!tr.docChanged) return value;
      const { base } = value;
      const chunks = base.length ? Chunk.updateB(value.chunks, base, tr.newDoc, tr.changes, limits) : [];
      return { base, chunks, lines: spans(base, tr.newDoc, chunks) };
    },
  });
}

// ---- one change, as a click on its marker shows it (IntelliJ's gutter popup) ----

/** The rows of the text a change covers; a removal is shown on the row after it (or the last). */
export function changeRows(doc: Text, chunk: Chunk): { first: number; last: number } {
  const first = Math.min(lineAt(doc, chunk.fromB), doc.lines);
  const end = lineAt(doc, chunk.toB);
  return { first, last: Math.max(first, Math.min(end - 1, doc.lines)) };
}

/** The change a row of the text belongs to (its marker's), or -1. */
export function changeAtRow(doc: Text, chunks: readonly Chunk[], row: number): number {
  return chunks.findIndex((chunk) => {
    const { first, last } = changeRows(doc, chunk);
    return row >= first && row <= Math.max(last, Math.min(lineAt(doc, chunk.toB), doc.lines));
  });
}

/** Puts a change back as the last commit has it, as one step Undo can take back. */
export function revertChange(state: EditorState, value: GitLines, index: number): TransactionSpec | null {
  const chunk = value.chunks[index];
  if (!chunk) return null;
  // Text slices keep the editor's own line endings.
  return {
    changes: chunk.changes.map((part) => ({
      from: chunk.fromB + part.fromB, to: chunk.fromB + part.toB,
      insert: value.base.slice(chunk.fromA + part.fromA, chunk.fromA + part.toA),
    })),
    userEvent: 'revert',
    scrollIntoView: true,
  };
}

/** Opens the popup of the change that starts at this position (a line's start), or closes it (null). */
const peek = StateEffect.define<number | null>();

const labels = {
  added: 'Added line', modified: 'Modified line',
  deleted: 'Lines deleted above', deletedAfter: 'Lines deleted below',
};

class GitMarker extends GutterMarker {
  kind: Kind;
  after: boolean;
  constructor(kind: Kind, after: boolean) {
    super();
    this.kind = kind;
    this.after = after;
  }
  eq(other: GitMarker) { return this.kind === other.kind && this.after === other.after; }
  toDOM() {
    const mark = document.createElement('span');
    mark.className = 'cm-git-' + this.kind;
    mark.title = labels[this.kind] + ': click to see what the last commit has here, and to revert it';
    if (!this.after) return mark;
    // Without a trailing newline the final row can have both a bar and an arrow.
    const pair = document.createElement('div');
    const arrow = document.createElement('span');
    arrow.className = 'cm-git-deletedAfter';
    arrow.title = labels.deletedAfter;
    pair.append(mark, arrow);
    return pair;
  }
}

function plural(n: number, one: string) {
  return `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
}

function button(label: string, title: string, run: () => void, className = '') {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'cm-git-peek-button' + (className ? ' ' + className : '');
  element.textContent = label;
  element.title = title;
  element.setAttribute('aria-label', title);
  // Keep the editor's selection: a click in the popup is not a click in the text.
  element.onmousedown = (event) => event.preventDefault();
  element.onclick = run;
  return element;
}

/** Changes, then: their markers, the popup a click on one opens, a strip of them along the right edge, and keys to go between them. */
export function gitGutter(original: string) {
  const changes = gitLines(original);

  /** Where the open popup's change starts; null with none open. */
  const open = StateField.define<number | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(peek)) return effect.value;
      if (value === null) return null;
      // Typing, or a click in the text, closes it; a revert leaves nothing to show, which closes it too.
      if (tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('select.pointer')) return null;
      return tr.changes.mapPos(value, -1);
    },
  });

  /** The open change, by its place in the list of changes; -1 for a new file (no commit to compare with) and null when none is open. */
  function opened(state: EditorState): number | null {
    const at = state.field(open);
    if (at === null) return null;
    const value = state.field(changes);
    if (!value.base.length) return value.lines.length ? -1 : null;
    const index = changeAtRow(state.doc, value.chunks, state.doc.lineAt(Math.min(at, state.doc.length)).number);
    return index < 0 ? null : index;
  }

  function startOf(state: EditorState, index: number): number {
    const chunk = state.field(changes).chunks[index];
    return chunk ? state.doc.line(changeRows(state.doc, chunk).first).from : 0;
  }

  /** Opens the change `by` changes after (or before) the one open, or after the cursor, going round at the ends. */
  function step(view: EditorView, by: 1 | -1): boolean {
    const { chunks } = view.state.field(changes);
    if (!chunks.length) return false;
    const current = opened(view.state);
    let index: number;
    if (current !== null && current >= 0) index = (current + by + chunks.length) % chunks.length;
    else {
      const head = view.state.selection.main.head;
      index = -1;
      if (by > 0) index = chunks.findIndex((chunk) => chunk.fromB > head);
      else for (let i = chunks.length - 1; i >= 0 && index < 0; i--) if (chunks[i]!.toB < head) index = i;
      if (index < 0) index = by > 0 ? 0 : chunks.length - 1;
    }
    const pos = startOf(view.state, index);
    view.dispatch({ effects: [peek.of(pos), EditorView.scrollIntoView(pos, { y: 'center' })] });
    return true;
  }

  function popup(view: EditorView, index: number): HTMLElement {
    const { state } = view;
    const value = state.field(changes);
    const dom = document.createElement('div');
    dom.className = 'cm-git-peek';
    dom.setAttribute('role', 'dialog');
    dom.setAttribute('aria-label', 'Change since the last commit');
    const bar = document.createElement('div');
    bar.className = 'cm-git-peek-bar';
    const title = document.createElement('span');
    title.className = 'cm-git-peek-title';
    bar.append(title);
    dom.append(bar);
    const close = () => { view.dispatch({ effects: peek.of(null) }); view.focus(); };
    if (index < 0) {
      title.textContent = `New file: ${plural(value.lines.at(-1)?.last ?? 0, 'line')} the last commit does not have`;
      bar.append(button('×', 'Close', close, 'close'));
      return dom;
    }
    const chunk = value.chunks[index]!;
    const removed = value.base.sliceString(chunk.fromA, chunk.toA).replace(/\r?\n$/, '');
    const removedLines = chunk.toA > chunk.fromA ? removed.split('\n').length : 0;
    const { first, last } = changeRows(state.doc, chunk);
    const addedLines = chunk.toB > chunk.fromB ? last - first + 1 : 0;
    title.textContent = !removedLines ? `${plural(addedLines, 'line')} added`
      : !addedLines ? `${plural(removedLines, 'line')} deleted`
      : `${first === last ? `Line ${first}` : `Lines ${first}–${last}`} changed`;
    const place = document.createElement('span');
    place.className = 'cm-git-peek-place';
    place.textContent = `${index + 1} of ${value.chunks.length}`;
    bar.append(
      place,
      button('↑', 'Previous change (Ctrl+Alt+Shift+↑)', () => step(view, -1)),
      button('↓', 'Next change (Ctrl+Alt+Shift+↓)', () => step(view, 1)),
    );
    if (removedLines) bar.append(button('Copy', 'Copy what the last commit has here', () => void copyText(removed)));
    if (!state.readOnly) {
      bar.append(button('Revert', 'Revert: put back what the last commit has here', () => {
        const spec = revertChange(view.state, view.state.field(changes), index);
        if (spec) view.dispatch(spec, { effects: peek.of(null) });
        view.focus();
      }, 'revert'));
    }
    bar.append(button('×', 'Close (Esc)', close, 'close'));
    if (removedLines) {
      // What the last commit has here, the parts this change took out marked.
      const old = document.createElement('pre');
      old.className = 'cm-git-peek-old';
      const text = value.base.sliceString(chunk.fromA, chunk.toA);
      let at = 0;
      for (const part of chunk.changes) {
        if (part.toA <= part.fromA) continue;
        old.append(text.slice(at, part.fromA));
        const cut = document.createElement('del');
        cut.textContent = text.slice(part.fromA, part.toA);
        old.append(cut);
        at = part.toA;
      }
      old.append(text.slice(at).replace(/\r?\n$/, ''));
      dom.append(old);
    } else {
      const note = document.createElement('p');
      note.className = 'cm-git-peek-note';
      note.textContent = 'Nothing was here in the last commit.';
      dom.append(note);
    }
    return dom;
  }

  // Below the change, where it can be compared with what was there.
  const tooltip = showTooltip.compute([open, changes], (state): Tooltip | null => {
    const index = opened(state);
    if (index === null) return null;
    const chunk = state.field(changes).chunks[index];
    const row = chunk ? changeRows(state.doc, chunk).last : state.doc.lines;
    return { pos: state.doc.line(row).to, above: false, arrow: false, create: (view) => ({ dom: popup(view, index) }) };
  });

  // The rows of the open change, tinted so it is clear which the popup is about.
  const focusLine = Decoration.line({ class: 'cm-git-focus' });
  const highlight = EditorView.decorations.compute([open, changes], (state) => {
    const index = opened(state);
    if (index === null) return Decoration.none;
    const value = state.field(changes);
    const rows = index < 0 ? { first: 1, last: value.lines.at(-1)?.last ?? 1 } : changeRows(state.doc, value.chunks[index]!);
    const ranges = [];
    for (let row = rows.first; row <= Math.min(rows.last, state.doc.lines); row++) ranges.push(focusLine.range(state.doc.line(row).from));
    return Decoration.set(ranges);
  });

  // Every change, along the right edge, where it is in the whole file: a click goes there.
  const strip = ViewPlugin.fromClass(class {
    dom: HTMLElement;
    view: EditorView;
    constructor(view: EditorView) {
      this.view = view;
      this.dom = document.createElement('div');
      this.dom.className = 'cm-git-strip';
      this.dom.setAttribute('aria-hidden', 'true');
      view.dom.append(this.dom);
      this.draw();
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.geometryChanged || update.startState.field(changes) !== update.state.field(changes)) this.draw();
    }
    draw() {
      this.view.requestMeasure({
        read: (view) => {
          const { lines } = view.state.field(changes);
          const height = view.contentHeight || 1;
          return lines.map((span) => {
            const top = view.lineBlockAt(view.state.doc.line(Math.min(span.first, view.state.doc.lines)).from).top;
            const bottom = view.lineBlockAt(view.state.doc.line(Math.min(span.last, view.state.doc.lines)).from).bottom;
            return { kind: span.kind, first: span.first, top: top / height, size: (bottom - top) / height };
          });
        },
        write: (marks) => {
          this.dom.replaceChildren(...marks.map((mark) => {
            const tick = document.createElement('span');
            tick.className = 'cm-git-tick cm-git-tick-' + mark.kind;
            tick.style.top = `${(mark.top * 100).toFixed(3)}%`;
            tick.style.height = `max(3px, ${(mark.size * 100).toFixed(3)}%)`;
            tick.title = labels[mark.kind] + ` (line ${mark.first})`;
            tick.onmousedown = (event) => {
              event.preventDefault();
              const pos = this.view.state.doc.line(Math.min(mark.first, this.view.state.doc.lines)).from;
              this.view.dispatch({ effects: [peek.of(pos), EditorView.scrollIntoView(pos, { y: 'center' })] });
            };
            return tick;
          }));
        },
      });
    }
    destroy() {
      this.dom.remove();
    }
  });

  return [changes, open, tooltip, highlight, strip,
    Prec.high(keymap.of([
      { key: 'Escape', run: (view) => (view.state.field(open) === null ? false : (view.dispatch({ effects: peek.of(null) }), true)) },
      { key: 'Ctrl-Alt-Shift-ArrowDown', run: (view) => step(view, 1) },
      { key: 'Ctrl-Alt-Shift-ArrowUp', run: (view) => step(view, -1) },
    ])),
    Prec.high(gutter({
      class: 'cm-gitGutter',
      lineMarker(view, line) {
        const row = view.state.doc.lineAt(line.from).number;
        const { lines } = view.state.field(changes);
        let lo = 0, hi = lines.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (lines[mid]!.last < row) lo = mid + 1;
          else hi = mid;
        }
        const span = lines[lo];
        if (!span || span.first > row) return null;
        const next = lines[lo + 1];
        return new GitMarker(span.kind, next?.first === row && next.kind === 'deletedAfter');
      },
      domEventHandlers: {
        // A click on a marker opens its change (or closes it again).
        mousedown(view, line, event) {
          if (!(event.target as Element | null)?.closest?.('[class^="cm-git-"]')) return false;
          event.preventDefault();
          const pos = view.state.doc.lineAt(line.from).from;
          const row = view.state.doc.lineAt(pos).number;
          const value = view.state.field(changes);
          const index = value.base.length ? changeAtRow(view.state.doc, value.chunks, row) : -1;
          const start = index >= 0 ? startOf(view.state, index) : 0;
          view.dispatch({ effects: peek.of(opened(view.state) === index && view.state.field(open) !== null ? null : start) });
          return true;
        },
      },
    }))];
}
