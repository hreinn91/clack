import { Annotation, Compartment, EditorSelection, EditorState, Prec, Transaction, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  placeholder,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { foldEffect, foldedRanges, unfoldEffect, HighlightStyle, Language, LanguageSupport, defineLanguageFacet, ensureSyntaxTree, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap, insertNewline, standardKeymap } from '@codemirror/commands';
import { GFM, parser } from '@lezer/markdown';
import { tags } from '@lezer/highlight';
import { markdownLinkTitle } from './markdown';
import { pasteRanges, pastedText } from './pastedText';
import { samePastes } from './drafts.svelte';
import type { PasteRange } from '../../../shared/protocol';
import type { TextField } from './textField';
import { indentSpec } from './listIndent';

// Both composer modes use the same text document, selection, undo history and
// folded pastes. Markdown mode adds formatting and list-aware editing commands.

const markdown = new LanguageSupport(new Language(defineLanguageFacet(), parser.configure(GFM), [], 'markdown'));

const highlight = HighlightStyle.define([
  { tag: tags.heading1, class: 'md-h md-h1' },
  { tag: tags.heading2, class: 'md-h md-h2' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], class: 'md-h' },
  { tag: tags.strong, class: 'md-strong' },
  { tag: tags.emphasis, class: 'md-em' },
  { tag: tags.strikethrough, class: 'md-strike' },
  { tag: tags.monospace, class: 'md-mono' },
  { tag: tags.link, class: 'md-link' },
  { tag: tags.url, class: 'md-url' },
  { tag: [tags.processingInstruction, tags.labelName, tags.contentSeparator], class: 'md-mark' },
]);

const theme = EditorView.theme({
  '&': { color: 'inherit', backgroundColor: 'transparent', fontSize: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.45', overflow: 'auto' },
  '.cm-content': { padding: '2px 0 4px', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--muted)', opacity: '0.8' },
});

/** How formatted Markdown looks: in the message box, and in Markdown files in the editor. */
const markdownStyles = EditorView.theme({
  '.md-h': { fontWeight: '900' },
  '.md-h1': { fontSize: '1.25em' },
  '.md-h2': { fontSize: '1.12em' },
  '.md-strong': { fontWeight: '700' },
  '.md-em': { fontStyle: 'italic' },
  '.md-strike': { textDecoration: 'line-through' },
  '.md-mono': { fontFamily: 'var(--mono)', fontSize: '0.85em' },
  '.md-code': {
    padding: '0.1em 0.3em',
    border: '1px solid var(--border)',
    borderRadius: '3px',
    background: 'var(--sunken)',
    color: 'var(--code)',
  },
  '.md-link': { color: 'var(--link)' },
  '.md-url, .md-mark': { color: 'var(--muted)' },
  '.md-bullet': { color: 'var(--muted)' },
  '.md-bullet-spaced': { paddingRight: '0.45em' },
  '.md-hr': { borderBottom: '1px solid var(--border-strong)', lineHeight: '0.8', marginBottom: '0.5em' },
  // A code block's ``` lines, hidden in the message box: thin edges of the box, the language small in the top one.
  '.md-fence-label': { color: 'var(--muted)', fontFamily: 'var(--font)', fontSize: '0.95em' },
  // A code block: a tinted box in the code font, as in a reply.
  // (.cm-line too: the message box's lines have no padding of their own.)
  '.cm-line.md-fence': { background: 'var(--sunken)', fontFamily: 'var(--mono)', fontSize: '0.85em', padding: '0 10px' },
  '.md-fence .md-mono': { fontSize: 'inherit' },
  '.cm-line.md-fence-first': { borderTopLeftRadius: '4px', borderTopRightRadius: '4px', paddingTop: '3px' },
  '.cm-line.md-fence-last': { borderBottomLeftRadius: '4px', borderBottomRightRadius: '4px', paddingBottom: '3px' },
  '.cm-line.md-fence-edge': { fontSize: '0.7em', lineHeight: '1.3' },
  // A table stays text, in the code font so its columns line up.
  '.md-table': { fontFamily: 'var(--mono)', fontSize: '0.85em' },
  '.cm-line.md-quote': { borderLeft: '3px solid var(--border-strong)', paddingLeft: '10px', color: 'var(--muted)' },
});

class Bullet extends WidgetType {
  /** `spaced`: it stands for the dash and the space after it too, so it brings its own room. */
  constructor(readonly spaced: boolean) {
    super();
  }

  toDOM() {
    const dot = document.createElement('span');
    dot.className = this.spaced ? 'md-bullet md-bullet-spaced' : 'md-bullet';
    dot.textContent = '•';
    return dot;
  }

  eq(other: Bullet) {
    return other.spaced === this.spaced;
  }
}

/** The language of a code block, shown small at the top of its box where the ``` line is. */
class FenceLabel extends WidgetType {
  constructor(readonly label: string) {
    super();
  }

  toDOM() {
    const label = document.createElement('span');
    label.className = 'md-fence-label';
    label.textContent = this.label;
    return label;
  }

  eq(other: FenceLabel) {
    return other.label === this.label;
  }
}

const hidden = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Bullet(false) });
const spacedBullet = Decoration.replace({ widget: new Bullet(true) });
const code = Decoration.mark({ class: 'md-code' });

