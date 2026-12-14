import type { ContextUsage, Item, PlanContent, PlanItem, Stamp } from '../../../../shared/protocol.ts';
import type { Fact } from '../../stats/sources.ts';
import { markStarts, planId, STEPS_TOOL, stepsFromInput, type RunHost, type ToolItem } from '../types.ts';
import { observe } from './state.ts';
import type { Turn, Usage } from './storage.ts';

type Content = { type: string; path?: string; newText?: string; content?: { type: string; text?: string } };
export type ToolCall = {
  toolCallId: string; name?: string; kind?: string; title?: string; status?: string;
  rawInput?: Record<string, unknown>; args?: Record<string, unknown>; rawOutput?: unknown;
  locations?: { path: string }[]; content?: Content[];
};
type Update = {
  sessionUpdate: string; messageId?: string; content?: { type: string; text?: string };
  entries?: { content: string; status: 'pending' | 'in_progress' | 'completed' }[];
  used?: number; size?: number;
  _meta?: { antigravity?: { turnUsage?: Usage } };
};

// The CLI can call update_steps with its native title/done spelling.
export function normalizeSteps(input: Record<string, unknown>) {
  if (!Array.isArray(input.steps)) return input;
  return { ...input, steps: input.steps.map(entry => ({
    ...entry, step: entry?.step ?? entry?.title, status: entry?.status === 'done' ? 'completed' : entry?.status,
  })) };
}

export function describe(call: ToolCall) {
  const args = call.rawInput ?? call.args ?? {};
  const name = call.name ?? call.title ?? call.kind ?? 'Tool';
  if (name === 'call_mcp_tool' && typeof args.ServerName === 'string' && typeof args.ToolName === 'string') {
    const input = args.Arguments && typeof args.Arguments === 'object' ? args.Arguments as Record<string, unknown> : {};
    return { name: `mcp__${args.ServerName}__${args.ToolName}`, input };
  }
  if (name === 'run_command' && args.CommandLine) return { name: 'Bash', input: { ...args, command: args.CommandLine } };
  if (name === 'write_file') {
    const { Path: file_path, Content: content, ...rest } = args;
    return { name: 'Write', input: { ...rest, file_path, content } };
  }
  if (name === 'view_file') return { name: 'Read', input: { ...args, file_path: args.AbsolutePath ?? args.Path } };
  return { name, input: args };
}

function output(call: ToolCall) {
  const text = call.content?.map(c => c.content?.type === 'text' ? c.content.text : '').filter(Boolean).join('\n');
  const raw = call.rawOutput;
  return (text || (typeof raw === 'string' ? raw : raw != null ? JSON.stringify(raw) : '')).slice(0, 30_000);
}

function planMarkdown(call: ToolCall) {
  const args = call.rawInput ?? call.args;
  const diff = call.content?.find(c => c.type === 'diff');
  const path = diff?.path ?? args?.Path;
  if (call.status !== 'completed' || typeof path !== 'string' || !/(^|[\\/])implementation_plan\.md$/i.test(path)) return;
  if (!args?.ArtifactMetadata && !/[\\/]brain[\\/]/.test(path)) return;
  const text = diff?.newText ?? args?.Content;
  return typeof text === 'string' && text.trim() ? text : undefined;
}

// Both session/load and session/prompt use the same event stream. A replay has
// no host, so it cannot ask questions, execute tools, log usage or save plans.
export class Transcript {
  readonly items: Item[] = [];
  readonly facts: Fact[] = [];
  readonly turns: Turn[];
  usage?: Usage;
  context?: ContextUsage;
  private host?: RunHost;
  private session: string;
  private saved: Record<string, PlanItem>;
  private turn: Turn;
  private index = -1;
  private sequence = 0;
  private calls = new Map<string, ToolCall>();
  private message?: { kind: 'text' | 'thinking' | 'user'; text: string; id?: string; draft?: string };
  private plan?: PlanItem;

  constructor(session: string, turns: Turn[], saved: Record<string, PlanItem>, host?: RunHost) {
    this.session = session;
    this.turns = turns;
    this.turn = turns.at(-1) ?? { id: session };
    this.host = host;
    this.saved = saved;
  }

  private stamp(): Stamp {
    const { ts, model, effort } = this.turn;
    return { ts: this.host ? Date.now() : ts, model, effort };
  }

  private put(item: Item, draft?: string) {
    this.items.push(item);
    this.host?.addItem(item, draft);
  }

  private flush() {
    const msg = this.message;
    if (!msg) return;
    this.message = undefined;
    if (msg.draft) {
      this.host?.endDraft(msg.draft);
      this.host?.takeDraft(msg.kind);
    }
    const id = msg.kind === 'user' ? this.turn.id : `${this.turn.id}:reply:${this.sequence++}`;
    this.put({ kind: msg.kind, id, text: msg.text, ...this.stamp() }, msg.draft);
  }

