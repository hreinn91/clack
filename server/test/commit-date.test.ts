import assert from 'node:assert/strict';
import test from 'node:test';
import { commitDate } from '../../web/src/lib/format.ts';

// The Git history panel's dates: the time for today and yesterday, the day for
// this year, and the year as well for older commits.
test('commit dates are short, as IDEs list them', () => {
  const now = new Date(2026, 11, 17, 16, 0).getTime();
  const time = (at: Date) => at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const today = new Date(2026, 11, 17, 15, 23);
  assert.equal(commitDate(today.getTime(), now), `Today ${time(today)}`);
  const yesterday = new Date(2026, 11, 16, 9, 2);
  assert.equal(commitDate(yesterday.getTime(), now), `Yesterday ${time(yesterday)}`);
  const earlier = new Date(2026, 1, 14, 15, 23);
  assert.match(commitDate(earlier.getTime(), now), /14/);
  assert.ok(commitDate(earlier.getTime(), now).endsWith(time(earlier)));
  const older = new Date(2025, 11, 14, 15, 23);
  assert.match(commitDate(older.getTime(), now), /2025/);
  assert.ok(!commitDate(older.getTime(), now).includes(time(older)));
});
