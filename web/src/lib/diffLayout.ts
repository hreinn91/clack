import type { DiffLine, Hunk } from './diff';

export const INITIAL_CONTEXT = 3;
export type ContextSizes = Record<string, number>;
type Window = { start: number; end: number; first: string; last: string };

/** Keep the requested context around each change. Neighbouring windows coalesce as the gap closes. */
export function visibleHunks(hunks: Hunk[], sizes: ContextSizes, whole: boolean) {
  return hunks.flatMap((hunk, index) => {
    const { lines } = hunk;
    if (whole) return [{ lines, context: '', before: '', after: '' }];
    const windows: Window[] = [];
    for (let i = 0; i < lines.length;) {
      const first = lines[i]!;
      if (first.kind === 'context' || first.kind === 'note') { i++; continue; }
      const key = first.kind + (first.old ?? first.new);
      const start = Math.max(0, i - (sizes['before:' + key] ?? INITIAL_CONTEXT));
      do { i++; } while (i < lines.length && lines[i]!.kind !== 'context');
      let end = Math.min(lines.length, i + (sizes['after:' + key] ?? INITIAL_CONTEXT));
      if (lines[end]?.kind === 'note') end++;
      const last = windows.at(-1);
      if (last && last.end >= start) {
        last.end = Math.max(last.end, end);
        last.last = key;
      } else {
        windows.push({ start, end, first: key, last: key });
      }
    }
    return windows.map(({ start, end, first, last }) => ({
      lines: lines.slice(start, end),
      context: hunk.context,
      before: start > 0 || index > 0 ? 'before:' + first : '',
      after: end < lines.length || index + 1 < hunks.length ? 'after:' + last : '',
    }));
  });
}

export type SplitLine = { before?: DiffLine; after?: DiffLine };

/** Pair removed and added lines within a change. Shared context anchors the two columns. */
export function splitLines(lines: DiffLine[]): SplitLine[] {
  const rows: SplitLine[] = [];
  const before: DiffLine[] = [];
  const after: DiffLine[] = [];
  let beforeNote: DiffLine | undefined;
  let afterNote: DiffLine | undefined;
  let side: DiffLine['kind'] = 'context';
  function flush() {
    for (let i = 0; i < Math.max(before.length, after.length); i++) rows.push({ before: before[i], after: after[i] });
    if (beforeNote || afterNote) rows.push({ before: beforeNote, after: afterNote });
    before.length = after.length = 0;
    beforeNote = afterNote = undefined;
  }
  for (const line of lines) {
    if (line.kind !== 'note') side = line.kind;
    if (line.kind === 'note' && side === 'del') beforeNote = line;
    else if (line.kind === 'note' && side === 'add') afterNote = line;
    else if (side === 'del') before.push(line);
    else if (side === 'add') after.push(line);
    else {
      flush();
      rows.push({ before: line, after: line });
    }
  }
  flush();
  return rows;
}
