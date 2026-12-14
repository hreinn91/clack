import { EventEmitter } from 'node:events';
import { createWriteStream, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { join } from 'node:path';
import type { LogEntry, LogKind } from '../../shared/protocol.ts';
import { config } from './config.ts';

/** One file per day, one JSON object per line: easy to grep, tail or load elsewhere. */
export const logDir = join(config.dataDir, 'logs');
mkdirSync(logDir, { recursive: true });

/** Emits 'entry' for every line written, for anyone watching the log live. */
export const logBus = new EventEmitter();

const MAX_TEXT = 100_000;
/** The most entries one page of the Logs page can have. */
export const MAX_LOG_PAGE = 2000;
/** The most lines one page looks through, so a search that matches little cannot hold the server up: it carries on next time. */
const MAX_SCAN = 100_000;

function day(ts: number): string {
  const d = new Date(ts);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

function fileFor(ts: number): string {
  return join(logDir, `clack-${day(ts)}.jsonl`);
}

let stream: WriteStream | undefined;
let streamDay = '';
let counter = 0;

function write(entry: LogEntry): void {
  const today = day(entry.ts);
  if (!stream || today !== streamDay) {
    stream?.end();
    stream = createWriteStream(fileFor(entry.ts), { flags: 'a' });
    stream.on('error', (err) => console.warn(`clack: could not write the log: ${err.message}`));
    streamDay = today;
  }
  stream.write(JSON.stringify(entry) + '\n');
}

export function log(fields: Omit<LogEntry, 'id' | 'ts'>): void {
  const ts = Date.now();
  const text = fields.text.length > MAX_TEXT ? `${fields.text.slice(0, MAX_TEXT)}… (cut)` : fields.text;
  const entry: LogEntry = { id: `${ts}-${counter++}`, ts, ...fields, text };
  write(entry);
  logBus.emit('entry', entry);
}

/**
 * Records sign-in activity. Never pass a token or a sign-in code in `text`:
 * the log is readable by every signed-in device, and a wrong token is often a
 * near miss of the real one.
 */
export function logAccess(
  text: string,
  opts: { device?: { id: string; name: string } | null; ip?: string; error?: boolean } = {},
): void {
  log({
    kind: 'access',
    sessionId: '',
    folder: '',
    text,
    ...(opts.device ? { device: opts.device.name, deviceId: opts.device.id } : {}),
    // "::ffff:192.168.1.5" is how an IPv4 address looks on a socket that also takes IPv6.
    ...(opts.ip ? { ip: opts.ip.replace(/^::ffff:/, '') } : {}),
    ...(opts.error ? { error: true } : {}),
  });
}

export type LogQuery = {
  /** Where the page before ended (see LogPage.before): only entries older than that. The newest when missing. */
  before?: string;
  limit: number;
  /** Only these kinds; every kind when missing. */
  kinds?: ReadonlySet<LogKind>;
  /** Only entries with this in their text, folder, device or address, in any case. */
  search?: string;
  /** Only entries from this time on (ms since 1970); reading stops at the first one older. */
  since?: number;
};

export type LogRead = {
  entries: LogEntry[];
  /** Where to carry on for older entries; null when the log begins here. */
  before: string | null;
  /** The reading stopped at `since`: `before` is the first entry older than that. */
  older: boolean;
};

const KINDS: ReadonlySet<string> = new Set<LogKind>(['prompt', 'response', 'tool', 'tool_result', 'permission', 'notice', 'access']);

export function isLogKind(value: string): value is LogKind {
  return KINDS.has(value);
}

const DAY_FILE = /^clack-(\d{4}-\d{2}-\d{2})\.jsonl$/;
/** A place in the log: a day's file and a line in it (the entries before that line come next). */
const PLACE = /^(\d{4}-\d{2}-\d{2}):(\d+)$/;

function matches(entry: LogEntry, query: LogQuery, needle: string): boolean {
  if (query.kinds && !query.kinds.has(entry.kind)) return false;
  if (!needle) return true;
  return (
    entry.text.toLowerCase().includes(needle) ||
    entry.folder.toLowerCase().includes(needle) ||
    !!entry.device?.toLowerCase().includes(needle) ||
    !!entry.ip?.includes(needle)
  );
}

/**
 * One page of the log, read from the day files: the newest entries that match,
 * oldest first, and where to carry on for older ones (null when the log
 * begins there). The files are written as entries come and never change
 * after, so a place in them stays put while newer entries are added.
 */
export function readLogs(query: LogQuery): LogRead {
  const days = readdirSync(logDir)
    .map((name) => DAY_FILE.exec(name)?.[1])
    .filter((name): name is string => !!name)
    .sort();
  const limit = Math.max(1, Math.min(query.limit, MAX_LOG_PAGE));
  const needle = query.search?.trim().toLowerCase() ?? '';
  const place = query.before ? PLACE.exec(query.before) : null;
  if (query.before && !place) throw new Error('Unknown place in the log.');
  // From the day the page before ended on, or from the newest; a day after it is newer.
  let at = place ? days.filter((day) => day <= place[1]!).length - 1 : days.length - 1;
  const found: LogEntry[] = [];
  let scanned = 0;
  for (; at >= 0; at--) {
    const day = days[at]!;
    const lines = readFileSync(join(logDir, `clack-${day}.jsonl`), 'utf8').split('\n');
    let line = place && day === place[1] ? Math.min(Number(place[2]), lines.length) : lines.length;
    while (line > 0) {
      if (found.length === limit || scanned === MAX_SCAN) return { entries: found.reverse(), before: `${day}:${line}`, older: false };
      line--;
      scanned++;
      const text = lines[line];
      if (!text) continue;
      let entry: LogEntry;
      try {
        entry = JSON.parse(text) as LogEntry;
      } catch {
        // A line cut short by a crash, or the one being written right now: skip it.
        continue;
      }
      // Older than asked for: the place stays, for when a longer time is asked for after all.
      if (query.since !== undefined && entry.ts < query.since) return { entries: found.reverse(), before: `${day}:${line + 1}`, older: true };
      if (matches(entry, query, needle)) found.push(entry);
    }
  }
  return { entries: found.reverse(), before: null, older: false };
}
