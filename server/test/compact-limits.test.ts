import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactPresets, MAX_COMPACT_LIMIT, MIN_COMPACT_LIMIT, parseCompactLimit } from '../../shared/compactLimits.mts';

test('sizes as typed', () => {
  assert.equal(parseCompactLimit('350k'), 350_000);
  assert.equal(parseCompactLimit(' 350 K '), 350_000);
  assert.equal(parseCompactLimit('350000'), 350_000);
  assert.equal(parseCompactLimit('350,000'), 350_000);
  assert.equal(parseCompactLimit('350 000 tokens'), 350_000);
  assert.equal(parseCompactLimit('1.5M'), 1_500_000);
  assert.equal(parseCompactLimit('1m'), 1_000_000);
  assert.equal(parseCompactLimit('350'), 350_000, 'a small bare number means thousands');
  assert.equal(parseCompactLimit('100k'), MIN_COMPACT_LIMIT);
});

test('what is not a size, or out of range', () => {
  for (const text of ['', 'auto', 'k', '-200k', '99k', '50000', '11M', '2e5', '200kk', '1.2.3k']) {
    assert.equal(parseCompactLimit(text), undefined, text);
  }
  assert.equal(parseCompactLimit(String(MAX_COMPACT_LIMIT)), MAX_COMPACT_LIMIT);
});

test('the sizes offered fit inside the model', () => {
  assert.deepEqual(compactPresets(1_000_000), [200_000, 300_000, 400_000, 600_000, 800_000]);
  assert.deepEqual(compactPresets(400_000), [100_000, 150_000, 200_000, 300_000]);
  assert.deepEqual(compactPresets(272_000), [100_000, 150_000, 200_000]);
  assert.deepEqual(compactPresets(200_000), [100_000, 150_000], 'one as big as the window is what Auto does');
  assert.deepEqual(compactPresets(), [200_000, 300_000, 400_000, 600_000, 800_000], 'not known yet: the larger ones');
});