/**
 * The formatting. `reveal`: the signs show on the lines being edited (a
 * Markdown file in the editor), else they never show (the message box, as
 * Typora does). `signs` are the hidden ones, which the cursor steps over and
 * Backspace takes out whole.
 */
function decorate(view: EditorView, reveal: boolean): { decorations: DecorationSet; signs: DecorationSet } {
  const { state } = view;
  const doc = state.doc;
  const editing = new Set<number>();
  // Not in the box, every line is shown formatted.
  if (reveal && view.hasFocus) {
    for (const range of state.selection.ranges) {
      for (let n = doc.lineAt(range.from).number; n <= doc.lineAt(range.to).number; n++) editing.add(n);
    }
  }
  const beingEdited = (from: number, to: number) => {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) if (editing.has(n)) return true;
    return false;
  };
  const ranges: Range<Decoration>[] = [];
  const signs: Range<Decoration>[] = [];
  const hide = (from: number, to: number, using = hidden) => {
    if (to > from && !beingEdited(from, to)) signs.push(using.range(from, to));
  };
  /** The mark and the space after it. */
  const hideWithSpace = (from: number, to: number) => hide(from, doc.sliceString(to, to + 1) === ' ' ? to + 1 : to);
  const lines = (from: number, to: number, name: string) => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let n = first; n <= last; n++) {
      const edges = (n === first ? ` ${name}-first` : '') + (n === last ? ` ${name}-last` : '');
      ranges.push(Decoration.line({ class: name + edges }).range(doc.line(n).from));
    }
  };

  const tree = ensureSyntaxTree(state, doc.length, 50) ?? syntaxTree(state);
  tree.iterate({
    enter(node) {
      const parent = node.node.parent;
      switch (node.name) {
        case 'FencedCode':
          lines(node.from, node.to, 'md-fence');
          // The ``` lines: never shown, the opening one gives the box its language as a small label.
          if (!reveal) {
            const open = doc.lineAt(node.from);
            const info = node.node.getChild('CodeInfo');
            const label = info ? doc.sliceString(info.from, info.to) : '';
            ranges.push(Decoration.line({ class: 'md-fence-edge' }).range(open.from));
            hide(open.from, open.to, label ? Decoration.replace({ widget: new FenceLabel(label) }) : hidden);
            const close = doc.lineAt(node.to);
            if (close.number > open.number && /^\s*(`{3,}|~{3,})\s*$/.test(close.text)) {
              ranges.push(Decoration.line({ class: 'md-fence-edge' }).range(close.from));
              hide(close.from, close.to);
            }
          }
          break;
        case 'Table':
          lines(node.from, node.to, 'md-table');
          break;
        case 'Blockquote':
          lines(node.from, node.to, 'md-quote');
          break;
        case 'HorizontalRule':
          // --- or ***: a line across the box.
          if (!reveal) {
            const line = doc.lineAt(node.from);
            ranges.push(Decoration.line({ class: 'md-hr' }).range(line.from));
            hide(node.from, node.to);
          }
          break;
        case 'InlineCode':
          ranges.push(code.range(node.from, node.to));
          break;
        case 'HeaderMark':
          // "## " before a heading; the ===/--- under one stays, dimmed. Never shown, a lone "#" still
          // shows until its space is typed, so the signs typed for a heading do not vanish one by one.
          if (parent?.name.startsWith('ATXHeading') && (reveal || node.from > doc.lineAt(node.from).from || doc.sliceString(node.to, node.to + 1) === ' ')) {
            hideWithSpace(node.from, node.to);
          }
          break;
        case 'EmphasisMark':
        case 'StrikethroughMark':
          hide(node.from, node.to);
          break;
        case 'CodeMark':
          // The backticks around inline code; a code block's ``` lines stay.
          if (parent?.name === 'InlineCode') hide(node.from, node.to);
          break;
        case 'QuoteMark':
          hideWithSpace(node.from, node.to);
          break;
        case 'ListMark':
          if (parent?.parent?.name !== 'BulletList') break;
          // Never shown, the dot stands for the space after the dash too, so Backspace after it ends the item.
          if (!reveal && doc.sliceString(node.to, node.to + 1) === ' ') hide(node.from, node.to + 1, spacedBullet);
          else hide(node.from, node.to, bullet);
          break;
        case 'Link': {
          // [text](address): only the text shows, in the link colour.
          const marks = node.node.getChildren('LinkMark');
          if (marks.length >= 2 && doc.sliceString(marks[0]!.from, marks[0]!.to) === '[') {
            hide(marks[0]!.from, marks[0]!.to);
            hide(marks[1]!.from, node.to);
            // The hidden address shows on hover, the way a link's does in a reply.
            if (node.node.getChild('URL') && marks[1]!.from > marks[0]!.to) {
              const source = doc.sliceString(node.from, node.to);
              const label = Decoration.mark({ attributes: { 'data-md-link': source } });
              ranges.push(label.range(marks[0]!.to, marks[1]!.from));
            }
          }
          break;
        }
      }
    },
  });
  return { decorations: Decoration.set([...ranges, ...signs], true), signs: Decoration.set(signs, true) };
}

function preview(reveal: boolean) {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      signs: DecorationSet;

      constructor(view: EditorView) {
        ({ decorations: this.decorations, signs: this.signs } = decorate(view, reveal));
      }

      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          (reveal && (update.selectionSet || update.focusChanged)) ||
          update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          ({ decorations: this.decorations, signs: this.signs } = decorate(update.view, reveal));
        }
      }
    },
    {
      decorations: (plugin) => plugin.decorations,
      eventHandlers: {
        mouseover(event) {
          const label = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-md-link]') : null;
          if (label?.dataset.mdLink) label.title = markdownLinkTitle(label.dataset.mdLink);
        },
      },
    },
  );
  // Signs that never show are stepped over whole, and Backspace takes one out whole (and with it the formatting).
  return reveal ? plugin : [plugin, EditorView.atomicRanges.of((view) => view.plugin(plugin)?.signs ?? Decoration.none)];
}

