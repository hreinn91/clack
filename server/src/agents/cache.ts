import type { CacheInfo, Provider } from '../../../shared/protocol.ts';

// The prompt cache of a chat, worked out from what the agents report with
// every request to the model (Claude: tokens read from and written to the
// cache, and for how long it was written; Codex: cached input). Nothing is
// sent to find out: a request to check would cost tokens, and would itself
// renew the cache.

/** One request's cache figures. */
export type CacheReport = { at: number; model?: string; read: number; write: number; uncached: number; ttl?: number };

const MINUTE = 60_000;
/** OpenAI keeps a cached prompt for about 5–10 minutes of quiet (up to an hour off-peak): the low end, as a guide. */
const CODEX_TTL = 5 * MINUTE;
/** Anthropic's shorter lifetime, until a write says which one Claude uses. */
const CLAUDE_TTL = 5 * MINUTE;

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/** How long Claude wrote the cache for (its usage says), or undefined when the request wrote nothing. */
export function claudeTtl(usage: unknown): number | undefined {
  const parts = (usage as { cache_creation?: { ephemeral_1h_input_tokens?: unknown; ephemeral_5m_input_tokens?: unknown } } | null)?.cache_creation;
  if (num(parts?.ephemeral_1h_input_tokens)) return 60 * MINUTE;
  if (num(parts?.ephemeral_5m_input_tokens)) return 5 * MINUTE;
  return undefined;
}

/** One Claude response's usage as a report; undefined when it holds none. */
export function claudeReport(usage: unknown, at: number, model?: string): CacheReport | undefined {
  const u = usage as { input_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown } | null;
  if (!u || typeof u !== 'object') return undefined;
  const ttl = claudeTtl(u);
  return {
    at,
    ...(model ? { model } : {}),
    read: num(u.cache_read_input_tokens),
    write: num(u.cache_creation_input_tokens),
    uncached: num(u.input_tokens),
    ...(ttl ? { ttl } : {}),
  };
}

/** One Codex request's usage (camelCase live, snake_case in its saved log) as a report. */
export function codexReport(usage: unknown, at: number, model?: string): CacheReport | undefined {
  const u = usage as Record<string, unknown> | null;
  if (!u || typeof u !== 'object') return undefined;
  const input = num(u.inputTokens ?? u.input_tokens);
  const cached = num(u.cachedInputTokens ?? u.cached_input_tokens);
  const written = num(u.cacheWriteInputTokens ?? u.cache_write_input_tokens);
  return { at, ...(model ? { model } : {}), read: cached, write: written, uncached: Math.max(0, input - cached - written) };
}

/** What is known after one more request. A request on another provider starts the count over. */
export function addReport(before: CacheInfo | undefined, provider: Provider, report: CacheReport): CacheInfo {
  const same = before?.provider === provider ? before : undefined;
  const ttl = report.ttl ?? same?.ttl ?? (provider === 'claude' ? CLAUDE_TTL : provider === 'codex' ? CODEX_TTL : 0);
  return {
    provider,
    ...((report.model ?? same?.model) ? { model: report.model ?? same?.model } : {}),
    lastAt: report.at,
    ttl,
    ttlKnown: report.ttl !== undefined || (same?.ttlKnown ?? false),
    last: { read: report.read, write: report.write, uncached: report.uncached },
    total: {
      read: (same?.total.read ?? 0) + report.read,
      write: (same?.total.write ?? 0) + report.write,
      uncached: (same?.total.uncached ?? 0) + report.uncached,
      requests: (same?.total.requests ?? 0) + 1,
    },
  };
}

/** A Claude Code transcript's requests in the main conversation (a subagent's have prompts, and caches, of their own). */
export function cacheFromClaude(text: string): CacheInfo | undefined {
  let info: CacheInfo | undefined;
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) continue;
    let entry: { type?: unknown; isSidechain?: unknown; timestamp?: unknown; message?: { id?: unknown; model?: unknown; usage?: unknown } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const id = entry.message?.id;
    if (entry.type !== 'assistant' || entry.isSidechain === true || typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    const at = Date.parse(String(entry.timestamp ?? ''));
    const model = typeof entry.message?.model === 'string' && !entry.message.model.startsWith('<') ? entry.message.model : undefined;
    const report = Number.isNaN(at) ? undefined : claudeReport(entry.message?.usage, at, model);
    if (report) info = addReport(info, 'claude', report);
  }
  return info;
}

/** A Codex thread's saved log: one token count per request, and the model from its turns. */
export function cacheFromCodex(text: string): CacheInfo | undefined {
  let info: CacheInfo | undefined;
  let model: string | undefined;
  for (const line of text.split('\n')) {
    if (!line.includes('token_count') && !line.includes('turn_context')) continue;
    let entry: { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; model?: unknown; info?: { last_token_usage?: unknown } | null } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === 'turn_context' && typeof entry.payload?.model === 'string') model = entry.payload.model;
    if (entry.payload?.type !== 'token_count' || !entry.payload.info?.last_token_usage) continue;
    const at = Date.parse(String(entry.timestamp ?? ''));
    const report = Number.isNaN(at) ? undefined : codexReport(entry.payload.info.last_token_usage, at, model);
    if (report) info = addReport(info, 'codex', report);
  }
  return info;
}
