import { ChangeSet, EditorSelection, type ChangeSpec, type EditorState, type TransactionSpec } from '@codemirror/state';

// Tab and Shift+Tab in the message box. A list item nests under the item above
// it (or comes back out to its parent's level); with several lines selected
// each one moves; anywhere else Tab puts in two spaces where the cursor is.

const ITEM = /^(\s*)([-*+]|\d+[.)])(\s+|$)/;
const UNIT = '  ';

type Line = { text: string; number: number };

/** The list item a line is, if it is one: how far in it starts, and how wide its sign is with the space after it. */
function item(text: string): { indent: number; width: number } | null {
  const match = ITEM.exec(text);
  return match ? { indent: match[1]!.length, width: match[2]!.length + 1 } : null;
}

/** The nearest list item above `line` that starts further left than `indent` (its parent), or at most as far (its sibling). */
function above(state: EditorState, line: Line, indent: number, strictly: boolean) {
  for (let n = line.number - 1; n >= 1; n--) {
    const text = state.doc.line(n).text;
    if (!text.trim()) continue;
    const found = item(text);
    if (!found) {
      // A line of the item above, carried on under it: keep looking up for the item itself.
      if (/^\s/.test(text)) continue;
      return null;
    }
    if (strictly ? found.indent < indent : found.indent <= indent) return found;
  }
  return null;
}

/** How far a line moves: spaces to put in (positive) or take out (negative) at its start. */
function shift(state: EditorState, line: Line, outdent: boolean): number {
  const lead = /^\s*/.exec(line.text)![0].length;
  const listed = item(line.text);
  if (!listed) return outdent ? -Math.min(lead, UNIT.length) : UNIT.length;
  if (outdent) {
    if (!lead) return 0;
    const parent = above(state, line, lead, true);
    return (parent ? parent.indent : Math.max(0, lead - UNIT.length)) - lead;
  }
  // Nested under the item above: lined up with that item's text, as Markdown wants.
  const sibling = above(state, line, lead, false);
  const nested = sibling ? sibling.indent + sibling.width - lead : 0;
  return nested > 0 ? nested : UNIT.length;
}

/** What Tab (or Shift+Tab, `outdent`) does to the text and the selection. */
export function indentSpec(state: EditorState, outdent: boolean): TransactionSpec {
  const moved = new Set<number>();
  const spec = state.changeByRange((range) => {
    const first = state.doc.lineAt(range.from);
    // Typing along on a line that is not a list item: two spaces where the cursor is.
    if (range.empty && !outdent && !item(first.text)) {
      return { changes: { from: range.from, insert: UNIT }, range: EditorSelection.cursor(range.from + UNIT.length) };
    }
    const last = state.doc.lineAt(range.to);
    const changes: ChangeSpec[] = [];
    for (let n = first.number; n <= last.number; n++) {
      const line = state.doc.line(n);
      // A selection ending at the very start of a line leaves that line alone, as editors do.
      if (moved.has(n) || !line.text.trim() || (n > first.number && n === last.number && range.to === line.from)) continue;
      moved.add(n);
      const by = shift(state, line, outdent);
      if (by > 0) changes.push({ from: line.from, insert: ' '.repeat(by) });
      else if (by < 0) changes.push({ from: line.from, to: line.from - by });
    }
    const set = ChangeSet.of(changes, state.doc.length);
    return { changes: set, range: range.map(set) };
  });
  return { ...spec, scrollIntoView: true, userEvent: outdent ? 'delete.dedent' : 'input.indent' };
}