  private updatePlan(patch: Partial<PlanContent>) {
    if (this.host) {
      this.plan = this.host.updatePlan(this.turn.id, patch, this.stamp());
    } else {
      const id = planId('antigravity', this.turn.id);
      if (!this.plan) {
        this.plan = { kind: 'plan', id, steps: [], ...this.stamp() };
        this.items.push(this.plan);
      }
      if (patch.steps) this.plan.steps = markStarts(this.plan.steps, patch.steps, this.items.findLast(i => i.kind !== 'plan')?.id);
      if (patch.markdown) this.plan.markdown = patch.markdown;
    }
    return this.plan.id;
  }

  private tool(event: ToolCall) {
    if (!event.toolCallId) return;
    const id = event.toolCallId;
    const before = this.calls.get(id);
    const call = { ...before, ...event };
    this.calls.set(id, call);
    const { name, input } = describe(call);
    const done = call.status === 'completed' || call.status === 'failed';
    const old = before && this.items.find((i): i is ToolItem => i.kind === 'tool' && i.id === id);
    const item: ToolItem = { kind: 'tool', id, ...this.stamp(), ...old, name, input };
    if (name === STEPS_TOOL && call.status !== 'failed') {
      const steps = stepsFromInput(normalizeSteps(input));
      if (steps) item.planId = this.updatePlan({ steps });
    }
    const markdown = planMarkdown(call);
    if (markdown) item.planId = this.updatePlan({ markdown });
    if (!old) {
      this.put(item);
      if (this.host) {
        this.facts.push(['t', Date.now(), name]);
        observe(this.host.cwd, name);
      }
    } else {
      Object.assign(old, item);
      this.host?.updateItem(old);
    }
    if (done) {
      const result = { text: output(call), isError: call.status === 'failed' };
      (old ?? item).result = result;
      this.host?.toolResult(id, result.text, result.isError);
      if (['edit', 'delete', 'move', 'execute'].includes(call.kind ?? '')) this.host?.filesChanged();
    }
  }

  update(event: Record<string, unknown>) {
    const u = event as Update;
    const kind = u.sessionUpdate;
    if (kind === 'usage_update') {
      if (u._meta?.antigravity?.turnUsage) this.usage = u._meta.antigravity.turnUsage;
      if (typeof u.used === 'number' && u.size && u.size > 0) {
        this.context = { tokens: u.used, max: u.size, percent: Math.round(u.used / u.size * 100) };
        this.host?.setContext(this.context);
      }
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      this.flush();
      this.tool(event as ToolCall);
    } else if (kind === 'plan' && u.entries?.length) {
      this.flush();
      this.updatePlan({ steps: u.entries.map(e => ({ label: e.content, status: e.status })) });
    } else if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk' || kind === 'user_message_chunk') {
      const role = kind === 'user_message_chunk' ? 'user' : kind === 'agent_thought_chunk' ? 'thinking' : 'text';
      if (this.host && role === 'user') return;
      const text = u.content?.type === 'text' ? u.content.text : undefined;
      if (!text) return;
      if (this.message?.kind === role && this.message.id === u.messageId) {
        this.message.text += text;
        if (this.message.draft) this.host?.appendDraft(this.message.draft, text);
        return;
      }
      if (role === 'user' && this.index >= 0) this.finish();
      else this.flush();
      if (role === 'user') {
        this.index++;
        this.turn = this.turns[this.index] ??= { id: `${this.session}:${this.index}` };
        this.sequence = 0;
        this.plan = undefined;
      }
      const draft = role === 'user' ? undefined : this.host?.startDraft(role, text);
      this.message = { kind: role, id: u.messageId, text, draft };
    }
  }

  finish(completed = true) {
    const saved = this.saved[planId('antigravity', this.turn.id)];
    // Some models answer directly in Markdown instead of writing a plan artifact.
    // Replace the draft with a single plan rather than repeating the entire proposal.
    if (completed && this.turn.plan && !this.plan?.markdown && this.message?.kind === 'text' &&
        /^(?:#{1,6} |\d+\. |[-*] )/m.test(this.message.text)) {
      if (this.message.draft) this.host?.clearDrafts();
      this.updatePlan({ markdown: this.message.text });
      this.message = undefined;
    }
    this.flush();
    if (saved) {
      if (this.plan) Object.assign(this.plan, saved);
      else this.items.push(saved);
    }
    if (this.host) {
      for (const item of this.items) {
        if (item.kind === 'tool' && !item.result) this.host.toolResult(item.id, 'Stopped before returning a result.', true);
      }
    }
  }
}
