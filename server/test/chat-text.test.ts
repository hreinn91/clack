import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchBlocks, type TextBlock } from '../../web/src/lib/chatText.ts';

const block = (node: string, text: string): TextBlock<string> => ({ text, origins: [{ node, at: 0 }] });

test('folded results keep their reading order and exact offsets, even after long output', () => {
  const prefix = 'x'.repeat(29_900);
  const blocks = [block('prompt', 'needle'), block('tool', prefix + 'NEEDLE\nneedle'), block('response', 'Needle')];
  const hits = [...matchBlocks(blocks, 'needle', false)];
  assert.deepEqual(hits.map(hit => hit.from.node), ['prompt', 'tool', 'tool', 'response']);
  assert.deepEqual(hits.map(hit => hit.from.offset), [0, prefix.length, prefix.length + 7, 0]);
  assert.equal(hits[2]!.to.offset, prefix.length + 13);
  assert.equal(hits[1]!.before.length, 48);
  assert.equal(hits[2]!.after, '');
  assert.equal([...matchBlocks(blocks, 'needle', true)].length, 2);
});

test('Find spans inline formatting, keeps punctuation literal and respects block boundaries', () => {
  const blocks = [
    { text: 'one\n  [two]', origins: [{ node: 'plain', at: 0 }, { node: 'bold', at: 6 }] },
    block('result', 'three'),
  ];
  const [hit] = matchBlocks(blocks, 'one [two]', true);
  assert.deepEqual(hit?.from, { node: 'plain', offset: 0 });
  assert.deepEqual(hit?.to, { node: 'bold', offset: 5 });
  assert.equal(hit?.text, 'one [two]');
  assert.deepEqual([...matchBlocks(blocks, '[two] three', false)], []);
  assert.deepEqual([...matchBlocks(blocks, '  ', false)], []);
});
