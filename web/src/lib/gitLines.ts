import { Chunk, diff } from '@codemirror/merge';
import { Prec, StateField, Text } from '@codemirror/state';
import { GutterMarker, gutter } from '@codemirror/view';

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

export function gitLines(original: string) {
  return StateField.define<{ base: Text; chunks: readonly Chunk[]; lines: Span[] }>({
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
    mark.title = labels[this.kind];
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

/** Only visible rows need DOM markers. Find their spans without scanning the file. */
export function gitGutter(original: string) {
  const changes = gitLines(original);
  return [changes, Prec.high(gutter({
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
  }))];
}
