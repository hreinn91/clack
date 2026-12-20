import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@codemirror/state';
import { changeAtRow, changeRows, gitLines, revertChange } from '../../web/src/lib/gitLines.ts';

// A click on a changed line's marker: which change it is, and putting it back as the last commit has it.
function setup(original: string, doc: string) {
  const field = gitLines(original);
  const state = EditorState.create({ doc, extensions: field });
  return { field, state, value: state.field(field) };
}

test('a row finds its change, a removal on the row after it', () => {
  const { state, value } = setup('a\nb\nc\nd\ne\n', 'a\nB\nc\ne\nnew\n');
  const rows = value.chunks.map((chunk) => changeRows(state.doc, chunk));
  assert.deepEqual(rows, [{ first: 2, last: 2 }, { first: 4, last: 5 }]);
  assert.equal(changeAtRow(state.doc, value.chunks, 1), -1);
  assert.equal(changeAtRow(state.doc, value.chunks, 2), 0);
  assert.equal(changeAtRow(state.doc, value.chunks, 4), 1, 'd was removed above e');
  assert.equal(changeAtRow(state.doc, value.chunks, 5), 1);
});

test('reverting one change puts back only that one, as one step', () => {
  const original = 'one\ntwo\nthree\nfour\nfive\n';
  let { field, state } = setup(original, 'one\nTWO\nthree\nfive\nsix\n');
  assert.equal(state.field(field).chunks.length, 3, 'two changed, four deleted, six added');
  state = state.update(revertChange(state, state.field(field), 0)!).state;
  assert.equal(state.doc.toString(), 'one\ntwo\nthree\nfive\nsix\n');
  assert.equal(state.field(field).chunks.length, 2, 'the other changes are still there');
  state = state.update(revertChange(state, state.field(field), 1)!).state;
  assert.equal(state.doc.toString(), 'one\ntwo\nthree\nfive\n', 'the added line is taken out');
  state = state.update(revertChange(state, state.field(field), 0)!).state;
  assert.equal(state.doc.toString(), original, 'the deleted line is back');
  assert.deepEqual(state.field(field).lines, [], 'no markers once it matches the last commit again');
  assert.equal(revertChange(state, state.field(field), 0), null);
});

test('reverting keeps a file’s Windows line endings', () => {
  const { field, state } = setup('a\r\nb\r\n', 'a\r\nx\r\n');
  const next = state.update(revertChange(state, state.field(field), 0)!).state;
  assert.equal(next.sliceDoc(), 'a\nb\n'.replaceAll('\n', next.lineBreak));
});
