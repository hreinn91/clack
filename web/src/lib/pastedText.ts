import { EditorState, type StateEffect } from '@codemirror/state';
import { codeFolding, foldedRanges, foldEffect, unfoldEffect } from '@codemirror/language';
import { invertedEffects, isolateHistory } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import type { PasteRange } from '../../../shared/protocol';

export function pasteRanges(state: EditorState): PasteRange[] {
  const ranges: PasteRange[] = [];
  for (let cursor = foldedRanges(state).iter(); cursor.value; cursor.next()) {
    ranges.push({ from: cursor.from, to: cursor.to });
  }
  return ranges;
}

// Folding only changes the editor's presentation. Copy, undo, drafts and sending
// all use the original document, including the text behind each button.
export const pastedText = [
  codeFolding({
    preparePlaceholder(state, { from, to }) {
      const lines = state.doc.lineAt(to).number - state.doc.lineAt(from).number + 1;
      return lines > 1 ? `${lines.toLocaleString()} lines` : `${(to - from).toLocaleString()} characters`;
    },
    placeholderDOM(view, _defaultClick, size: string) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pasted-text';
      button.textContent = `Pasted text · ${size}`;
      button.title = 'Expand pasted text';
      button.setAttribute('aria-label', `Expand pasted text, ${size}`);
      button.setAttribute('aria-expanded', 'false');
      button.onclick = () => {
        // Several pastes may be adjacent on one visual line. Match this exact widget.
        const position = view.posAtDOM(button);
        foldedRanges(view.state).between(position, position, (from, to) => {
          if (from !== position) return;
          view.dispatch({ effects: unfoldEffect.of({ from, to }), selection: { anchor: from }, scrollIntoView: true });
          view.focus();
          return false;
        });
      };
      return button;
    },
  }),
  EditorView.atomicRanges.of(view => foldedRanges(view.state)),
  EditorState.transactionExtender.of(tr => {
    if (!tr.isUserEvent('input.paste')) return null;
    const effects: StateEffect<PasteRange>[] = [];
    tr.changes.iterChanges((_a, _b, from, to, inserted) => {
      if (inserted.lines >= 4 || inserted.length >= 300) effects.push(foldEffect.of({ from, to }));
    });
    // A quick keystroke or Backspace after a paste must remain its own undo step.
    return effects.length ? { effects, annotations: isolateHistory.of('full') } : null;
  }),
  // Deleting a chip (including undoing its paste) restores the chip on undo/redo.
  invertedEffects.of(tr => {
    const effects: StateEffect<PasteRange>[] = [];
    tr.changes.iterChangedRanges((start, end) => {
      if (start === end) return;
      foldedRanges(tr.startState).between(start, end, (from, to) => {
        if (from >= start && to <= end) effects.push(foldEffect.of({ from, to }));
      });
    });
    return effects;
  }),
  EditorView.baseTheme({
    '.pasted-text': {
      display: 'inline-flex', alignItems: 'center', gap: '0.35em', verticalAlign: 'baseline',
      padding: '0 0.6em', border: '1px solid var(--border-strong)', borderRadius: '6px',
      background: 'var(--sunken)', color: 'var(--text)', font: 'inherit', fontSize: '0.85em',
      lineHeight: '1.55', cursor: 'pointer',
    },
    '.pasted-text::before': { content: '"▸"', color: 'var(--muted)' },
    '.pasted-text:hover, .pasted-text:focus-visible': { borderColor: 'var(--accent)', background: 'var(--accent-soft)' },
  }),
];
