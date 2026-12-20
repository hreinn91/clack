import { Compartment, EditorState, Prec, RangeSet, Transaction, type Extension } from '@codemirror/state';
import {
  EditorView,
  GutterMarker,
  gutter,
  type BlockInfo,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { HighlightStyle, LanguageDescription, bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { languages } from '@codemirror/language-data';
import { getChunks, getOriginalDoc, unifiedMergeView, type Chunk } from '@codemirror/merge';
import { tags } from '@lezer/highlight';
import { continueMarkdownList, markdownLivePreview } from './markdownEditor';
export { gitGutter } from './gitLines';

// The editor in Edit mode: one file at a time in view, each open file with
// a state of its own (its undo history, cursor and folds), swapped in as its
// tab is picked. Code is coloured in the theme's code colours (the same
// --syn-* the diff view uses), on the page's own background. Languages load
// as files of them are opened. Loaded only once a file is opened.

const code = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword], color: 'var(--syn-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character, tags.inserted], color: 'var(--syn-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.literal], color: 'var(--syn-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.function(tags.definition(tags.variableName)), tags.macroName], color: 'var(--syn-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.definition(tags.typeName)], color: 'var(--syn-type)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--syn-attr)' },
  { tag: [tags.standard(tags.variableName), tags.self, tags.special(tags.variableName)], color: 'var(--syn-builtin)' },
  { tag: [tags.tagName, tags.angleBracket], color: 'var(--syn-tag)' },
  { tag: [tags.meta, tags.annotation, tags.processingInstruction, tags.documentMeta], color: 'var(--syn-meta)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: tags.heading, color: 'var(--syn-function)', fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--link)' },
  { tag: [tags.invalid, tags.deleted], color: 'var(--danger)' },
]);

const tint = (color: string, amount: number) => `color-mix(in srgb, ${color} ${amount}%, transparent)`;

