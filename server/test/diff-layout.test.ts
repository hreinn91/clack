import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDiff } from '../../web/src/lib/diff.ts';
import { splitLines, visibleHunks } from '../../web/src/lib/diffLayout.ts';

test('expands either edge independently and coalesces touching context windows', () => {
  const lines = Array.from({ length: 60 }, (_, i) => i === 19 || i === 39 ? `-old ${i}\n+new ${i}` : ` line ${i}`);
  const hunks = parseDiff('@@ -1,60 +1,60 @@\n' + lines.join('\n'));
  const [a, b] = visibleHunks(hunks, {}, false);
  assert.deepEqual([a!.lines[0]!.old, a!.lines.at(-1)!.new, b!.lines[0]!.old], [17, 23, 37]);
  const expanded = visibleHunks(hunks, { [a!.after]: 13, [b!.before]: 13 }, false);
  assert.equal(expanded.length, 1);
  assert.deepEqual([expanded[0]!.lines[0]!.old, expanded[0]!.lines.at(-1)!.new], [17, 43]);
  const [start] = visibleHunks(hunks, { [a!.before]: 23 }, false);
  assert.equal(start!.lines[0]!.old, 1);
  assert.equal(start!.before, '');
  assert.equal(visibleHunks(hunks, {}, true)[0]!.lines.length, 62);
});

test('split rows align on context and keep missing sides and EOF notes with their version', () => {
  const [hunk] = parseDiff('@@ -2,4 +2,3 @@\n same\n-first\n-second\n+replacement\n end\n\\ No newline at end of file');
  const pairs = splitLines(hunk!.lines);
  assert.deepEqual(pairs.map(r => [r.before?.text, r.after?.text]), [
    ['same', 'same'], ['first', 'replacement'], ['second', undefined], ['end', 'end'],
    ['No newline at end of file', 'No newline at end of file'],
  ]);
});
