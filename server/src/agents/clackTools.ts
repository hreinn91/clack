import { randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { config } from '../config.ts';
import { readFile } from 'node:fs/promises';
import { ArtifactError, artifactFile, createArtifact, listArtifacts, updateArtifact } from '../artifacts.ts';
import { stepsFromInput } from './types.ts';

// Claude Code gets Clack's tools in process (see claude/run.ts).
// Codex and Antigravity use a small MCP server that calls back here (see
// server/plugin/mcp/clack-tools.mjs). They make and change artifacts, which
// Clack keeps outside the chat's folder, where the agent cannot write itself,
// and show the person the steps of the work under way (update_steps), which
// the chat draws as a checklist (the chat's plan, see agents/*/plans).

export const CLACK_TOOL_NAMES = [
  'update_steps',
  'create_artifact',
  'update_artifact',
  'list_artifacts',
  'read_artifact',
  'start_chats',
  'list_child_chats',
  'wait_for_chats',
  'send_to_chat',
  'stop_chats',
  'report_to_parent',
] as const;

/** The tools for sub sessions (see children.ts), which asks the person itself where it should. */
export const FAMILY_TOOL_NAMES = ['start_chats', 'list_child_chats', 'wait_for_chats', 'send_to_chat', 'stop_chats', 'report_to_parent'] as const;

/**
 * Runs the tools for sub sessions. Set by children.ts when it loads: this
 * module is loaded by the agents, before the chats it would need exist.
 */
let familyTools: ((chatId: string, name: string, args: Record<string, unknown>) => Promise<string>) | undefined;
export function provideFamilyTools(run: typeof familyTools): void {
  familyTools = run;
}
export type ClackToolName = (typeof CLACK_TOOL_NAMES)[number];

/** Describes the tools the same way for all agents (JSON Schema, as MCP wants it). */
export const CLACK_TOOLS: {
  name: ClackToolName;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
}[] = [
  {
    name: 'update_steps',
    description:
      'Show the person your plan for the request you are working on: a short checklist of the high-level steps, which Clack ' +
      'draws above your reply and ticks off as you go, with your tool calls folded under each step. Use it for every request ' +
      'that takes more than two or three actions: call it before your first other tool call, with 2 to 7 steps written as ' +
      'what each one achieves ("Find where the token is checked", "Add a regression test"), not as tool calls. Call it again, ' +
      'with the whole list, whenever a step starts or is done; keep one step in_progress while you work, and before your ' +
      'final answer mark every step completed or drop the ones that turned out not to be needed. The list may change as you ' +
      'learn more. Skip it for a quick answer or a single action. If you keep a to-do list with your own to-do tool for this ' +
      'request, that list is shown the same way and this tool is not needed.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: 'The whole checklist, in order.',
          items: {
            type: 'object',
            properties: {
              step: { type: 'string', description: 'A few words: what the step achieves.' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            },
            required: ['step', 'status'],
          },
        },
      },
      required: ['steps'],
    },
    // It only changes what Clack shows: nothing in the folder, nothing outside.
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'create_artifact',
    description:
      'Make an artifact: a self-contained page, app, document, diagram, picture or piece of code that the person can open, ' +
      'view and download in Clack, beside the chat. Use it for substantial things meant to be looked at or reused, not for ' +
      'short answers. Give the content, or the path of a file you made in the chat\'s folder. HTML must work offline: inline ' +
      'all CSS and JavaScript, load nothing from the internet. Returns the artifact\'s id, for update_artifact.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A short title, as the person would call it.' },
        type: {
          type: 'string',
          enum: ['html', 'svg', 'markdown', 'mermaid', 'code', 'file'],
          description: 'html: a page or small app (one file). svg: a picture. markdown: a document. mermaid: a diagram. code: source code. file: any other file you made, by its path.',
        },
        content: { type: 'string', description: 'The whole content. Leave out when giving a path.' },
        language: { type: 'string', description: 'For code: the language, such as python or typescript.' },
        path: { type: 'string', description: 'A file in the chat\'s folder to keep as the artifact, instead of content. Needed for type file.' },
      },
      required: ['title', 'type'],
    },
  },
  {
    name: 'update_artifact',
    description:
      'Save a new version of an artifact made in this chat, when the person asks for changes. Give the whole new content ' +
      '(or a path), not a diff. Earlier versions are kept and can still be looked at.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The artifact\'s id, from create_artifact or list_artifacts.' },
        content: { type: 'string', description: 'The whole new content.' },
        path: { type: 'string', description: 'Or a file in the chat\'s folder to keep as the new version.' },
        title: { type: 'string', description: 'A new title, if it should change.' },
        note: { type: 'string', description: 'What changed, in a few words.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_artifacts',
    description: 'List the artifacts made in this chat so far: id, title, type and latest version.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_artifact',
    description: 'Read the content of an artifact made in this chat (the latest version unless one is given), to change it.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, version: { type: 'number' } },
      required: ['id'],
    },
  },
  {
    name: 'start_chats',
    description:
      'Start sub sessions: separate Clack chats, each working on its own task in another folder Clack manages (another ' +
      'repository, say), on a model you pick, which the person can open and step into, and which report back to you. For ' +
      'independent work spread over several folders, such as the same change in five repositories. Load the clack:delegate ' +
      'skill before the first time. Not for work in this folder or quick lookups: do those yourself, or use your own ' +
      'subagents. A child gets only the task you write, so write it out in full. The person is asked first, unless this ' +
      'chat is in Auto mode and you start only a few. Returns each chat\'s name and id.',
    inputSchema: {
      type: 'object',
      properties: {
        chats: {
          type: 'array',
          description: 'The chats to start, one per folder.',
          items: {
            type: 'object',
            properties: {
              folder: { type: 'string', description: 'The folder it works in, as the sidebar shows it (a name under data/sessions) or its whole path. Not this chat\'s own folder.' },
              title: { type: 'string', description: 'A few words the person will know it by.' },
              task: { type: 'string', description: 'Everything it needs: the goal, where to look, constraints, what done means, and what to report.' },
              model: { type: 'string', description: 'A model by name or id ("sonnet", "haiku", "gpt-6.2-sol"). A cheaper one suits routine work. This chat\'s own model if left out.' },
              effort: { type: 'string', description: 'Effort level, such as low, medium or high, if the model takes one.' },
              mode: { type: 'string', enum: ['default', 'acceptEdits', 'plan', 'auto'], description: 'At most this chat\'s own mode, which it gets if left out.' },
            },
            required: ['folder', 'title', 'task'],
          },
        },
        reason: { type: 'string', description: 'One or two sentences for the person: why split the work this way.' },
      },
      required: ['chats'],
    },
  },
  {
    name: 'list_child_chats',
    description: 'List the sub sessions this chat started: name, id, folder, model, status (queued, working, waiting for the person, done, blocked, failed, stopped) and their reports.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'wait_for_chats',
    description:
      'Wait until sub sessions you started are done (all of them, or the ones named), for up to `minutes` (10 if left out, ' +
      'at most 30), and get their reports. Waiting is optional: you can end your turn instead, and Clack passes their ' +
      'reports on to you in a message once all of them are done.',
    inputSchema: {
      type: 'object',
      properties: {
        chats: { type: 'array', items: { type: 'string' }, description: 'Names or ids; all of this chat\'s sub sessions if left out.' },
        minutes: { type: 'number' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'send_to_chat',
    description: 'Send a follow-up to a sub session you started, once it is done: answer its question, or ask it for more. It works on it and reports back again.',
    inputSchema: {
      type: 'object',
      properties: { chat: { type: 'string', description: 'Its name or id.' }, message: { type: 'string' } },
      required: ['chat', 'message'],
    },
  },
  {
    name: 'stop_chats',
    description: 'Stop sub sessions you started: the ones named, or all of them. Those still waiting to start are not started.',
    inputSchema: { type: 'object', properties: { chats: { type: 'array', items: { type: 'string' }, description: 'Names or ids; all if left out.' } } },
  },
  {
    name: 'report_to_parent',
    description:
      'Only in a chat another chat started: report back to that chat once, when you are done or cannot go on, then end ' +
      'your turn. status: done, blocked (you need something you do not have) or failed. summary: what you did, what you ' +
      'found, what changed (files, branches, commits), and what is left, in a few short paragraphs or a list.',
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['done', 'blocked', 'failed'] }, summary: { type: 'string' } },
      required: ['status', 'summary'],
    },
  },
];

