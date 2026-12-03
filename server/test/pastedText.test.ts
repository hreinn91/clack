import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState, type Transaction } from '@codemirror/state';
import { history, redo, undo } from '@codemirror/commands';
import { pastedText, pasteRanges } from '../../web/src/lib/pastedText.ts';

test('folds only substantial clipboard input, keeping the complete selected replacement in the draft', () => {
  const pasted = (text: string, userEvent = 'input.paste') => {
    const start = EditorState.create({ doc: 'aXXb', extensions: pastedText });
    const tr = start.update({ changes: { from: 1, to: 3, insert: text }, userEvent });
    assert.equal(tr.state.doc.toString(), 'a' + text + 'b');
    return pasteRanges(tr.state);
  };
  assert.deepEqual(pasted('a\nb\nc'), []);
  assert.deepEqual(pasted('x'.repeat(299)), []);
  assert.deepEqual(pasted('x'.repeat(300)), [{ from: 1, to: 301 }]);
  assert.deepEqual(pasted('a\nb\nc\nd'), [{ from: 1, to: 8 }]);
  assert.deepEqual(pasted('a\nb\nc\nd', 'input.insert'), []);
});

test('one undo restores a folded paste deleted immediately after insertion', () => {
  let state = EditorState.create({ extensions: [history(), pastedText] });
  const target = { get state() { return state; }, dispatch(tr: Transaction) { state = tr.state; } };
  const text = 'a\nb\nc\nd';
  state = state.update({ changes: { from: 0, insert: text }, selection: { anchor: text.length }, userEvent: 'input.paste' }).state;
  state = state.update({ changes: { from: 0, to: text.length }, userEvent: 'delete.backward' }).state;
  assert.ok(undo(target));
  assert.equal(state.doc.toString(), text);
  assert.deepEqual(pasteRanges(state), [{ from: 0, to: text.length }]);
  assert.ok(undo(target));
  assert.equal(state.doc.length, 0);
  assert.ok(redo(target));
  assert.deepEqual(pasteRanges(state), [{ from: 0, to: text.length }]);
});
