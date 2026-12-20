import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { indentSpec } from '../../web/src/lib/listIndent.ts';

// Tab and Shift+Tab in the message box.
function press(text: string, from: number, to = from, outdent = false) {
  const state = EditorState.create({ doc: text, selection: EditorSelection.range(from, to), extensions: EditorState.allowMultipleSelections.of(true) });
  const next = state.update(indentSpec(state, outdent)).state;
  return { text: next.doc.toString(), from: next.selection.main.from, to: next.selection.main.to };
}

test('Tab on a plain line puts two spaces where the cursor is', () => {
  assert.deepEqual(press('ab', 1), { text: 'a  b', from: 3, to: 3 });
});

test('a bullet item nests under the one above, and Shift+Tab brings it back', () => {
  const doc = '- one\n- two';
  const nested = press(doc, doc.length);
  assert.equal(nested.text, '- one\n  - two');
  assert.equal(nested.from, nested.text.length, 'the cursor stays at the end of the item');
  assert.equal(press(nested.text, nested.text.length, undefined, true).text, doc);
});

test('a numbered item nests in line with the text above it', () => {
  assert.equal(press('1. one\n2. two', 13).text, '1. one\n   2. two');
  assert.equal(press('10. one\n11. two', 15).text, '10. one\n    11. two');
});

test('Shift+Tab goes back to the parent item, past a line carried on under it', () => {
  const doc = '- a\n  - b\n    carried on\n    - c';
  assert.equal(press(doc, doc.length, undefined, true).text, '- a\n  - b\n    carried on\n  - c');
});

test('several lines selected all move, the empty ones and the last untouched line too', () => {
  const doc = 'one\n\ntwo\nthree';
  // From the start of "one" to the start of "three": "three" is not in it.
  assert.equal(press(doc, 0, doc.indexOf('three')).text, '  one\n\n  two\nthree');
  assert.equal(press('  one\n two', 0, 10, true).text, 'one\ntwo');
});

test('Shift+Tab on a plain line takes back up to two spaces', () => {
  assert.equal(press('   x', 4, 4, true).text, ' x');
  assert.equal(press('x', 1, 1, true).text, 'x');
});