/** A line the UI reads to show the artifact's card in the chat. */
export function artifactMarker(chatId: string, id: string, version: number): string {
  return `[clack-artifact chat=${chatId} id=${id} version=${version}]`;
}

/** Runs one of Clack's tools for a chat; the answer is text for the agent. Throws with a message it can act on. */
export async function runClackTool(chatId: string, cwd: string, name: string, args: Record<string, unknown>): Promise<string> {
  if ((FAMILY_TOOL_NAMES as readonly string[]).includes(name)) {
    if (!familyTools) throw new ArtifactError(503, 'Sub sessions are not ready yet; try again in a moment.');
    return familyTools(chatId, name, args);
  }
  switch (name) {
    case 'create_artifact': {
      const meta = await createArtifact(chatId, cwd, args);
      return `Created the artifact "${meta.title}" (${meta.type}), version 1. Its id is ${meta.id}: use it with update_artifact for changes. The person can open it from the chat.\n${artifactMarker(chatId, meta.id, 1)}`;
    }
    case 'update_artifact': {
      const meta = await updateArtifact(chatId, cwd, args.id, args);
      const n = meta.versions.at(-1)!.n;
      return `Saved version ${n} of "${meta.title}".\n${artifactMarker(chatId, meta.id, n)}`;
    }
    case 'list_artifacts': {
      const all = await listArtifacts(chatId);
      if (!all.length) return 'No artifacts have been made in this chat yet.';
      return all.map((a) => `${a.id}: "${a.title}" (${a.type}, version ${a.versions.at(-1)?.n ?? 1})`).join('\n');
    }
    case 'update_steps': {
      const steps = stepsFromInput(args);
      if (!steps) throw new ArtifactError(400, 'Give the steps as a list of { step, status }.');
      const done = steps.filter((step) => step.status === 'completed').length;
      return `Shown: ${done} of ${steps.length} done.`;
    }
    case 'read_artifact': {
      if (typeof args.id !== 'string') throw new ArtifactError(400, 'Which artifact?');
      const version = typeof args.version === 'number' ? args.version : undefined;
      const { meta, path, version: n } = await artifactFile(chatId, args.id, version);
      if (meta.type === 'file') return `"${meta.title}" is a ${meta.ext} file (version ${n}); it cannot be read as text here.`;
      return `"${meta.title}", version ${n}:\n\n${await readFile(path, 'utf8')}`;
    }
    default:
      throw new ArtifactError(400, `Clack has no tool called ${name}.`);
  }
}

