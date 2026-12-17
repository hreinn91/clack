import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PlanCard, PlanItem, Provider, SessionSummary } from '../../shared/protocol.ts';
import { segmentsOf } from './chats.ts';
import { config } from './config.ts';

const snapshots = join(config.dataDir, 'plans');
const library = join(snapshots, 'library');
const marker = join(library, '.imported');
export const plansBus = new EventEmitter();
export type PlanSource = Pick<PlanCard, 'chatId' | 'chatTitle' | 'folder'>;
type Entry = { card: PlanCard; plan: PlanItem };
const valid = /^[a-f0-9]{64}$/;
const pathFor = (id: string) => join(library, id + '.json');

// Only the summaries stay in memory. A deleted entry is a null marker so a
// later progress update for that turn cannot put it back in the library.
const cards = new Map<string, PlanCard | null>();
let loading: Promise<void> | undefined;

function write(id: string, entry: Entry | null) {
  mkdirSync(library, { recursive: true });
  const path = pathFor(id);
  writeFileSync(path + '.tmp', JSON.stringify(entry), { mode: 0o600 });
  renameSync(path + '.tmp', path);
  cards.set(id, entry?.card ?? null);
}

function summarize(plan: PlanItem) {
  const lines = plan.markdown?.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean) ?? [];
  const heading = lines.find(line => /^#\s+/.test(line)) ?? lines[0];
  const clean = (line: string) => line.replace(/^(?:#+|[-*+])\s+/, '').replace(/(\*\*|__|`)/g, '');
  const title = clean(heading || plan.steps[0]?.label || 'Untitled plan');
  const rest = heading ? lines.filter(line => line !== heading).map(clean) : plan.steps.slice(1).map(step => step.label);
  return { title: title.slice(0, 120), excerpt: rest.join(' · ').slice(0, 200) };
}

export function keepPlan(snapshot: string, provider: Provider, plan: PlanItem, source: PlanSource, importedAt?: number) {
  if (!plan.markdown?.trim() && !plan.steps.length) return;
  const id = createHash('sha256').update(snapshot + '/' + plan.id).digest('hex');
  // The first update after a restart can come before anyone opens Plans.
  if (!cards.has(id) && existsSync(pathFor(id))) {
    const saved: Entry | null = JSON.parse(readFileSync(pathFor(id), 'utf8'));
    cards.set(id, saved?.card ?? null);
  }
  const previous = cards.get(id);
  if (previous === null || (importedAt !== undefined && cards.has(id))) return;
  const card: PlanCard = {
    id, ...source, provider, model: plan.model, updated: importedAt ?? Date.now(), ...summarize(plan),
    ...(previous?.renamed ? { title: previous.title, renamed: true } : {}),
    written: !!plan.markdown?.trim(),
    total: plan.steps.length,
    completed: plan.steps.filter(step => step.status === 'completed').length,
  };
  write(id, { card, plan });
  if (importedAt === undefined) plansBus.emit('changed', id);
}

async function entryFor(id: string): Promise<Entry | null> {
  if (!valid.test(id)) return null;
  try {
    return JSON.parse(await readFile(pathFor(id), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function savedPlan(id: string): Promise<PlanItem | undefined> {
  return (await entryFor(id))?.plan;
}

/** Keep the read and write together so a live update or deletion cannot slip between them. */
export function renamePlan(id: string, name: unknown): PlanCard | undefined {
  const title = typeof name === 'string' ? name.trim() : '';
  if (!title || title.length > 120 || /[\x00-\x1f\x7f]/.test(title)) {
    throw new RangeError('Enter a single-line plan name of up to 120 characters.');
  }
  if (!valid.test(id) || !existsSync(pathFor(id))) return;
  const entry: Entry | null = JSON.parse(readFileSync(pathFor(id), 'utf8'));
  if (!entry) return;
  entry.card.title = title;
  entry.card.renamed = true;
  write(id, entry);
  plansBus.emit('changed', id);
  return entry.card;
}

export async function removePlan(id: string): Promise<boolean> {
  if (!(await entryFor(id))) return false;
  write(id, null);
  plansBus.emit('changed', id);
  return true;
}

type Summaries = () => Promise<Pick<SessionSummary, 'sessionId' | 'title' | 'folder' | 'provider'>[]>;

/** Also used before deleting an old chat if the library hasn't been opened yet. */
export async function importSnapshot(file: string, source: PlanSource) {
  const match = /^(claude|codex|antigravity)-[a-f0-9]{64}\.json$/.exec(file);
  if (!match || existsSync(marker)) return;
  const path = join(snapshots, file);
  try {
    const updated = (await stat(path)).mtimeMs;
    const plans: Record<string, PlanItem> = JSON.parse(await readFile(path, 'utf8'));
    for (const plan of Object.values(plans)) {
      keepPlan(file, match[1] as Provider, plan, source, plan.ts ?? updated);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    if (!(err instanceof SyntaxError)) throw err;
    console.warn('clack: could not read saved plans:', err);
  }
}

/** Existing installations already have per-provider replay snapshots. Import
 * those once, without opening any transcripts or starting either agent. */
async function loadCards(summaries: Summaries) {
  mkdirSync(library, { recursive: true });
  for (const file of await readdir(library)) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const id = file.slice(0, -5);
    try {
      const entry = await entryFor(id);
      // A live update or deletion during the read wins.
      if (!cards.has(id)) cards.set(id, entry?.card ?? null);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      console.warn('clack: could not read plan card', file, err);
    }
  }
  if (existsSync(marker)) return;
  const sources = new Map<string, PlanSource>();
  for (const chat of await summaries()) {
    for (const segment of segmentsOf(chat.sessionId) ?? [{ provider: chat.provider, sessionId: chat.sessionId }]) {
      sources.set(snapshotName(segment.provider, segment.sessionId), {
        chatId: chat.sessionId, chatTitle: chat.title, folder: chat.folder,
      });
    }
  }
  for (const file of await readdir(snapshots)) {
    await importSnapshot(file, sources.get(file) ?? {});
  }
  writeFileSync(marker, '', { mode: 0o600 });
}

export function snapshotName(provider: Provider, sessionId: string): string {
  return provider + '-' + createHash('sha256').update(sessionId).digest('hex') + '.json';
}

export async function listPlans(summaries: Summaries): Promise<PlanCard[]> {
  loading ??= loadCards(summaries).catch(err => { loading = undefined; throw err; });
  await loading;
  return [...cards.values()].filter((card): card is PlanCard => !!card).sort((a, b) => b.updated - a.updated);
}