/** Markdown files in the editor: the signs show on the line being edited. */
const livePreview = preview(true);
/** The message box: the signs never show. */
const typedPreview = preview(false);

const LIST = /^(\s*)((?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/;
const QUOTE = /^(\s*(?:>\s?)+)/;

/** A new line that carries a list on (the next number, an unticked box), or ends it on an empty item. */
function newline(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  const line = state.doc.lineAt(range.from);
  const match = LIST.exec(line.text) ?? QUOTE.exec(line.text);
  if (!match || !range.empty || range.from < line.from + match[0].length) {
    view.dispatch(state.replaceSelection('\n'), { scrollIntoView: true, userEvent: 'input' });
    return true;
  }
  // Enter on an empty item ends the list (or quote): the item's line is left empty, so what comes next is
  // a paragraph of its own and not part of the last item, as Markdown reads a line straight after one.
  if (line.text.slice(match[0].length).trim() === '') {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: '\n' }, selection: { anchor: line.from + 1 }, scrollIntoView: true, userEvent: 'delete' });
    return true;
  }
  // A quote carries on in the next line, as a list does.
  const marker = match[2] === undefined ? '' : match[2].replace(/^\d+/, (n) => String(Number(n) + 1)).replace(/\[[xX]\]/, '[ ]');
  view.dispatch(state.replaceSelection(`\n${match[1]}${marker}`), { scrollIntoView: true, userEvent: 'input' });
  return true;
}

/** Tab and Shift+Tab: list items nest and come back out; elsewhere spaces go in (lib/listIndent.ts). */
const indentKeys = keymap.of([
  { key: 'Tab', run: (view) => (view.dispatch(indentSpec(view.state, false)), true), shift: (view) => (view.dispatch(indentSpec(view.state, true)), true) },
]);

/** Cmd/Ctrl+B and +I: the selection made bold or italic (or the signs put in, ready to type between). */
function wrap(sign: string) {
  return (view: EditorView): boolean => {
    view.dispatch(
      view.state.changeByRange((range) => ({
        changes: [
          { from: range.from, insert: sign },
          { from: range.to, insert: sign },
        ],
        range: EditorSelection.range(range.from + sign.length, range.to + sign.length),
      })),
      { userEvent: 'input' },
    );
    return true;
  };
}

const fromDraft = Annotation.define<boolean>();

export type MarkdownEditorOptions = {
  markdown: boolean;
  text: string;
  placeholder: string;
  disabled: boolean;
  /** Every change to the text; `typed` when it was typed or pasted here, not replaced from outside. */
  onchange: (text: string, pastes: PasteRange[], typed: boolean) => void;
  /** Each key first goes to the message box's own handling (sending, the @ list, earlier messages); one it uses goes no further. */
  onkeydown: (event: KeyboardEvent) => void;
  onpaste: (event: ClipboardEvent) => void;
  /** The text, the cursor or the focus changed. */
  onupdate: () => void;
};

