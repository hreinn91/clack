import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { ContextDetail, ContextUsage, PermissionDecision } from '../../../../shared/protocol.ts';
import { config } from '../../config.ts';
import { insideDir } from '../../folders.ts';
import { isAttachment, MAX_UPLOAD_BYTES } from '../../uploads.ts';
import { issueToolToken } from '../clackTools.ts';
import type { AgentRun, RunHost } from '../types.ts';
import { Acp, update } from './acp.ts';
import { Transcript } from './events.ts';
import { Permissions } from './permissions.ts';
import { noteTier, observe, usage } from './state.ts';
import { metadata, recordTurn, save, uuid, type Turn, type Usage } from './storage.ts';

type Option = { id: string; currentValue: string; options: { value: string }[] };
type Session = {
  sessionId?: string; configOptions: Option[];
  modes: { availableModes: { id: string }[] };
  _meta?: { antigravity?: { tier?: { name?: string } } };
};

function tools(chatId: string, token: string) {
  const host = ['0.0.0.0', '::'].includes(config.host) ? '127.0.0.1' : config.host;
  const url = `http://${host.includes(':') ? '[' + host + ']' : host}:${config.port}/api/agent-tools`;
  return [{
    name: 'clack', command: process.execPath, args: [join(config.pluginDir, 'mcp', 'clack-tools.mjs')],
    env: Object.entries({ CLACK_TOOLS_URL: url, CLACK_TOOLS_TOKEN: token, CLACK_CHAT_ID: chatId }).map(([name, value]) => ({ name, value })),
  }];
}

const images: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

async function blocks(host: RunHost, text: string, image: boolean) {
  const prompt: object[] = [{ type: 'text', text }];
  const attachments = text.split('\n\nAttached files:\n')[1]?.split('\n\n')[0];
  if (!image || !attachments) return prompt;
  for (const line of attachments.split('\n')) {
    if (!line.startsWith('- ')) continue;
    const path = resolve(host.cwd, line.slice(2).trim());
    const mimeType = images[extname(path).toLowerCase()];
    if (!mimeType) continue;
    const file = await realpath(path).catch(() => undefined);
    if (!file || (!insideDir(file, host.cwd) && !isAttachment(file, host.cwd, host.chatId))) continue;
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_UPLOAD_BYTES) continue;
    prompt.push({ type: 'image', mimeType, data: await readFile(file, 'base64') });
  }
  return prompt;
}

async function configure(acp: Acp, sessionId: string, session: Session, host: RunHost) {
  let options = session.configOptions;
  if (!options || host.mode === 'auto') throw new Error(update);
  for (const [configId, value] of [['model', host.model], ['thought_level', host.effort]] as const) {
    if (!value) continue;
    const option = options.find(o => o.id === configId);
    if (!option?.options.some(o => o.value === value)) throw new Error(`Antigravity does not offer ${value} here. Refresh the models and choose again.`);
    if (option.currentValue !== value) {
      const result = await acp.request<{ configOptions: Option[] }>('session/set_config_option', { sessionId, configId, value });
      options = result.configOptions;
      if (options.find(o => o.id === configId)?.currentValue !== value) throw new Error(`Antigravity did not select ${value}.`);
    }
  }
  const modeId = host.mode === 'acceptEdits' ? 'accept-edits' : host.mode;
  if (!session.modes?.availableModes.some(m => m.id === modeId)) throw new Error(update);
  await acp.request('session/set_mode', { sessionId, modeId });
  const current = (id: string) => options.find(o => o.id === id)?.currentValue;
  host.setActiveModel(current('model'));
  return { model: current('model'), effort: current('thought_level') };
}

/** A fresh worker per turn lets permissions (especially Plan) and the MCP token
 * expire together. session/resume reuses the native conversation without replay. */
export class AntigravityRun implements AgentRun {
  readonly provider = 'antigravity';
  readonly compactPending = false;
  readonly runningTasks = 0;
  sessionId: string | undefined;
  private host: RunHost;
  private permissions: Permissions;
  private worker?: Acp;
  private cancelled = false;
  private active = false;
  context?: ContextUsage;
  private model?: string;
  private measuredAt?: number;

  constructor(host: RunHost, id?: string) {
    this.host = host;
    this.sessionId = id;
    this.permissions = new Permissions(host);
    if (id) {
      const meta = metadata(id);
      this.context = meta.context;
      this.model = meta.turns.at(-1)?.model;
      this.measuredAt = meta.turns.at(-1)?.ts;
    }
  }

  get alive() { return !!this.worker; }
  get saved() { return !!this.sessionId; }

