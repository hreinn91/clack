import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { LogEntry, LogKind } from '../../shared/protocol.ts';

// The Logs page reads the log a page at a time from the day files, newest
// first, filtered by kind and text, and can go back to the very first entry.

const base = mkdtempSync(join(tmpdir(), 'clack-log-pages-'));
const logs = join(base, 'logs');
mkdirSync(logs, { recursive: true });
process.env.CLACK_DATA_DIR = base;
process.env.CLACK_TOKEN ??= 'test-token';
after(() => rmSync(base, { recursive: true, force: true }));

let n = 0;
const entry = (day: string, kind: LogKind, text: string, extra: Partial<LogEntry> = {}): LogEntry => {
  const ts = Date.parse(`${day}T12:00:00`) + n;
  return { id: `${ts}-${n++}`, ts, sessionId: 's', folder: 'work', kind, text, ...extra };
};
const lines = (entries: LogEntry[]) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';

const first = [entry('2026-11-30', 'prompt', 'Fix the forecast'), entry('2026-11-30', 'tool', 'Read forecast.py'), entry('2026-11-30', 'response', 'Fixed it')];
const second = [
  entry('2026-12-01', 'access', 'Signed in', { sessionId: '', folder: '', device: 'Work laptop', ip: '10.0.0.7' }),
  entry('2026-12-01', 'prompt', 'Add a TEST for rain'),
  entry('2026-12-01', 'tool', 'Edit test_rain.py'),
  entry('2026-12-01', 'tool_result', 'ok'),
  entry('2026-12-01', 'response', 'Added one'),
];
writeFileSync(join(logs, 'clack-2026-11-30.jsonl'), lines(first));
// A line cut short by a crash is passed over.
writeFileSync(join(logs, 'clack-2026-12-01.jsonl'), lines(second.slice(0, 2)) + '{"id":"cut sho\n' + lines(second.slice(2)));
writeFileSync(join(logs, 'notes.txt'), 'not a day file');

const { readLogs } = await import('../src/log.ts');
const texts = (entries: LogEntry[]) => entries.map((e) => e.text);
const everything = [...first, ...second];

test('the newest page, oldest first, and where the one before it starts', () => {
  const page = readLogs({ limit: 3 });
  assert.deepEqual(texts(page.entries), ['Edit test_rain.py', 'ok', 'Added one']);
  assert.ok(page.before);
  assert.deepEqual(readLogs({ limit: 100 }), { entries: everything, before: null, older: false }, 'all of it, and nothing before');
});

test('page by page, back across the days to the first entry, each once', () => {
  const seen: LogEntry[] = [];
  let before: string | null | undefined;
  do {
    const page = readLogs({ limit: 2, ...(before ? { before } : {}) });
    seen.unshift(...page.entries);
    before = page.before;
  } while (before);
  assert.deepEqual(seen, everything);
});

test('filtered by kind and text, a page holds only what is shown', () => {
  assert.deepEqual(texts(readLogs({ limit: 10, kinds: new Set(['prompt']) }).entries), ['Fix the forecast', 'Add a TEST for rain']);
  assert.deepEqual(texts(readLogs({ limit: 1, kinds: new Set(['prompt', 'response']) }).entries), ['Added one']);
  assert.deepEqual(texts(readLogs({ limit: 10, search: 'test' }).entries), ['Add a TEST for rain', 'Edit test_rain.py'], 'in any case');
  assert.deepEqual(texts(readLogs({ limit: 10, search: 'laptop' }).entries), ['Signed in'], "a device's name");
  assert.deepEqual(texts(readLogs({ limit: 10, search: '10.0.0.7' }).entries), ['Signed in'], 'an address');
  assert.deepEqual(readLogs({ limit: 10, search: 'nowhere' }), { entries: [], before: null, older: false });
});

test('since a time: only the entries from then on, and whether there are older ones', () => {
  const day = readLogs({ limit: 100, since: Date.parse('2026-12-01T00:00:00') });
  assert.deepEqual(day.entries, second, "the day before's entries are left out");
  assert.equal(day.older, true);
  // Asked for further back after all, it carries on from there.
  assert.deepEqual(readLogs({ limit: 100, before: day.before! }), { entries: first, before: null, older: false });
  const within = readLogs({ limit: 100, since: second[2]!.ts });
  assert.deepEqual(texts(within.entries), ['Edit test_rain.py', 'ok', 'Added one'], 'it stops partway through a day');
  assert.equal(within.older, true);
  assert.deepEqual(texts(readLogs({ limit: 100, before: within.before! }).entries), ['Fix the forecast', 'Read forecast.py', 'Fixed it', 'Signed in', 'Add a TEST for rain']);
  assert.deepEqual(readLogs({ limit: 100, since: first[0]!.ts }), { entries: everything, before: null, older: false }, 'nothing older than the first entry');
  // Page by page it stops at the same place, and filters still apply.
  const seen: LogEntry[] = [];
  let page = readLogs({ limit: 1, since: second[1]!.ts, kinds: new Set(['prompt', 'response']) });
  seen.unshift(...page.entries);
  while (page.before && !page.older) {
    page = readLogs({ limit: 1, since: second[1]!.ts, kinds: new Set(['prompt', 'response']), before: page.before });
    seen.unshift(...page.entries);
  }
  assert.deepEqual(texts(seen), ['Add a TEST for rain', 'Added one']);
  assert.equal(page.older, true);
});

test('new entries written meanwhile do not move the place of the next page', () => {
  const page = readLogs({ limit: 2 });
  appendFileSync(join(logs, 'clack-2026-12-01.jsonl'), lines([entry('2026-12-01', 'notice', 'Later on')]));
  const next = readLogs({ limit: 2, before: page.before! });
  assert.deepEqual(texts(next.entries), ['Add a TEST for rain', 'Edit test_rain.py']);
  assert.equal(readLogs({ limit: 1 }).entries[0]?.text, 'Later on');
});

test('a place that is not one is refused', () => {
  for (const before of ['yesterday', '2026-12-01', '2026-12-01:-1', '../2026-12-01:3']) {
    assert.throws(() => readLogs({ limit: 2, before }), /Unknown place/, before);
  }
});