export type MarkdownEditor = {
  field: TextField;
  /** Replaced from outside (another chat's draft, an earlier message, a mention): not a step to undo. */
  setDraft(text: string, pastes: PasteRange[]): void;
  setMarkdown(on: boolean): void;
  setPlaceholder(text: string): void;
  setDisabled(disabled: boolean): void;
  destroy(): void;
};

export function createMarkdownEditor(parent: HTMLElement, options: MarkdownEditorOptions): MarkdownEditor {
  const formatting = new Compartment();
  const hint = new Compartment();
  const editable = new Compartment();
  const editableIf = (on: boolean) => [EditorView.editable.of(on), EditorState.readOnly.of(!on)];

  function mode(on: boolean) {
    if (!on) return [indentKeys, keymap.of([
      { key: 'Enter', run: insertNewline, shift: insertNewline },
      ...standardKeymap,
    ])];
    return [
      indentKeys,
      markdown, syntaxHighlighting(highlight), typedPreview,
      keymap.of([
        { key: 'Enter', run: newline, shift: newline },
        { key: 'Mod-b', run: wrap('**') },
        { key: 'Mod-i', run: wrap('*') },
        ...defaultKeymap,
      ]),
    ];
  }

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        Prec.highest(
          keymap.of([
            {
              any(_view, event) {
                if (event.type !== 'keydown') return false;
                options.onkeydown(event);
                return event.defaultPrevented;
              },
            },
          ]),
        ),
        formatting.of(mode(options.markdown)),
        pastedText,
        history(),
        keymap.of(historyKeymap),
        theme,
        markdownStyles,
        EditorView.lineWrapping,
        hint.of(placeholder(options.placeholder)),
        editable.of(editableIf(!options.disabled)),
        EditorView.contentAttributes.of({ 'aria-label': 'Message', spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' }),
        EditorView.domEventHandlers({
          paste(event) {
            options.onpaste(event);
            return event.defaultPrevented;
          },
          // Dropped files are attached by the message box, not read into the text.
          drop: (event) => !!event.dataTransfer?.files.length,
        }),
        EditorView.updateListener.of((update) => {
          if ((update.docChanged || foldedRanges(update.startState) !== foldedRanges(update.state)) &&
              !update.transactions.some(tr => tr.annotation(fromDraft))) {
            const typed = update.transactions.some((tr) => tr.docChanged && tr.annotation(Transaction.addToHistory) !== false);
            options.onchange(update.state.doc.toString(), pasteRanges(update.state), typed);
          }
          if (update.docChanged || update.selectionSet || update.focusChanged) options.onupdate();
        }),
      ],
    }),
  });

  const field: TextField = {
    element: view.contentDOM,
    value: () => view.state.doc.toString(),
    selection: () => ({ start: view.state.selection.main.from, end: view.state.selection.main.to }),
    insert(text) {
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.insert', scrollIntoView: true });
      view.focus();
    },
    focused: () => view.hasFocus,
    focus: () => view.focus(),
    select(start, end = start) {
      const max = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(start, max), head: Math.min(end, max) }, scrollIntoView: true });
      view.focus();
    },
  };

  return {
    field,
    setDraft(text, pastes) {
      const changed = text !== view.state.doc.toString();
      const previous = pasteRanges(view.state);
      if (!changed && samePastes(previous, pastes)) return;
      const effects = changed ? [] : previous.map(range => unfoldEffect.of(range));
      for (const range of pastes) effects.push(foldEffect.of(range));
      const { anchor, head } = view.state.selection.main;
      const cursor = (pos: number) => pastes.find(r => pos > r.from && pos < r.to)?.to ?? Math.min(pos, text.length);
      view.dispatch({
        changes: changed ? { from: 0, to: view.state.doc.length, insert: text } : undefined,
        selection: { anchor: cursor(anchor), head: cursor(head) },
        effects,
        annotations: [fromDraft.of(true), Transaction.addToHistory.of(false)],
      });
    },
    setMarkdown(on) {
      view.dispatch({ effects: formatting.reconfigure(mode(on)) });
    },
    setPlaceholder(text) {
      view.dispatch({ effects: hint.reconfigure(placeholder(text)) });
    },
    setDisabled(disabled) {
      view.dispatch({ effects: editable.reconfigure(editableIf(!disabled)) });
    },
    destroy: () => view.destroy(),
  };
}

/**
 * Markdown formatted as it is typed, the signs hidden except on the line being
 * edited, for Markdown files in the editor: the same look as the message box.
 */
export const markdownLivePreview = [markdown, syntaxHighlighting(highlight), livePreview, markdownStyles];
/** Enter in a list starts the next item (or ends the list on an empty one). */
export const continueMarkdownList = newline;
