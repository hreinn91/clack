import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@codemirror/state';
import { gitLines } from '../../web/src/lib/gitLines.ts';

function marks(original: string, doc: string) {
  const field = gitLines(original);
  return EditorState.create({ doc, extensions: field }).field(field).lines;
}

test('line markers distinguish inserts, edits and removals, including short unchanged lines', () => {
  assert.deepEqual(marks('a\nb\nc\nd\ne\n', 'a\nB\nc\nxx\nd\n'), [
    { first: 2, last: 2, kind: 'modified' },
    { first: 4, last: 4, kind: 'added' },
    { first: 6, last: 6, kind: 'deleted' },
  ]);
  assert.deepEqual(marks('old\nkeep\n', 'keep\n'), [{ first: 1, last: 1, kind: 'deleted' }]);
  assert.deepEqual(marks('one\ntwo', 'one'), [{ first: 1, last: 1, kind: 'deletedAfter' }]);
  assert.deepEqual(marks('one', 'one\ntwo'), [{ first: 2, last: 2, kind: 'added' }]);
  assert.deepEqual(marks('old', ''), [{ first: 1, last: 1, kind: 'deleted' }]);
  assert.deepEqual(marks('one\ntwo\nthree\nfour\n', 'one\ntwo!\nfour\n'), [
    { first: 2, last: 2, kind: 'modified' }, { first: 3, last: 3, kind: 'deleted' },
  ]);
  assert.deepEqual(marks('one\ntwo\nthree', 'one\ntwo!'), [
    { first: 2, last: 2, kind: 'modified' }, { first: 2, last: 2, kind: 'deletedAfter' },
  ]);
});

test('new files exclude the trailing cursor row and CRLF alone does not count as an edit', () => {
  assert.deepEqual(marks('', ''), []);
  assert.deepEqual(marks('', 'a\nb\n'), [{ first: 1, last: 2, kind: 'added' }]);
  assert.deepEqual(marks('a\nb\n', 'a\r\nb\r\n'), []);
  assert.deepEqual(marks('a\r\nb\r\n', 'a\nb\n'), []);
});

test('line markers move with unsaved edits and disappear when the text matches again', () => {
  const doc = 'line one\nline two\nline three\n';
  const field = gitLines(doc);
  let state = EditorState.create({ doc, extensions: field });
  const edit = (from: number, to: number, insert: string) => {
    state = state.update({ changes: { from, to, insert } }).state;
    return state.field(field).lines;
  };
  assert.deepEqual(edit(9, 9, 'changed '), [{ first: 2, last: 2, kind: 'modified' }]);
  assert.deepEqual(edit(0, 0, 'new\n'), [
    { first: 1, last: 1, kind: 'added' }, { first: 3, last: 3, kind: 'modified' },
  ]);
  assert.deepEqual(edit(0, state.doc.length, doc), []);
});