const look = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'transparent', fontSize: '13.5px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6', overflow: 'auto' },
  // Room under the last line, so it can be scrolled up to eye height.
  '.cm-content': { padding: '10px 0 35vh', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0 16px 0 6px' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--muted)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 16px', minWidth: '44px', opacity: '0.75' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)', opacity: '1' },
  '.cm-activeLine': { backgroundColor: tint('var(--text)', 5) },
  // The line being edited stands out only while the editor has the keyboard.
  '&:not(.cm-focused) .cm-activeLine': { backgroundColor: 'transparent' },
  '&:not(.cm-focused) .cm-activeLineGutter': { color: 'inherit', opacity: '0.75' },
  '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', cursor: 'pointer' },
  // Use the existing gutter space so loading a baseline never shifts the code.
  '.cm-gitGutter': { width: '0', overflow: 'visible' },
  '.cm-gitGutter .cm-gutterElement': { position: 'relative', zIndex: '1' },
  // A bar per changed line, wide enough to see at a glance; a click on it (or just beside it) shows the change.
  '.cm-gitGutter span': { position: 'absolute', left: '5px', top: '0', width: '5px', height: '100%', borderRadius: '1px', cursor: 'pointer' },
  '.cm-gitGutter span::before': { content: '""', position: 'absolute', inset: '0 -5px 0 -4px' },
  '.cm-gitGutter span:hover': { left: '4px', width: '7px' },
  '.cm-git-added': { background: 'var(--git-added-text)' },
  '.cm-git-modified': { background: 'var(--series-1)' },
  '.cm-gitGutter .cm-git-deleted, .cm-gitGutter .cm-git-deletedAfter': {
    width: '9px', height: '11px', left: '4px', background: 'var(--danger)', clipPath: 'polygon(0 0, 100% 50%, 0 100%)',
    transform: 'translateY(-50%)', borderRadius: '0',
  },
  '.cm-gitGutter .cm-git-deleted:hover, .cm-gitGutter .cm-git-deletedAfter:hover': { width: '11px', height: '13px', left: '4px' },
  '.cm-gitGutter .cm-git-deletedAfter': { top: '100%' },
  // The lines of the change whose popup is open.
  '.cm-git-focus': { backgroundColor: tint('var(--series-1)', 9) },
  // The popup: what the last commit has in the change's place, and what to do with it.
  '.cm-tooltip:has(> .cm-git-peek)': { borderRadius: '8px', boxShadow: 'var(--shadow)', overflow: 'hidden' },
  '.cm-git-peek': { minWidth: '320px', maxWidth: 'min(720px, 80vw)', fontFamily: 'var(--font)', fontSize: '13px' },
  '.cm-git-peek-bar': { display: 'flex', alignItems: 'center', gap: '4px', padding: '5px 6px 5px 12px', borderBottom: '1px solid var(--border)', background: 'var(--sunken)' },
  '.cm-git-peek-title': { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: '700' },
  '.cm-git-peek-place': { color: 'var(--muted)', fontSize: '12px', marginRight: '4px', fontVariantNumeric: 'tabular-nums' },
  '.cm-git-peek-button': { minWidth: '26px', height: '24px', padding: '0 8px', border: '1px solid var(--border)', borderRadius: '5px', background: 'var(--surface)', color: 'var(--text)', font: '600 12px var(--font)', cursor: 'pointer' },
  '.cm-git-peek-button:hover, .cm-git-peek-button:focus-visible': { background: 'var(--hover)', borderColor: 'var(--border-strong)' },
  '.cm-git-peek-button.revert': { color: 'var(--danger)' },
  '.cm-git-peek-button.close': { border: '0', background: 'none', fontSize: '16px', fontWeight: '400' },
  '.cm-git-peek-old': { margin: '0', maxHeight: '320px', overflow: 'auto', padding: '8px 12px', background: tint('var(--danger)', 7), font: '12.5px/1.5 var(--mono)', whiteSpace: 'pre', tabSize: '4' },
  '.cm-git-peek-old del': { textDecoration: 'none', background: tint('var(--danger)', 24), borderRadius: '2px' },
  '.cm-git-peek-note': { margin: '0', padding: '8px 12px', color: 'var(--muted)' },
  // Every change in the file, along the right edge.
  '.cm-git-strip': { position: 'absolute', top: '0', right: '0', bottom: '0', width: '7px', pointerEvents: 'none', zIndex: '5' },
  '.cm-git-tick': { position: 'absolute', right: '1px', width: '5px', borderRadius: '1px', pointerEvents: 'auto', cursor: 'pointer', opacity: '0.85' },
  '.cm-git-tick:hover': { opacity: '1', width: '7px', right: '0' },
  '.cm-git-tick-added': { background: 'var(--git-added-text)' },
  '.cm-git-tick-modified': { background: 'var(--series-1)' },
  '.cm-git-tick-deleted, .cm-git-tick-deletedAfter': { background: 'var(--danger)', maxHeight: '3px' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '2px' },
  '.cm-selectionBackground': { backgroundColor: tint('var(--accent)', 20) },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: tint('var(--accent)', 32) },
  '.cm-selectionMatch': { backgroundColor: tint('var(--accent)', 16) },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: tint('var(--accent)', 22), outline: `1px solid ${tint('var(--accent)', 55)}` },
  '.cm-searchMatch': { backgroundColor: tint('var(--syn-number)', 28), borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: tint('var(--syn-number)', 55) },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--sunken)', border: '1px solid var(--border)', color: 'var(--muted)', padding: '0 6px' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--text)', fontFamily: 'var(--font)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-panel.cm-search': { padding: '6px 10px' },
  '.cm-panel input, .cm-panel button': { font: '13px var(--font)', color: 'var(--text)' },
  '.cm-textfield': { backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)', borderRadius: '5px', padding: '3px 6px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--sunken)', border: '1px solid var(--border)', borderRadius: '5px', padding: '3px 8px' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: '6px' },
  // Comparing with the file on disk: lines changed here, and what is on disk in their place.
  '.cm-changedLine': { backgroundColor: tint('var(--syn-string)', 10) },
  '.cm-changedText': { backgroundColor: tint('var(--syn-string)', 28) },
  '.cm-deletedChunk': { backgroundColor: tint('var(--danger)', 10) },
  '.cm-deletedChunk .cm-deletedText': { backgroundColor: tint('var(--danger)', 25) },
  '.cm-chunkButtons button': { font: '600 12px var(--font)', padding: '1px 8px', marginLeft: '4px', borderRadius: '4px', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface)', color: 'var(--text)', cursor: 'pointer' },
  '.cm-chunkButtons button:hover': { backgroundColor: 'var(--hover)' },
  '.cm-revertGutter .cm-gutterElement': { padding: '0 1px 0 4px' },
  '.cm-revert': { display: 'block', width: '20px', padding: '0', border: '0', borderRadius: '4px', background: 'none', color: 'var(--muted)', font: '14px/inherit var(--font)', cursor: 'pointer' },
  '.cm-revert:hover, .cm-revert:focus-visible': { backgroundColor: 'var(--hover)', color: 'var(--text)' },
});