/** The secret Clack's MCP server for Codex sends back with each call; made fresh at every start. */
export const toolToken = randomBytes(32).toString('base64url');

const CLACK_SKILLS = ['artifacts', 'delegate', 'mermaid-diagrams'];
export const ANTIGRAVITY_TOOLS = [...CLACK_TOOLS, {
  name: 'read_skill',
  description: 'Read Clack instructions before making artifacts, delegating work to chats, or drawing Mermaid diagrams.',
  inputSchema: { type: 'object', properties: { name: { type: 'string', enum: CLACK_SKILLS } }, required: ['name'] },
  annotations: { readOnlyHint: true },
}];

export function readSkill(name: unknown): Promise<string> {
  if (typeof name !== 'string' || !CLACK_SKILLS.includes(name)) throw new Error('Unknown Clack skill.');
  return readFile(join(config.pluginDir, 'skills', name, 'SKILL.md'), 'utf8');
}

export function scopedToolToken(given: unknown) {
  return typeof given === 'string' && scoped.has(given);
}

// A stdio bridge can act only for its own chat, and only while the agent is running.
const scoped = new Map<string, string>();

export function issueToolToken(chatId: string) {
  const token = randomBytes(32).toString('hex');
  scoped.set(token, chatId);
  return { token, revoke: () => scoped.delete(token) };
}

export function validToolToken(given: unknown, chatId?: string): boolean {
  if (typeof given !== 'string') return false;
  const owner = scoped.get(given);
  if (owner !== undefined) return chatId === undefined || owner === chatId;
  const a = Buffer.from(given);
  const b = Buffer.from(toolToken);
  return a.length === b.length && timingSafeEqual(a, b);
}
