import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { config } from '../../config.ts';
import { insideRoots } from '../../folders.ts';
import { readPlans } from '../../plans.ts';
import type { AgentBackend, StoredSession } from '../types.ts';
import { Acp, cli, executable, shutdownAll, update } from './acp.ts';
import { Transcript } from './events.ts';
import { AntigravityRun } from './run.ts';
import { cached, capabilities, models, status, usage } from './state.ts';
import { forget, imported, metadata, save, uuid } from './storage.ts';

type Native = { sessionId: string; cwd: string; title?: string; updatedAt?: string };
type Page = { sessions: Native[]; nextCursor?: string };

const conversations = cached(10_000, async () => {
  const found = new Map<string, Native>();
  if (!executable()) return found;
  const acp = new Acp(config.dataDir);
  try {
    await acp.initialize();
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result: Page = await acp.request('session/list', { cursor }, 5000);
      for (const session of result.sessions) {
        if (!uuid.test(session.sessionId) || !session.cwd || !isAbsolute(session.cwd)) continue;
        let cwd = session.cwd;
        try { cwd = realpathSync(cwd); } catch { /* a deleted folder can be restored */ }
        if (insideRoots(cwd)) found.set(session.sessionId, { ...session, cwd });
      }
      if (!result.nextCursor || result.nextCursor === cursor) break;
      cursor = result.nextCursor;
    }
    return found;
  } finally { acp.close(); }
});

function stored(session: Native): StoredSession {
  const meta = metadata(session.sessionId);
  const last = meta.turns.at(-1);
  const lastModified = Math.max(Date.parse(session.updatedAt ?? '') || 0, last?.ts ?? 0);
  return {
    provider: 'antigravity', sessionId: session.sessionId, cwd: meta.cwd ?? session.cwd,
    title: meta.title ?? session.title, archived: !!meta.archived, model: last?.model, effort: last?.effort,
    lastModified, revision: lastModified ? `${lastModified}:${meta.turns.length}` : undefined,
  };
}

async function find(id: string) {
  if (!uuid.test(id)) return;
  const session = (await conversations()).get(id);
  if (session) return stored(session);
  const meta = metadata(id);
  if (meta.owned && meta.cwd && insideRoots(meta.cwd)) return stored({ sessionId: id, cwd: meta.cwd });
}

export const antigravity: AgentBackend = {
  provider: 'antigravity', name: 'Antigravity',
  enabled: () => config.antigravity === 'on' || (config.antigravity === 'auto' && !!executable()),
  status, models, usage, capabilities, find,
  async list() { return [...(await conversations()).values()].map(stored); },

  async history(id, info) {
    const session = info ?? await find(id);
    if (!session || !insideRoots(session.cwd)) throw new Error('Antigravity conversation not found in a Clack folder.');
    const meta = metadata(id);
    const turns = meta.turns.slice();
    const stream = new Transcript(id, turns, readPlans('antigravity', id));
    // A missing workspace still has a conversation. Replay is read-only.
    const cwd = existsSync(session.cwd) ? session.cwd : config.dataDir;
    const acp = new Acp(cwd);
    try {
      await acp.initialize();
      acp.onUpdate = (sessionId, event) => { if (id === sessionId) stream.update(event); };
      await acp.request('session/load', { sessionId: id, cwd, mcpServers: [] }, 45_000);
      stream.finish();
      if (turns.length > meta.turns.length) save(id, { turns });
      return stream.items;
    } finally { acp.close(); }
  },
  async cacheHistory(id) { return metadata(id).cache; },
  async rename(id, title) { save(id, { title }); },
  async setArchived(id, archived) { save(id, { archived }); },
  async fork(id, title) {
    const session = await find(id);
    if (!session) throw new Error('Antigravity conversation not found.');
    const acp = new Acp(session.cwd);
    try {
      const caps = await acp.initialize();
      if (!caps.sessionCapabilities?.fork) throw new Error(update);
      const copy = await acp.request<{ sessionId: string }>('session/fork', { sessionId: id, cwd: session.cwd, mcpServers: [] });
      if (!uuid.test(copy.sessionId) || copy.sessionId === id) throw new Error('Antigravity did not return a new conversation.');
      save(copy.sessionId, { owned: true, cwd: session.cwd, title, turns: metadata(id).turns });
      return copy.sessionId;
    } finally { acp.close(); }
  },
  async remove(id) {
    if (imported(id)) throw new Error('Only Clack-created Antigravity conversations can be deleted.');
    // clean accepts filters as well as IDs. Refuse all ambiguous or unfamiliar previews.
    const preview = await cli(['conversations', 'clean', '--dry-run', id]);
    const ids = preview.split('\n').map(l => l.trim().split(/\s+/)[0]!).filter(s => uuid.test(s));
    if (!/^Matched 1 conversation\(s\) to delete/m.test(preview) || ids.length !== 1 || ids[0] !== id) {
      throw new Error('Antigravity could not confirm a single matching conversation. Nothing was deleted from Antigravity.');
    }
    await cli(['conversations', 'clean', '--yes', id]);
    (await conversations().catch(() => undefined))?.delete(id);
    forget(id);
  },
  run: (host, id, saved) => new AntigravityRun(host, saved ? id : undefined),
  shutdown: shutdownAll,
};