/** A Markdown file shown formatted reads like text: the page's own font, wrapped, without line numbers. */
const prose = EditorView.theme({
  '.cm-scroller': { fontFamily: 'var(--font)', fontSize: '16px', lineHeight: '1.55' },
  '.cm-content': { maxWidth: '780px', padding: '18px 24px 35vh' },
  '.cm-line': { padding: '0' },
});

/** How a file is indented: tabs, or the most common number of spaces (2 if it does not say). */
function guessIndent(text: string): string {
  let tabs = 0;
  const widths = new Map<number, number>();
  let previous = 0;
  for (const line of text.split('\n', 5000)) {
    if (line.startsWith('\t')) tabs++;
    const spaces = line.match(/^ +/)?.[0].length ?? 0;
    if (spaces && spaces !== previous) {
      const step = Math.abs(spaces - previous);
      if (step <= 8) widths.set(step, (widths.get(step) ?? 0) + 1);
    }
    if (line.trim()) previous = spaces;
  }
  const best = [...widths.entries()].sort((a, b) => b[1] - a[1])[0];
  if (tabs > (best?.[1] ?? 0)) return '\t';
  return ' '.repeat(best && best[0] >= 2 ? best[0] : 2);
}

/** The file's language, loaded the first time a file of it is opened; null for plain text. */
export async function languageFor(path: string): Promise<Extension | null> {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const found = LanguageDescription.matchFilename(languages, name);
  if (!found) return null;
  try {
    return await found.load();
  } catch {
    return null;
  }
}

export const isMarkdownPath = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

/** What each file's state can have switched on and off after it is made. */
export const slots = {
  language: new Compartment(),
  /** Markdown formatted as it is typed, or its source. */
  format: new Compartment(),
  /** Comparing with the file on disk. */
  compare: new Compartment(),
  editable: new Compartment(),
};

export type FileStateOptions = {
  path: string;
  text: string;
  eol: 'lf' | 'crlf';
  readOnly: boolean;
  /** For Markdown: formatted as it is typed (true), or the source. */
  formatted: boolean;
  onchange: (text: string) => void;
  onsave: () => void;
  oncursor: (line: number, column: number) => void;
};

/** Markdown formatted, or a file as code: what differs between the two. */
export function formatFor(path: string, formatted: boolean): Extension {
  if (isMarkdownPath(path) && formatted) {
    return [markdownLivePreview, Prec.high(prose), EditorView.lineWrapping, keymap.of([{ key: 'Enter', run: continueMarkdownList }])];
  }
  const wrap = isMarkdownPath(path) || /\.(txt|text|log)$/i.test(path) || !/\.[^/]+$/.test(path);
  return [lineNumbers(), foldGutter(), highlightActiveLineGutter(), wrap ? EditorView.lineWrapping : []];
}

export function editableIf(on: boolean): Extension {
  return [EditorView.editable.of(on), EditorState.readOnly.of(!on)];
}

/** A file's own state: its text, history and settings. */
export function fileState(options: FileStateOptions): EditorState {
  return EditorState.create({
    doc: options.text,
    extensions: [
      Prec.high(
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              options.onsave();
              return true;
            },
          },
        ]),
      ),
      options.eol === 'crlf' ? EditorState.lineSeparator.of('\r\n') : [],
      indentUnit.of(guessIndent(options.text)),
      EditorState.tabSize.of(4),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(code),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
      look,
      slots.format.of(formatFor(options.path, options.formatted)),
      slots.language.of([]),
      slots.compare.of([]),
      slots.editable.of(editableIf(!options.readOnly)),
      EditorView.contentAttributes.of({ 'aria-label': `Contents of ${options.path.slice(options.path.lastIndexOf('/') + 1)}`, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
      EditorView.updateListener.of((update) => {
        // Text put in from outside (read again from disk) is not an edit to save.
        if (update.docChanged && update.transactions.some((tr) => tr.annotation(Transaction.remote) !== true)) {
          // sliceDoc joins the lines as the file does (\r\n for a Windows file); doc.toString() would always use \n.
          options.onchange(update.state.sliceDoc());
        }
        if (update.selectionSet || update.docChanged) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          options.oncursor(line.number, head - line.from + 1);
        }
      }),
    ],
  });
}

