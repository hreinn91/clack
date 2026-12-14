import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Capabilities, ModelOption, PlanUsage } from '../../../../shared/protocol.ts';
import { config } from '../../config.ts';
import { existingFolder, insideDir } from '../../folders.ts';
import { usageBus } from '../bus.ts';
import { ANTIGRAVITY_TOOLS } from '../clackTools.ts';
import { checkSandbox, cli, executable, missing, signIn, update } from './acp.ts';

const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// agy models lists a row per thinking level. ACP accepts the base model and
// thought_level separately. Keep unrelated names (including hyphens) intact.
export function parseModels(output: string): ModelOption[] {
  const models = new Map<string, ModelOption>();
  for (const line of output.trim().split('\n')) {
    const [id, label] = line.trim().split('\t');
    if (!id || !label || !/^[\w.:-]+$/.test(id)) continue;
    const suffix = id.split('-').at(-1)!;
    const effort = levels.includes(suffix) && /\([^()]+\)$/.test(label) ? suffix : undefined;
    const value = effort ? id.slice(0, -effort.length - 1) : id;
    const model = models.get(value) ?? {
      provider: 'antigravity', value, label: effort ? label.replace(/\s*\([^()]+\)$/, '') : label,
      description: 'Google Antigravity', efforts: [] as string[], ...(effort ? { defaultEffort: effort } : {}),
    };
    if (effort && !model.efforts.includes(effort)) model.efforts.push(effort);
    models.set(value, model);
  }
  return [...models.values()].map(m => ({ ...m, efforts: m.efforts.sort((a, b) => levels.indexOf(a) - levels.indexOf(b)) }));
}

type Bucket = { id: string; name: string; window?: string; remaining_fraction?: number; reset_time?: string };
type Group = { name: string; buckets: Bucket[] };
let tier: string | undefined;
export function noteTier(name?: string) {
  if (name) tier = name;
}

export function parseUsage(output: string): PlanUsage {
  const groups: Group[] = JSON.parse(output).command?.data?.groups ?? [];
  const windows = groups.flatMap(group => (group.buckets ?? []).flatMap(b => {
    if (typeof b.remaining_fraction !== 'number') return [];
    const resetsAt = Date.parse(b.reset_time ?? '');
    const label = [group.name, b.name?.replace(/ remaining$/i, '') || b.window].filter(Boolean).join(' · ');
    return [{ id: b.id, label, used: Math.round(Math.max(0, Math.min(1, 1 - b.remaining_fraction)) * 1000) / 10,
      ...(resetsAt ? { resetsAt } : {}) }];
  }));
  return { provider: 'antigravity', available: windows.length > 0, plan: tier, windows, fetchedAt: Date.now() };
}

// Share concurrent probes across tabs. Polling the sidebar must never start a model turn.
export function cached<T>(ms: number, read: () => Promise<T>) {
  let value: Promise<T> | undefined;
  let expires = 0;
  let pending = false;
  return (fresh = false) => {
    if (!value || (!pending && (fresh || expires <= Date.now()))) {
      pending = true;
      value = read().finally(() => { pending = false; expires = Date.now() + ms; });
    }
    return value;
  };
}

const signedIn = cached(60_000, async () => {
  if (!executable()) return { available: false, reason: missing };
  try {
    const status = await cli(['login', '--status'], 4000);
    if (/not (logged|signed) in|unauthenticated/i.test(status)) return { available: false, reason: signIn };
    return { available: true };
  } catch {
    return { available: false, reason: signIn };
  }
});

const sandbox = cached(300_000, checkSandbox);
export const models = cached(300_000, async () => {
  const list = parseModels(await cli(['models']));
  if (!list.length) throw new Error(update);
  return list;
});

export async function status(fresh = false) {
  const auth = await signedIn(fresh);
  if (!auth.available) return auth;
  try {
    await Promise.all([models(fresh), sandbox(fresh)]);
    return { available: true, plan: tier };
  } catch (e) {
    return { available: false, reason: e instanceof Error ? e.message : update };
  }
}

export const usage = cached(60_000, async (): Promise<PlanUsage> => {
  const auth = await signedIn();
  if (!auth.available) return { provider: 'antigravity', available: false, windows: [], fetchedAt: Date.now(), error: auth.reason };
  const output = await cli(['usage', '--json']);
  let current: PlanUsage;
  try { current = parseUsage(output); }
  catch { throw new Error('Antigravity returned an unrecognized usage report. Check agy usage --json on the server.'); }
  usageBus.emit('changed', current);
  return current;
});

const observed = new Map<string, { tools: Set<string>; commands: Capabilities['commands']; seenAt: number }>();

export function observe(cwd: string, tool?: string, commands?: Capabilities['commands']) {
  const state = observed.get(cwd) ?? { tools: new Set<string>(), commands: [], seenAt: 0 };
  if (tool && !tool.startsWith('mcp__')) state.tools.add(tool);
  if (commands) state.commands = commands;
  state.seenAt = Date.now();
  observed.set(cwd, state);
}

// The Tools page may be opened before anyone has run an agent in this directory.
async function descriptionFile(root: string, file: string) {
  const path = await realpath(file);
  if (!insideDir(path, root)) return '';
  const info = await stat(path);
  return info.isFile() && info.size <= 1_000_000 ? readFile(path, 'utf8') : '';
}

export async function capabilities(folder: string): Promise<Capabilities> {
  const cwd = folder ? await existingFolder(folder) : config.sessionsDir;
  const seen = folder ? observed.get(cwd) : {
    tools: new Set([...observed.values()].flatMap(s => [...s.tools])),
    commands: [] as Capabilities['commands'],
    seenAt: Math.max(0, ...[...observed.values()].map(s => s.seenAt)),
  };
  const skills: Capabilities['skills'] = [];
  const mcpServers: Capabilities['mcpServers'] = [{
    name: 'clack', scope: 'plugin', status: 'configured',
    tools: ANTIGRAVITY_TOOLS.map(t => ({ name: t.name, description: t.description })),
  }];
  // Only surface names and descriptions. Don't start third-party processes or return their env/args.
  for (const [source, root] of [
    ['plugin', config.pluginDir], ['user', join(homedir(), '.gemini', 'config')],
    ['project', join(cwd, '.agents')], ['project', join(cwd, '.agent')],
  ] as const) {
    const dir = join(root, 'skills');
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const body = await descriptionFile(root, join(dir, entry.name, 'SKILL.md')).catch(() => '');
      if (!body) continue;
      const description = /^description:\s*(.+)$/m.exec(body)?.[1] ?? '';
      skills.push({ name: entry.name, description, source, invocable: false });
    }
    if (source === 'plugin') continue;
    try {
      const file = JSON.parse(await descriptionFile(root, join(root, 'mcp_config.json')));
      for (const name of Object.keys(file.mcpServers ?? {})) {
        mcpServers.push({ name, scope: source, status: file.mcpServers[name]?.disabled ? 'disabled' : 'configured', tools: [] });
      }
    } catch { /* optional configuration */ }
  }
  return {
    provider: 'antigravity', folder: folder || null, measuredAt: Date.now(), mcpServers, skills,
    agents: [], commands: seen?.commands ?? [],
    ...(seen?.tools.size ? { tools: { names: [...seen.tools].sort(), seenAt: seen.seenAt } } : {}),
  };
}
