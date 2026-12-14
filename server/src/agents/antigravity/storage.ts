import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CacheInfo, ContextUsage, Stamp } from '../../../../shared/protocol.ts';
import { config } from '../../config.ts';
import type { Fact } from '../../stats/sources.ts';
import { addReport } from '../cache.ts';

const dir = join(config.dataDir, 'antigravity');
export const statsDir = join(dir, 'stats');
export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export type Turn = Stamp & { id: string; plan?: boolean };
export type Usage = {
  inputTokens?: number; outputTokens?: number; thoughtTokens?: number;
  cachedReadTokens?: number; cachedWriteTokens?: number;
};
type Metadata = {
  owned?: boolean;
  title?: string;
  cwd?: string;
  archived?: boolean;
  turns: Turn[];
  context?: ContextUsage;
  cache?: CacheInfo;
};

// Keep only information that ACP replay omits. Messages remain in agy's store.
function path(id: string) {
  if (!uuid.test(id)) throw new Error('Invalid Antigravity conversation id.');
  return join(dir, id + '.json');
}

export function metadata(id: string): Metadata {
  try {
    return JSON.parse(readFileSync(path(id), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { turns: [] };
    throw e;
  }
}

export function save(id: string, patch: Partial<Metadata>) {
  const file = path(id);
  const updated = { ...metadata(id), ...patch };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file + '.tmp', JSON.stringify(updated), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}

export function forget(id: string) {
  rmSync(path(id), { force: true });
  rmSync(join(statsDir, id + '.jsonl'), { force: true });
}

export function imported(id: string) {
  return !metadata(id).owned;
}

export function recordTurn(id: string, cwd: string, turn: Turn, tools: Fact[], usage?: Usage, context?: ContextUsage) {
  const meta = metadata(id);
  const now = Date.now();
  const start = turn.ts ?? now;
  const facts: Fact[] = [['p', start], ...tools, ['a', now, now - start]];
  const model = turn.model ?? 'antigravity';
  if (usage) {
    const read = usage.cachedReadTokens ?? 0;
    const write = usage.cachedWriteTokens ?? 0;
    const uncached = usage.inputTokens ?? 0;
    facts.push(['k', now, model, uncached, usage.outputTokens ?? 0, read, write, usage.thoughtTokens ?? 0]);
    if (usage.cachedReadTokens != null || usage.cachedWriteTokens != null) {
      meta.cache = addReport(meta.cache, 'antigravity', { at: now, model, read, write, uncached });
    }
  }
  save(id, { ...meta, turns: [...meta.turns, turn], archived: false, context });
  mkdirSync(statsDir, { recursive: true, mode: 0o700 });
  appendFileSync(join(statsDir, id + '.jsonl'), JSON.stringify({ cwd, facts }) + '\n', { mode: 0o600 });
}