/** Comparing with what is on disk: the differences shown in the text, each with a button to take the disk's version back. */
export function compareWith(original: string | null): Extension {
  if (original === null) return [];
  // Each difference: keep this edit, or put the disk's version back in its place.
  const button = (type: 'accept' | 'reject', action: (event: MouseEvent) => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.name = type;
    button.textContent = type === 'accept' ? 'Keep mine' : "Use disk's";
    button.title = type === 'accept' ? 'Keep this edit' : 'Put back what the file on disk has here';
    button.onmousedown = (event) => event.preventDefault();
    button.onclick = action;
    return button;
  };
  return unifiedMergeView({ original, mergeControls: button, gutter: true, highlightChanges: true, syntaxHighlightDeletions: true });
}

/** Puts one change back as the last commit has it, as a single step Undo can take back. */
function revertChunk(view: EditorView, chunk: Chunk): void {
  const base = getOriginalDoc(view.state);
  // Insert Text slices so multiline changes keep the editor’s line endings, including at EOF.
  view.dispatch({
    changes: chunk.changes.map(part => ({
      from: chunk.fromB + part.fromB, to: chunk.fromB + part.toB,
      insert: base.slice(chunk.fromA + part.fromA, chunk.fromA + part.toA),
    })),
    userEvent: 'revert',
  });
  view.focus();
}

/** The ↩ at the left of each change, which puts it back as the last commit has it. */
const revertMarker = new (class extends GutterMarker {
  toDOM() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cm-revert';
    // The text form of the arrow, in the theme's colours, rather than the emoji's blue box.
    button.textContent = '\u21A9\uFE0E';
    button.title = 'Revert this change: put back what the last commit has here';
    button.setAttribute('aria-label', 'Revert this change');
    return button;
  }
})();

/** The change a gutter row belongs to: one starting in that line, or the removed lines just before it. */
function chunkAt(view: EditorView, line: BlockInfo): Chunk | undefined {
  return getChunks(view.state)?.chunks.find(chunk => chunk.fromB >= line.from && chunk.fromB <= line.to);
}

/**
 * A column left of the line numbers with a ↩ for each change: beside the
 * lines it removed, or on its first line when it only added some.
 */
const revertGutter = Prec.high(gutter({
  class: 'cm-revertGutter',
  markers: view => {
    if (view.state.readOnly) return RangeSet.empty;
    const chunks = getChunks(view.state)?.chunks ?? [];
    return RangeSet.of(chunks.filter(chunk => chunk.fromA >= chunk.toA).map(chunk => revertMarker.range(view.state.doc.lineAt(chunk.fromB).from)), true);
  },
  // The removed lines are drawn as a block above the change: its ↩ goes beside them.
  widgetMarker: (view, _widget, block) => {
    if (view.state.readOnly) return null;
    const chunk = getChunks(view.state)?.chunks.find(chunk => chunk.fromB === block.from);
    return chunk && chunk.fromA < chunk.toA ? revertMarker : null;
  },
  initialSpacer: () => revertMarker,
  domEventHandlers: {
    mousedown(view, line, event) {
      if (!(event.target as Element | null)?.closest?.('.cm-revert')) return false;
      event.preventDefault();
      const chunk = chunkAt(view, line);
      if (chunk && !view.state.readOnly) revertChunk(view, chunk);
      return true;
    },
  },
}));

/** An editable Git comparison, each change with a ↩ at its left to revert only that change. */
export function compareGit(original: string): Extension {
  return [unifiedMergeView({ original, mergeControls: false }), revertGutter];
}

/** Replaces the whole text (the file was read again from disk), keeping the cursor and the scroll where they can be. */
export function replaceText(view: EditorView, text: string): void {
  const { anchor, head } = view.state.selection.main;
  const doc = view.state.toText(text);
  const max = doc.length;
  const scroll = view.scrollDOM.scrollTop;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: doc },
    selection: { anchor: Math.min(anchor, max), head: Math.min(head, max) },
    annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
  });
  view.scrollDOM.scrollTop = scroll;
}

/** Jump to a line or select an explicit range from a chat link. */
export function goToLine(view: EditorView, line: number, end?: number): void {
  const at = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
  const head = end && end >= line ? view.state.doc.line(Math.min(end, view.state.doc.lines)).to : at.from;
  view.dispatch({ selection: { anchor: at.from, head }, effects: EditorView.scrollIntoView(at.from, { y: 'center' }) });
}

export { EditorView };