  async prompt(id: string, text: string) {
    const host = this.host;
    const started = Date.now();
    this.cancelled = false;
    const acp = new Acp(host.cwd, host.mode !== 'plan');
    this.worker = acp;
    const grant = issueToolToken(host.chatId);
    let stream: Transcript | undefined;
    let turn: Turn | undefined;
    let complete = false;
    try {
      const caps = await acp.initialize();
      const sessionId = this.sessionId;
      if (sessionId && !caps.sessionCapabilities?.resume) throw new Error(update);
      acp.onUpdate = (session, event) => {
        if (event.sessionUpdate === 'available_commands_update' && Array.isArray(event.availableCommands)) {
          observe(host.cwd, undefined, event.availableCommands);
        }
        if (session !== this.sessionId || !this.active) return;
        if (event.sessionUpdate === 'current_mode_update' && event.currentModeId !== (host.mode === 'acceptEdits' ? 'accept-edits' : host.mode)) {
          acp.close(new Error('Antigravity changed its permission mode. Choose a mode in Clack before continuing.'));
          return;
        }
        stream?.update(event);
      };
      acp.onRequest = (method, params, respond) => {
        if (!this.active || this.cancelled || params.sessionId !== this.sessionId) {
          return respond(method === 'elicitation/create' ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } });
        }
        if (method === 'elicitation/create') return this.permissions.question(params, respond);
        this.permissions.ask(params, respond);
      };
      const session = await acp.request<Session>(sessionId ? 'session/resume' : 'session/new', {
        cwd: host.cwd, mcpServers: tools(host.chatId, grant.token), ...(sessionId ? { sessionId } : {}),
        ...(caps._meta?.antigravity?.systemPrompt?.append ? {
          _meta: { antigravity: { systemPrompt: { append: 'You are working in Clack. Use the clack MCP server for update_steps, artifacts and child chats. Use read_skill for artifacts, delegate or mermaid-diagrams instructions. Stay inside the workspace. Respect the selected permission mode.' } } },
        } : {}),
      });
      const native = sessionId ?? session.sessionId;
      if (!native || !uuid.test(native) || (session.sessionId && session.sessionId !== native)) throw new Error(update);
      noteTier(session._meta?.antigravity?.tier?.name);
      const selection = await configure(acp, native, session, host);
      const prompt = await blocks(host, text, !!caps.promptCapabilities?.image);
      if (this.cancelled) return;
      if (!sessionId) {
        save(native, { owned: true, cwd: host.cwd });
        this.sessionId = native;
        host.saved();
      }
      this.model = selection.model;
      turn = { id, ts: started, ...selection, plan: host.mode === 'plan' };
      stream = new Transcript(native, [turn], {}, host);
      this.active = true;
      const result = await acp.request<{ stopReason: string; usage?: Usage }>('session/prompt', { sessionId: native, prompt }, 0);
      stream.usage = result.usage ?? stream.usage;
      complete = result.stopReason === 'end_turn' && !this.cancelled;
      if (!complete && !this.cancelled) host.notice('info', `Antigravity stopped (${result.stopReason}).`);
    } catch (e) {
      if (!this.cancelled) host.notice('error', e instanceof Error ? e.message : 'Antigravity failed.');
    } finally {
      this.active = false;
      this.permissions.clear();
      grant.revoke();
      acp.close();
      this.worker = undefined;
      try {
        if (stream && turn && this.sessionId) {
          stream.finish(complete);
          this.context = stream.context;
          this.measuredAt = Date.now();
          const u = stream.usage;
          if (u && (u.cachedReadTokens != null || u.cachedWriteTokens != null)) {
            host.cacheUsed({ at: Date.now(), model: turn.model, read: u.cachedReadTokens ?? 0, write: u.cachedWriteTokens ?? 0, uncached: u.inputTokens ?? 0 });
          }
          recordTurn(this.sessionId, host.cwd, turn, stream.facts, u, this.context);
        }
      } catch (e) {
        host.notice('error', `Could not keep Antigravity turn details: ${String(e)}`);
      }
      host.turnEnded();
      if (complete) void usage(true).catch(() => undefined);
    }
  }

  async interrupt() {
    this.cancelled = true;
    const acp = this.worker;
    if (!acp) return;
    if (this.sessionId && this.active) {
      acp.cancel(this.sessionId);
      this.permissions.clear();
      setTimeout(() => acp.close(), 3000).unref();
    } else acp.close();
  }

  answer(id: string, decision: PermissionDecision, answers?: Record<string, string>) {
    this.permissions.answer(id, decision, answers);
  }

  async contextDetail(): Promise<ContextDetail> {
    const usage = this.context;
    if (!usage) throw new Error('Antigravity has not reported the context size for this chat yet.');
    return {
      provider: this.provider, ...usage, measuredAt: this.measuredAt ?? Date.now(), model: this.model ?? 'Antigravity',
      categories: [
        { id: 'used', name: 'Used', kind: 'used', tokens: usage.tokens },
        { id: 'free', name: 'Free', kind: 'free', tokens: Math.max(0, usage.max - usage.tokens) },
      ],
      messages: [], memoryFiles: [], mcpServers: [], agents: [],
    };
  }

  // Model and permission choices apply when the next worker starts.
  async configure(model: string | null) { if (model !== this.host.model) this.context = undefined; }
  async setMode() {}
  async applyCompactLimit() {}
  async stopTask() { throw new Error('Antigravity does not expose background task controls.'); }
  tasks() { return []; }
  shutdown() { this.cancelled = true; this.worker?.close(); }
  async settle() { const worker = this.worker; this.shutdown(); await worker?.closed; }
  async relocate(cwd: string) { if (this.sessionId) save(this.sessionId, { cwd }); }
}
