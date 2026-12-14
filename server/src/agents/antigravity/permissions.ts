import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { FormField, PermissionDecision } from '../../../../shared/protocol.ts';
import { insideDir } from '../../folders.ts';
import { FAMILY_TOOL_NAMES, ANTIGRAVITY_TOOLS } from '../clackTools.ts';
import type { RunHost } from '../types.ts';
import { describe, type ToolCall } from './events.ts';

type Option = { optionId: string; kind: string; name: string };
type Field = {
  title?: string; description?: string; type: string;
  enum?: string[]; oneOf?: { const: string; title?: string }[];
  items?: { enum?: string[]; anyOf?: { const: string; title?: string }[] };
};
type Reply = (result: unknown) => void;

export function safeTarget(cwd: string, value: string) {
  if (!value || value.includes('\0') || value.startsWith('~')) return false;
  const path = resolve(cwd, value);
  if (!insideDir(path, cwd)) return false;
  // A new file has no realpath. Check its nearest existing parent, including
  // dangling symlinks, and fail closed on anything except a missing component.
  let current = path;
  for (;;) {
    try {
      if (lstatSync(current, { throwIfNoEntry: false })) return insideDir(realpathSync(current), cwd);
    } catch { return false; }
    if (current === cwd || dirname(current) === current) return false;
    current = dirname(current);
  }
}

export const planTools = new Set(['update_steps', 'list_artifacts', 'read_artifact', 'read_skill', 'list_child_chats']);

function blocked(host: RunHost, call: ToolCall): string | undefined {
  const write = ['edit', 'delete', 'move'].includes(call.kind ?? '') || /write|replace|delete|move|create_file/.test(call.name ?? '');
  const args = call.rawInput ?? call.args ?? {};
  if (host.mode === 'plan') {
    const readTool = call.name === 'call_mcp_tool' && args.ServerName === 'clack' &&
      planTools.has(String(args.ToolName));
    if (!readTool && (write || call.kind === 'execute' || call.name === 'call_mcp_tool')) return 'This chat is in Plan mode.';
  }
  if (!write) return;
  const paths = [
    ...(call.locations ?? []).map(l => l.path), ...(call.content ?? []).filter(c => c.type === 'diff').map(c => c.path),
    ...Object.entries(args).filter(([k]) => /path|^destination$|^source$|^targetfile$/i.test(k)).map(([, v]) => v),
  ];
  if (!paths.length || paths.some(p => typeof p !== 'string' || !safeTarget(host.cwd, p))) {
    return 'Antigravity requested a change outside the chat folder or without a verifiable path.';
  }
}

export class Permissions {
  private waiting = new Map<string, (decision: PermissionDecision, answers?: Record<string, string>) => void>();
  private host: RunHost;

  constructor(host: RunHost) { this.host = host; }

  question(params: Record<string, unknown>, respond: Reply) {
    const schema = params.requestedSchema as { properties?: Record<string, Field>; required?: string[] } | undefined;
    const url = typeof params.url === 'string' && /^https:\/\//i.test(params.url) ? params.url : undefined;
    if (params.mode === 'url' ? !url : !schema?.properties) return respond({ action: 'decline' });
    const id = randomUUID();
    const fields: FormField[] = [];
    const properties = schema?.properties ?? {};
    for (const [name, prop] of Object.entries(properties)) {
      if (['__proto__', 'constructor', 'prototype'].includes(name)) return respond({ action: 'decline' });
      const choices = prop.oneOf ?? prop.items?.anyOf;
      const options = choices?.map(c => c.title ?? c.const) ?? prop.enum ?? prop.items?.enum;
      const type = options ? 'choice' : prop.type === 'number' || prop.type === 'integer' ? 'number' : prop.type === 'boolean' ? 'boolean' : 'string';
      fields.push({ name, label: prop.title ?? name, description: prop.description, required: !!schema?.required?.includes(name), type, options });
    }
    this.waiting.set(id, (decision, answers) => {
      if (decision === 'deny') return respond({ action: 'decline' });
      const content: Record<string, unknown> = {};
      for (const field of fields) {
        const value = answers?.[field.name];
        if (value === undefined || value === '') {
          if (field.required) return respond({ action: 'decline' });
          continue;
        }
        if (field.options && !field.options.includes(value)) return respond({ action: 'decline' });
        const prop = properties[field.name]!;
        const choice = (prop.oneOf ?? prop.items?.anyOf)?.find(c => (c.title ?? c.const) === value)?.const ?? value;
        content[field.name] = prop.type === 'array' ? [choice] : field.type === 'number' ? Number(value) : field.type === 'boolean' ? value === 'true' : choice;
      }
      respond(url ? { action: 'accept' } : { action: 'accept', content });
    });
    this.host.ask({
      id, title: 'Antigravity asks for details', toolName: 'Antigravity', input: {}, canAlways: false,
      form: { message: typeof params.message === 'string' ? params.message : '', fields, ...(url ? { url } : {}) },
    });
  }

  ask(params: Record<string, unknown>, respond: Reply) {
    const call = params.toolCall as ToolCall;
    const options = params.options as Option[];
    const select = (choice?: Option) => respond({ outcome: choice ? { outcome: 'selected', optionId: choice.optionId } : { outcome: 'cancelled' } });
    if (!call || !Array.isArray(options)) return select();
    // Never grant persistent permissions, including via a multi-option question.
    const allow = options.filter(o => o.kind === 'allow_once');
    const deny = options.find(o => o.kind === 'reject_once');
    const reason = blocked(this.host, call);
    if (reason || !allow.length) {
      this.host.notice('info', reason ?? 'Antigravity did not offer a one-time approval. The request was declined.');
      return select(deny);
    }
    const { name, input } = describe(call);
    const trusted = ANTIGRAVITY_TOOLS.find(t => name === 'mcp__clack__' + t.name);
    if (trusted && ['update_steps', 'read_skill', 'read_artifact', 'list_artifacts', ...FAMILY_TOOL_NAMES].includes(trusted.name)) {
      // Clack handles sub-session approvals itself.
      return select(allow[0]);
    }
    const id = randomUUID();
    this.waiting.set(id, (decision, answers) => {
      if (decision === 'deny') return select(deny);
      select(allow.length === 1 ? allow[0] : allow.find(o => o.name === answers?.choice));
    });
    this.host.ask({
      id, toolName: name, input, title: call.title, canAlways: false,
      ...(allow.length > 1 ? { form: { message: call.title ?? name, fields: [
        { name: 'choice', type: 'choice' as const, label: 'Choose an answer', required: true, options: allow.map(o => o.name) },
      ] } } : {}),
    });
  }

  answer(id: string, decision: PermissionDecision, answers?: Record<string, string>) {
    const handle = this.waiting.get(id);
    if (!handle) return;
    this.waiting.delete(id);
    handle(decision, answers);
    this.host.answered(id);
  }

  clear() {
    for (const id of this.waiting.keys()) this.answer(id, 'deny');
  }
}
