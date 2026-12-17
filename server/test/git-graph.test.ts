import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutGraph, type GraphRow } from '../../web/src/lib/gitGraph.ts';

// The commit graph beside the Git history (web/src/lib/gitGraph.ts): which
// lane each commit's dot is in, and the lines into and out of it.

const lines = (row: GraphRow, half: 'top' | 'bottom') =>
  row.lines.filter((line) => line.half === half).map((line) => `${line.from}>${line.to}`).sort();

test('a straight history is one lane, the line ending at the first commit', () => {
  const rows = layoutGraph([
    { sha: 'c', parents: ['b'] },
    { sha: 'b', parents: ['a'] },
    { sha: 'a', parents: [] },
  ]);
  assert.deepEqual(rows.map((row) => row.lane), [0, 0, 0]);
  assert.deepEqual(lines(rows[0]!, 'top'), [], 'nothing above the newest');
  assert.deepEqual(lines(rows[0]!, 'bottom'), ['0>0']);
  assert.deepEqual(lines(rows[2]!, 'bottom'), [], 'nothing below the first');
  assert.equal(new Set(rows.map((row) => row.color)).size, 1);
  assert.deepEqual(rows.map((row) => row.width), [1, 1, 1]);
});

test('a merge: the branch gets a lane and colour of its own, and joins again where it started', () => {
  //  m        merge of wind into main
  //  | w      wind speed
  //  r |      rain gauge
  //  |/
  //  s        start
  const rows = layoutGraph([
    { sha: 'm', parents: ['r', 'w'] },
    { sha: 'w', parents: ['s'] },
    { sha: 'r', parents: ['s'] },
    { sha: 's', parents: [] },
  ]);
  const [m, w, r, s] = rows as [GraphRow, GraphRow, GraphRow, GraphRow];
  assert.deepEqual(lines(m, 'bottom'), ['0>0', '0>1'], 'two lines out of the merge');
  assert.equal(w.lane, 1);
  assert.notEqual(w.color, m.color);
  assert.equal(r.lane, 0);
  assert.equal(r.color, m.color, 'the first parent keeps the colour');
  assert.deepEqual(lines(r, 'bottom'), ['0>0', '1>1'], 'the branch goes past rain gauge');
  assert.deepEqual(lines(w, 'bottom'), ['0>0', '1>1'], 'wind speed carries on in its lane, and main goes past');
  assert.equal(s.lane, 0);
  assert.deepEqual(lines(s, 'top'), ['0>0', '1>0'], 'both lanes end at start');
  assert.equal(s.width, 2);
});

test('branch tips not merged yet start lanes of their own, which are used again once free', () => {
  const rows = layoutGraph([
    { sha: 'a2', parents: ['a1'] },
    { sha: 'b1', parents: ['base'] },
    { sha: 'a1', parents: ['base'] },
    { sha: 'base', parents: ['root'] },
    { sha: 'c1', parents: ['root'] },
    { sha: 'root', parents: [] },
  ]);
  assert.deepEqual(rows.map((row) => row.lane), [0, 1, 0, 0, 1, 0]);
  assert.equal(new Set(rows.slice(0, 2).map((row) => row.color)).size, 2);
  assert.notEqual(rows[4]!.color, rows[1]!.color, 'a new branch gets a new colour, even in a lane used before');
});

test('commits without parents listed (a filtered history) are dots in one lane', () => {
  const rows = layoutGraph([{ sha: 'x' }, { sha: 'y' }]);
  assert.deepEqual(rows.map((row) => row.lane), [0, 0]);
});
