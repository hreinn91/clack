import { createReadStream, existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import type { ReadStream } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import QRCode from 'qrcode';
import type { FastifyReply } from 'fastify';
import type {
  Capabilities,
  ChatFileList,
  ContextDetail,
  DeviceInfo,
  FileListing,
  FilePreview,
  BrowseListing,
  FolderInfo,
  FolderRoot,
  LogPage,
  Me,
  MessageDraft,
  Artifact,
  NoteContent,
  StatsReport,
  NoteNode,
  Pairing,
  ProviderModels,
  PlanUsage,
  TerminalInfo,
  Upload,
  VoiceStatus,
} from '../../shared/protocol.ts';
import { clearCookie, login, loginWithCode, logout, refreshCookie, sameOrigin, upgradeLegacy, whoIs } from './auth.ts';
import { config, tokenFile } from './config.ts';
import { listPlans, removePlan, renamePlan, savedPlan } from './planLibrary.ts';
import { deviceById, devicesBus, flushDevices, listDevices, removeDevice, renameDevice } from './devices.ts';
import type { Device } from './devices.ts';
import { commitDetail, commitDiff, historyPage } from './gitReview.ts';
import { gitRefs, switchRef } from './gitBranches.ts';
import { listPulls, pullCommitFiles, pullCommits, pullDetail, pullFiles } from './pulls.ts';
import { workspaceRepos } from './repos.ts';
import { FileError, listChatFiles, listDir, openChatImage, openImage, previewChatFile, previewFile } from './files.ts';
import {
  SaveConflict,
  allFiles,
  createEntry,
  deleteEntry,
  listFolder,
  readWorkspaceFile,
  renameEntry,
  saveWorkspaceFile,
  searchFiles,
  statFiles,
  workspaceDiff,
  workspaceGit,
  workspaceImage,
  workspaceRoots,
  workspaceReviewBase,
} from './workspace.ts';
import { MAX_BACKGROUND_BYTES } from '../../shared/themes.mts';
import { deleteTheme, listThemes, saveBackground, saveTheme, updateTheme } from './themes.ts';
import { MAX_UPLOAD_BYTES, saveUpload } from './uploads.ts';
import { avatarVersion, MAX_AVATAR_BYTES, openAvatar, removeAvatar, saveAvatar } from './avatar.ts';
import { backend, backends, isProvider, startingProvider } from './agents/registry.ts';
import { addRoot, browse, createBrowsedFolder, ensureFolder, existingFolder, folderLabel, listFolders, listRoots } from './folders.ts';
import { isLogKind, logAccess, logDir, readLogs } from './log.ts';
import { createPairing, dropPairings, PAIR_TTL_MS, pairLink, shareUrls, STARTUP_TTL_MS } from './pairing.ts';
import { flushDrafts, listDrafts, saveDraft } from './drafts.ts';
import { statsReport } from './stats/index.ts';
import { ArtifactError, artifactFile, deleteArtifact, listArtifacts, settleChatArtifacts } from './artifacts.ts';
import { planTools } from './agents/antigravity/permissions.ts';
import { normalizeSteps } from './agents/antigravity/events.ts';
import { ANTIGRAVITY_TOOLS, CLACK_TOOLS, readSkill, runClackTool, scopedToolToken, validToolToken } from './agents/clackTools.ts';
import { notes, prompts, NoteError } from './notes.ts';
import { bus, contextDetail, createSession, deleteChat, deleteFolder, forgetRoot, forkChat, personaOf, gitDetail, gitDiff, listSummaries, moveChat, openSession, renameChat, restoreFolder, setArchived, setCompactLimit, shutdownAll, stopTask } from './sessions.ts';
// Loaded after the chats: sub sessions build on them, and register their tools with the agents' (see children.ts).
import { childChats, parentTitle, sendReports, stopChildren } from './children.ts';
import { closeAllTerminals, closeTerminal, listTerminals, openTerminal } from './terminal.ts';
import { defaultPrefs } from './prefs.ts';
import { deleteModel, downloadModel, MAX_VOICE_BYTES, setVoicePrefs, transcribe, voiceStatus, VoiceError } from './voice.ts';
import { registerWs } from './ws.ts';

const app = Fastify({ logger: { level: 'warn' } });

await app.register(fastifyWebsocket, { options: { maxPayload: 1024 * 1024 } });

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in device that sent this. Null when nobody is signed in, and on a WebSocket opened with the old shared cookie. */
    device: Device | null;
    authed: boolean;
  }
}
app.decorateRequest('device', null);
app.decorateRequest('authed', false);

// Everything under /api and the WebSocket need the session cookie. The UI
// shell itself is public: it holds no data until the browser has signed in.
const OPEN_ROUTES = new Set(['/api/login', '/api/logout', '/api/me', '/api/pair/redeem']);

/** When each website last had a refused request logged, so a page that keeps trying is logged once in a while, not every time. */
const refusedOrigins = new Map<string, number>();
const REFUSED_QUIET_MS = 10 * 60_000;

function logRefusedOrigin(origin: string, what: string, ip: string): void {
  const now = Date.now();
  if (now - (refusedOrigins.get(origin) ?? 0) < REFUSED_QUIET_MS) return;
  refusedOrigins.set(origin, now);
  if (refusedOrigins.size > 200) refusedOrigins.clear();
  logAccess(`Refused a request from another website: ${origin.slice(0, 200)} tried ${what}`, { ip, error: true });
}

// Decided by the route the request was matched to, never by how its URL is
// spelled: the router also accepts an absolute URL ("GET http://host/api/…")
// and percent-encoded paths ("/%61pi/…"), which a check on the raw URL misses.
// Everything is closed unless it is the web app's own files or an open route.
const STATIC_ROUTES = new Set(['/', '/*']);
/** Called by Clack's own stdio tool servers, with the secret Clack gave it, not a person's cookie. */
const AGENT_TOOLS_ROUTE = '/api/agent-tools';

app.addHook('onRequest', async (req, reply) => {
  const route = req.routeOptions.url;
  // No route matched: the 404 reply holds nothing.
  if (route === undefined || STATIC_ROUTES.has(route)) return;
  if (route === AGENT_TOOLS_ROUTE) {
    if (!validToolToken(req.headers['x-clack-tool-token'])) return reply.code(401).send({ error: 'Not one of Clack\'s tools' });
    return;
  }
  if (!sameOrigin(req)) {
    // The route's pattern, not the URL as sent, so nothing another website made up ends up in the log.
    logRefusedOrigin(String(req.headers.origin), `${req.method} ${route}`, req.ip);
    return reply.code(403).send({ error: 'Cross-origin request refused' });
  }
  const socket = route === '/ws' || route.startsWith('/ws/');
  let who = whoIs(req);
  if (who === 'legacy') {
    // A WebSocket handshake cannot set a cookie, and signing in or out makes a
    // device of its own; anywhere else the browser gets its device now.
    if (!socket && (route === '/api/me' || !OPEN_ROUTES.has(route))) who = upgradeLegacy(req, reply);
  } else if (who && route === '/api/me') {
    refreshCookie(req, reply);
  }
  req.authed = who !== null;
  req.device = who === 'legacy' ? null : who;
  if (OPEN_ROUTES.has(route)) return;
  if (!req.authed) return reply.code(401).send({ error: 'Not signed in' });
});

app.get('/api/me', async (req): Promise<Me> => {
  // The name is the server account's by default, so it is kept from anyone not signed in.
  return req.authed
    ? {
        authed: true,
        name: config.userName,
        dataDir: config.dataDir,
        terminal: config.terminal,
        outsideFolders: config.outsideFolders,
        home: homedir(),
        avatar: await avatarVersion(),
        ...(config.voiceInput ? { voice: true } : {}),
      }
    : { authed: false };
});

app.post('/api/login', async (req, reply) => {
  const token = (req.body as { token?: unknown } | null)?.token;
  if (!login(req, reply, token)) return reply;
  return { ok: true };
});

app.post('/api/logout', async (req, reply) => {
  logout(req, reply);
  return { ok: true };
});

// ---- devices: who is signed in, and signing another one in with a QR code ----

devicesBus.on('removed', dropPairings);

app.get('/api/devices', async (req): Promise<DeviceInfo[]> => listDevices(req.device));

app.patch('/api/devices/:id', async (req, reply) => {
  try {
    const id = (req.params as { id: string }).id;
    const before = renameDevice(id, (req.body as { name?: unknown } | null)?.name);
    const after = deviceById(id)?.name;
    if (after !== before) logAccess(`Renamed ${id === req.device?.id ? 'this device' : 'a device'} from "${before}" to "${after}"`, { device: req.device, ip: req.ip });
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That device could not be renamed.' });
  }
});

app.delete('/api/devices/:id', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  const target = deviceById(id);
  if (!target || !removeDevice(id)) return reply.code(404).send({ error: 'That device is not signed in.' });
  if (id === req.device?.id) {
    clearCookie(reply);
    logAccess('Signed out', { device: req.device, ip: req.ip });
  } else {
    logAccess(`Signed out "${target.name}" (${target.id}) from the Devices page`, { device: req.device, ip: req.ip });
  }
  return { ok: true };
});

app.post('/api/pair', async (req): Promise<Pairing> => {
  const pairing = createPairing(req.device?.id ?? null);
  // How long it lasts rather than until when: the server's clock may be in another time zone than the reader's.
  logAccess(`Showed a sign-in code, good once, for ${PAIR_TTL_MS / 60_000} minutes`, { device: req.device, ip: req.ip });
  return { ...pairing, urls: shareUrls() };
});

// The page showing a code put it away unused: it stops working at once.
app.delete('/api/pair', async (req) => {
  if (req.device) dropPairings(req.device.id);
  return { ok: true };
});

app.post('/api/pair/redeem', async (req, reply) => {
  const signedIn = loginWithCode(req, reply, (req.body as { code?: unknown } | null)?.code);
  if (!signedIn) return reply;
  if (signedIn.by) devicesBus.emit('paired', signedIn.by, signedIn.device.name);
  return { ok: true };
});

app.get('/api/sessions', async () => listSummaries());

// The editor requires the exact existing directory. The new-chat picker can also create a folder.
app.post('/api/sessions', async (req, reply) => {
  const body = req.body as { folder?: unknown; existingFolder?: boolean } | null;
  try {
    const cwd = body?.existingFolder === true ? await existingFolder(body.folder) : await ensureFolder(body?.folder);
    if (body?.existingFolder === true && (cwd !== body.folder || await realpath(cwd) !== cwd)) throw new Error('That folder cannot be used for a chat.');
    return { sessionId: createSession(cwd, await startingProvider(defaultPrefs().provider ?? 'claude')).sessionId };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'Could not create that folder.' });
  }
});

// Changes to an existing chat: its name, whether it is put away, and the folder it works in.
app.patch('/api/sessions/:id', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  const body = (req.body ?? {}) as { title?: unknown; archived?: unknown; folder?: unknown; restoreFolder?: unknown; compactLimit?: unknown };
  try {
    if (body.title !== undefined) await renameChat(id, body.title);
    if (body.compactLimit !== undefined) await setCompactLimit(id, body.compactLimit);
    if (body.restoreFolder === true) await restoreFolder(id);
    if (body.folder !== undefined) await moveChat(id, body.folder);
    if (typeof body.archived === 'boolean') await setArchived(id, body.archived);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That change could not be made.' });
  }
});

// What fills a chat's context window, for the panel under the chat's title.
// What was typed in each chat and not sent yet, so it waits in its own chat, on any device.
app.get('/api/drafts', async (): Promise<Record<string, MessageDraft>> => listDrafts());

app.put('/api/drafts/:id', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
  try {
    const draft = saveDraft((req.params as { id: string }).id, req.body, req.headers['x-clack-client']);
    return { at: draft?.at ?? null };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That draft could not be saved.' });
  }
});

// Figures from the agents' transcripts on this computer and Clack's own records. Numbers only.
app.get('/api/stats', async (req, reply): Promise<StatsReport | undefined> => {
  const q = req.query as { range?: string; provider?: string; scope?: string; folder?: string; tz?: string };
  const range = q.range === '7' || q.range === '90' || q.range === 'all' ? q.range : '30';
  const provider = isProvider(q.provider) ? q.provider : 'all';
  const scope = q.scope === 'clack' ? 'clack' : 'all';
  const folder = typeof q.folder === 'string' && q.folder.length < 4096 ? q.folder : undefined;
  const timeZone = typeof q.tz === 'string' && q.tz.length < 64 ? q.tz : Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const titles = new Map((await listSummaries()).map((chat) => [chat.sessionId, chat.title]));
    return await statsReport({ range, provider, scope, ...(folder !== undefined ? { folder } : {}), timeZone, titles });
  } catch (err) {
    reply.code(500).send({ error: err instanceof Error ? err.message : 'The figures could not be worked out.' });
  }
});

// Shared across chats. Removing a library copy leaves the transcript alone.
app.get('/api/plans', async () => listPlans(listSummaries));
app.get('/api/plans/:id', async (req, reply) => {
  const plan = await savedPlan((req.params as { id: string }).id);
  if (!plan) return reply.code(404).send({ error: 'This plan is no longer available.' });
  return plan;
});
app.patch('/api/plans/:id', async (req, reply) => {
  try {
    const card = renamePlan((req.params as { id: string }).id, (req.body as { title?: unknown } | null)?.title);
    if (!card) return reply.code(404).send({ error: 'This plan is no longer available.' });
    return card;
  } catch (err) {
    if (err instanceof RangeError) return reply.code(400).send({ error: err.message });
    throw err;
  }
});
app.delete('/api/plans/:id', async (req, reply) => {
  const removed = await removePlan((req.params as { id: string }).id);
  if (!removed) return reply.code(404).send({ error: 'This plan is no longer available.' });
  return { ok: true };
});

// ---- artifacts: what agents made in chats, in data/artifacts/<chat>/<id>/ ----

/** Every artifact, or one chat's, with whether its chat still exists and the chat's title. */
app.get('/api/artifacts', async (req): Promise<Artifact[]> => {
  const chat = (req.query as { chat?: string }).chat;
  const titles = new Map((await listSummaries()).map((summary) => [summary.sessionId, summary.title]));
  return (await listArtifacts(chat || undefined)).map((artifact) => ({
    ...artifact,
    chatExists: titles.has(artifact.chatId),
    ...(titles.get(artifact.chatId) ? { chatTitle: titles.get(artifact.chatId) } : {}),
  }));
});

/**
 * One version's file. Whatever it holds, it can never act as part of Clack:
 * a sandbox with no origin of its own, no network, and nothing but inline
 * script and style, so a page an agent wrote can run but cannot reach out.
 */
app.get('/api/artifacts/:chat/:id/raw', async (req, reply) => {
  const { chat, id } = req.params as { chat: string; id: string };
  const q = req.query as { v?: string; download?: string };
  const { meta, path, version } = await artifactFile(chat, id, q.v ? Number(q.v) : undefined);
  const name = `${meta.title.replace(/[^\w .-]+/g, '_').slice(0, 80) || meta.id}${meta.versions.length > 1 ? ` v${version}` : ''}.${meta.ext}`;
  reply
    .header('content-type', meta.mime.startsWith('text/') || meta.mime === 'image/svg+xml' ? `${meta.mime}; charset=utf-8` : meta.mime)
    .header('x-content-type-options', 'nosniff')
    .header('cache-control', 'no-store');
  // Pages and SVG can run script: sealed off. Pictures, PDFs and text cannot, and stay viewable as they are.
  if (meta.mime === 'text/html' || meta.mime === 'image/svg+xml') {
    reply.header(
      'content-security-policy',
      "sandbox allow-scripts allow-modals allow-downloads; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:",
    );
  } else if (meta.mime !== 'application/pdf') {
    // (A PDF is left to the browser's own viewer, which a policy would stop.)
    reply.header('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  }
  if (q.download) reply.header('content-disposition', `attachment; filename="${name.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  return reply.send(createReadStream(path));
});

app.delete('/api/artifacts/:chat/:id', async (req) => {
  const { chat, id } = req.params as { chat: string; id: string };
  await deleteArtifact(chat, id);
  return { ok: true };
});

/** Every artifact of a chat (one that was deleted, say), all at once. */
app.delete('/api/artifacts/:chat', async (req) => {
  const removed = await settleChatArtifacts((req.params as { chat: string }).chat, true);
  return { removed };
});

// Clack's tools, called by its MCP server for Codex and Antigravity (see plugin/mcp/clack-tools.mjs). The token is checked above.
app.post(AGENT_TOOLS_ROUTE, async (req, reply) => {
  const body = (req.body ?? {}) as { chatId?: unknown; list?: unknown; name?: unknown; arguments?: unknown };
  const scoped = scopedToolToken(req.headers['x-clack-tool-token']);
  if (body.list) return { tools: scoped ? ANTIGRAVITY_TOOLS : CLACK_TOOLS };
  if (typeof body.chatId !== 'string' || typeof body.name !== 'string') return reply.code(400).send({ error: 'Which chat, and which tool?' });
  if (!validToolToken(req.headers['x-clack-tool-token'], body.chatId)) return reply.code(403).send({ error: 'Wrong chat' });
  let cwd: string;
  try {
    const session = await openSession(body.chatId);
    if (scoped && (session.provider !== 'antigravity' || session.state !== 'running' || !validToolToken(req.headers['x-clack-tool-token'], body.chatId))) {
      return reply.code(403).send({ error: 'This turn has ended.' });
    }
    if (scoped && session.mode === 'plan' && !planTools.has(body.name)) {
      return { isError: true, text: 'Plan only allows read-only tools and updating steps.' };
    }
    cwd = session.cwd;
  } catch {
    return reply.code(404).send({ error: 'That chat is not known to Clack.' });
  }
  const args = body.arguments && typeof body.arguments === 'object' ? (body.arguments as Record<string, unknown>) : {};
  try {
    if (scoped && body.name === 'read_skill') return { text: await readSkill(args.name) };
    return { text: await runClackTool(body.chatId, cwd, body.name, scoped && body.name === 'update_steps' ? normalizeSteps(args) : args) };
  } catch (err) {
    return { text: err instanceof Error ? err.message : String(err), isError: true };
  }
});

app.get('/api/sessions/:id/context', async (req, reply): Promise<ContextDetail | undefined> => {
  try {
    return await contextDetail((req.params as { id: string }).id);
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'The context could not be measured.' });
  }
});

// What is changed and not committed in a chat's git repository, file by file.
app.get('/api/sessions/:id/git', async (req, reply) => {
  try {
    const { focus } = req.query as { focus?: unknown };
    return { status: await gitDetail((req.params as { id: string }).id, typeof focus === 'string' ? focus : undefined) };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'git could not be asked.' });
  }
});

// One changed file's diff, for the diff view: `area` is how the Changes list grouped it, `whole=1` for the whole file.
app.get('/api/sessions/:id/git/diff', async (req, reply) => {
  const q = req.query as { path?: string; from?: string; area?: string; context?: string; whole?: string };
  try {
    return await gitDiff((req.params as { id: string }).id, { path: q.path, from: q.from, area: q.area, context: q.context }, q.whole === '1');
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'The diff could not be read.' });
  }
});

// Stops one of a chat's background tasks (a shell command or agent Claude left running).
app.post('/api/sessions/:id/tasks/:task/stop', async (req, reply) => {
  const { id, task } = req.params as { id: string; task: string };
  try {
    await stopTask(id, task);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That task could not be stopped.' });
  }
});

// A copy of a chat to take another way, with its whole conversation. Answers with the new chat's id.
app.post('/api/sessions/:id/fork', async (req, reply) => {
  try {
    return { sessionId: await forkChat((req.params as { id: string }).id) };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'The chat could not be forked.' });
  }
});

// A chat's sub sessions (the chats it started), for the Sub sessions panel, which can stay open on another chat.
app.get('/api/sessions/:id/children', async (req) => {
  const id = (req.params as { id: string }).id.toLowerCase();
  const persona = personaOf(id);
  return { parent: { chatId: id, title: parentTitle(id), ...(persona ? { persona } : {}) }, children: childChats(id) };
});

// Stops a chat's sub sessions: the ones listed in `chats` (ids), or all of them.
app.post('/api/sessions/:id/children/stop', async (req, reply) => {
  const { chats } = (req.body ?? {}) as { chats?: unknown };
  try {
    const stopped = await stopChildren((req.params as { id: string }).id, Array.isArray(chats) && chats.length ? chats : undefined);
    return { stopped };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'They could not be stopped.' });
  }
});

// Passes sub sessions' reports, held back near the plan's limit, on to the parent's agent now.
app.post('/api/sessions/:id/children/reports', async (req, reply) => {
  try {
    await sendReports((req.params as { id: string }).id);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'The reports could not be sent.' });
  }
});

app.delete('/api/sessions/:id', async (req, reply) => {
  try {
    const id = (req.params as { id: string }).id;
    // Its artifacts are kept unless asked otherwise, with the chat's title so they can still be told apart.
    const title = (await listSummaries()).find((chat) => chat.sessionId === id)?.title;
    if (await deleteChat(id) === 'archived') return { ok: true };
    await settleChatArtifacts(id, (req.query as { artifacts?: string }).artifacts === 'delete', title).catch(() => 0);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That chat could not be deleted.' });
  }
});

app.get('/api/folders', async (): Promise<FolderInfo[]> => listFolders());

// Folders outside data/sessions that chats can work in, each with its own tree in the sidebar.
app.get('/api/roots', async (): Promise<FolderRoot[]> => listRoots());

// Adds one. The answer is where a chat started from the picker works: the folder's real path.
app.post('/api/roots', async (req, reply) => {
  try {
    const path = await addRoot((req.body as { path?: unknown } | null)?.path);
    bus.emit('sessions_changed');
    return { path };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That folder could not be added.' });
  }
});

// Takes one off the list. Its files are not touched.
app.delete('/api/roots', async (req, reply) => {
  try {
    await forgetRoot((req.body as { path?: unknown } | null)?.path);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That folder could not be removed.' });
  }
});

// The folders inside one folder of the server computer, for the picker that adds outside folders.
app.get('/api/browse', async (req, reply): Promise<BrowseListing | undefined> => {
  try {
    return await browse((req.query as { path?: string }).path);
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That folder could not be read.' });
  }
});

app.post('/api/browse/folders', async (req, reply) => {
  try {
    const body = req.body as { parent?: unknown; name?: unknown } | null;
    const listing = await createBrowsedFolder(body?.parent, body?.name);
    if (listing.added) bus.emit('sessions_changed');
    return reply.code(201).send(listing);
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'Could not create that folder.' });
  }
});

// Deletes a folder under data/sessions, with everything in it. The path is the one the chat tree shows ("work/MyRepo").
app.delete('/api/folders', async (req, reply) => {
  try {
    await deleteFolder((req.body as { path?: unknown } | null)?.path);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That folder could not be deleted.' });
  }
});

// What an agent can use in a folder (or, with no folder, everywhere): MCP servers, skills, agents, tools.
app.get('/api/capabilities', async (req, reply): Promise<Capabilities | undefined> => {
  const params = req.query as { folder?: string; fresh?: string; provider?: string };
  try {
    const provider = isProvider(params.provider) ? params.provider : 'claude';
    return await backend(provider).capabilities(params.folder ?? '', params.fresh === '1');
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'The agent could not be asked.' });
  }
});

// A new, empty folder for chats, at any depth under data/sessions ("work/client-a").
app.post('/api/folders', async (req, reply) => {
  try {
    const path = await ensureFolder((req.body as { path?: unknown } | null)?.path, true);
    bus.emit('sessions_changed');
    return { name: folderLabel(path) };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'Could not create that folder.' });
  }
});

// A page of activity from the log files under `dir`, newest first in time: `before` (from the page before)
// goes further back, `kinds` (comma-separated) and `q` keep only what matches.
app.get('/api/logs', async (req, reply): Promise<LogPage | undefined> => {
  const q = req.query as { limit?: string; before?: string; kinds?: string; q?: string; since?: string };
  const kinds = typeof q.kinds === 'string' ? new Set(q.kinds.split(',').filter(isLogKind)) : undefined;
  const since = Number(q.since);
  try {
    const page = readLogs({
      limit: Number(q.limit) || 500,
      ...(typeof q.before === 'string' && q.before ? { before: q.before } : {}),
      ...(kinds ? { kinds } : {}),
      ...(typeof q.q === 'string' && q.q.length <= 500 ? { search: q.q } : {}),
      ...(Number.isFinite(since) && since > 0 ? { since } : {}),
    });
    return { dir: logDir, ...page };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'The log could not be read.' });
  }
});

// How much of each provider's plan limits is used. `fresh=1` asks again rather than answering from memory;
// `provider` asks only that one.
app.get('/api/usage', async (req): Promise<PlanUsage[]> => {
  const { fresh, provider } = req.query as { fresh?: string; provider?: string };
  const asked = backends().filter((b) => !isProvider(provider) || b.provider === provider);
  return Promise.all(
    asked.map((b) =>
      b.usage(fresh === '1').catch(
        (err): PlanUsage => ({ provider: b.provider, available: false, windows: [], fetchedAt: Date.now(), error: err instanceof Error ? err.message : String(err) }),
      ),
    ),
  );
});

// Every provider's models, and whether it can be used. One that cannot is still listed, saying why.
// `fresh=1` looks at the sign-ins again (after signing in on the server, say).
app.get('/api/models', async (req): Promise<ProviderModels[]> =>
  Promise.all(
    backends().map(async (b): Promise<ProviderModels> => {
      try {
        const status = await b.status((req.query as { fresh?: string }).fresh === '1');
        if (!status.available) return { provider: b.provider, ...status, models: [] };
        return { provider: b.provider, ...status, models: await b.models() };
      } catch (err) {
        app.log.warn(err, `could not list ${b.name} models`);
        return { provider: b.provider, available: false, reason: err instanceof Error ? err.message : String(err), models: [] };
      }
    }),
  ),
);

// ---- the data directory: its files and folders, and shells opened in them ----

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof FileError || err instanceof NoteError || err instanceof ArtifactError || err instanceof VoiceError) return reply.code(err.status).send({ error: err.message });
  return reply.send(err);
});

const pathOf = (req: { query: unknown }) => (req.query as { path?: unknown }).path ?? '';

app.get('/api/files', async (req): Promise<FileListing> => listDir(pathOf(req)));

app.get('/api/files/preview', async (req): Promise<FilePreview> => previewFile(pathOf(req)));

function sendImage(reply: FastifyReply, image: { stream: ReadStream; type: string; size: number }) {
  return (
    reply
      .header('content-type', image.type)
      .header('content-length', image.size)
      .header('cache-control', 'no-store')
      // Whatever the file really contains, the browser may only ever treat it as a picture.
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "sandbox; default-src 'none'")
      .send(image.stream)
  );
}

app.get('/api/files/image', async (req, reply) => sendImage(reply, await openImage(pathOf(req))));

// A picture in a chat's folder, by its path from there: attachments, wherever the chat works.
app.get('/api/sessions/:id/image', async (req, reply) => {
  let cwd: string;
  try {
    cwd = (await openSession((req.params as { id: string }).id)).cwd;
  } catch {
    return reply.code(404).send({ error: 'That chat does not exist.' });
  }
  return sendImage(reply, await openChatImage(cwd, (req.query as { path?: unknown }).path));
});

// The Files view: every file in a chat's folder, and one of them to read. Nothing outside the folder.
async function chatCwd(id: string): Promise<string> {
  try {
    return (await openSession(id)).cwd;
  } catch {
    throw new FileError(404, 'That chat does not exist.');
  }
}

app.get('/api/sessions/:id/files', async (req): Promise<ChatFileList> =>
  listChatFiles(await chatCwd((req.params as { id: string }).id), { ignored: (req.query as { ignored?: unknown }).ignored === '1' }));

app.get('/api/sessions/:id/files/read', async (req): Promise<FilePreview> =>
  previewChatFile(await chatCwd((req.params as { id: string }).id), (req.query as { path?: unknown }).path));

// Edit mode: the files in data/sessions and the folders added from this computer, to browse, read and change.
const workspaceQuery = (req: { query: unknown }) => req.query as Record<string, unknown>;

app.get('/api/workspace/roots', async () => workspaceRoots());
app.get('/api/workspace/list', async (req) => listFolder(workspaceQuery(req).path));
app.get('/api/workspace/read', async (req) => readWorkspaceFile(workspaceQuery(req).path));
app.get('/api/workspace/image', async (req, reply) => sendImage(reply, await workspaceImage(workspaceQuery(req).path)));
app.get('/api/workspace/stat', async (req) => statFiles(workspaceQuery(req).path));
app.get('/api/workspace/files', async (req) => allFiles(workspaceQuery(req).path));
app.get('/api/workspace/search', async (req) => {
  const query = workspaceQuery(req);
  return searchFiles(query.path, query.q, { caseSensitive: query.case === '1', regex: query.regex === '1' });
});
app.get('/api/workspace/git', async (req) => workspaceGit(workspaceQuery(req).path, workspaceQuery(req).focus));
app.get('/api/workspace/git/history', async req => historyPage(workspaceQuery(req)));
// The branches, remote branches and tags the repository a folder is in can switch to, and switching.
app.get('/api/workspace/git/refs', async req => gitRefs(workspaceQuery(req).path));
app.post('/api/workspace/git/switch', async (req) => {
  const body = (req.body ?? {}) as { path?: unknown; kind?: unknown; name?: unknown };
  return switchRef(body.path, body.kind, body.name);
});
app.get('/api/workspace/git/commit', async req => commitDetail(workspaceQuery(req)));
app.get('/api/workspace/git/commit/diff', async req => commitDiff(workspaceQuery(req)));
app.get('/api/workspace/git/pulls', async req => listPulls(workspaceQuery(req)));
app.get('/api/workspace/git/pull', async req => pullDetail(workspaceQuery(req)));
app.get('/api/workspace/git/pull/files', async req => pullFiles(workspaceQuery(req)));
app.get('/api/workspace/git/pull/commits', async req => pullCommits(workspaceQuery(req)));
app.get('/api/workspace/git/pull/commit/files', async req => pullCommitFiles(workspaceQuery(req)));
app.get('/api/workspace/repos', async () => workspaceRepos());
app.get('/api/workspace/git/base', async (req) => {
  const { repo, path, area, from } = workspaceQuery(req);
  return workspaceReviewBase(repo, path, area, from);
});
app.get('/api/workspace/git/diff', async (req) => {
  const query = workspaceQuery(req);
  return workspaceDiff(query.repo, { path: query.path, from: query.from, area: query.area, context: query.context }, query.whole === '1');
});
app.put('/api/workspace/file', { bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
  const body = (req.body ?? {}) as { path?: unknown; text?: unknown; base?: unknown };
  try {
    return await saveWorkspaceFile(body.path, body.text, body.base);
  } catch (err) {
    if (err instanceof SaveConflict) return reply.code(409).send({ error: err.message, file: err.file });
    throw err;
  }
});
app.post('/api/workspace/file', async (req, reply) => {
  const body = (req.body ?? {}) as { path?: unknown; kind?: unknown };
  return reply.code(201).send(await createEntry(body.path, body.kind));
});
app.patch('/api/workspace/file', async (req) => {
  const body = (req.body ?? {}) as { path?: unknown; to?: unknown };
  return renameEntry(body.path, body.to);
});
app.delete('/api/workspace/file', async (req) => {
  await deleteEntry(workspaceQuery(req).path);
  return { ok: true };
});

// The person's own picture, shown instead of their initials. It arrives as raw bytes, already cropped and shrunk.
app.get('/api/me/avatar', async (_req, reply) => {
  const avatar = await openAvatar();
  return reply
    .header('content-type', avatar.type)
    .header('cache-control', 'private, max-age=31536000, immutable')
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "sandbox; default-src 'none'")
    .send(avatar.stream);
});

app.put('/api/me/avatar', { bodyLimit: MAX_AVATAR_BYTES }, async (req, reply) => {
  if (!Buffer.isBuffer(req.body)) return reply.code(400).send({ error: 'Send the picture itself as the body.' });
  return { avatar: await saveAvatar(req.body) };
});

app.delete('/api/me/avatar', async () => {
  await removeAvatar();
  return { ok: true };
});

// A file attached to a chat arrives as its raw bytes and is saved in the data directory.
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) => {
  done(null, body);
});

// Voice input (see voice.ts): what is set up, the speech models, and recordings to transcribe.
app.get('/api/voice', async (): Promise<VoiceStatus> => voiceStatus());
app.put('/api/voice', { bodyLimit: 4 * 1024 }, async (req): Promise<VoiceStatus> => setVoicePrefs(req.body));
app.post('/api/voice/models/:id', async (req): Promise<VoiceStatus> => {
  downloadModel((req.params as { id: string }).id);
  return voiceStatus();
});
app.delete('/api/voice/models/:id', async (req): Promise<VoiceStatus> => {
  deleteModel((req.params as { id: string }).id);
  return voiceStatus();
});
// A recording arrives as WAV bytes. It is transcribed and not kept.
app.addContentTypeParser('audio/wav', { parseAs: 'buffer', bodyLimit: MAX_VOICE_BYTES }, (_req, body, done) => {
  done(null, body);
});
app.post('/api/voice/transcribe', { bodyLimit: MAX_VOICE_BYTES }, async (req): Promise<{ text: string }> => {
  if (!Buffer.isBuffer(req.body)) throw new VoiceError('Send the recording as audio/wav.');
  return { text: await transcribe(req.body) };
});

app.get('/api/themes', () => listThemes());
app.post('/api/themes', { bodyLimit: 16 * 1024 }, async (req, reply) => reply.code(201).send(await saveTheme(req.body)));
app.post('/api/themes/images', { bodyLimit: MAX_BACKGROUND_BYTES }, async (req) => saveBackground(req.body));
app.put('/api/themes/:id', { bodyLimit: 16 * 1024 }, async (req) => updateTheme((req.params as { id: string }).id, req.body));
app.delete('/api/themes/:id', async (req) => {
  await deleteTheme((req.params as { id: string }).id);
  return { ok: true };
});

app.post('/api/sessions/:id/files', { bodyLimit: MAX_UPLOAD_BYTES }, async (req, reply): Promise<Upload | undefined> => {
  if (!Buffer.isBuffer(req.body)) {
    reply.code(400).send({ error: 'Send the file itself as the body.' });
    return;
  }
  let sessionId: string;
  try {
    sessionId = (await openSession((req.params as { id: string }).id)).sessionId;
  } catch {
    reply.code(404).send({ error: 'That chat does not exist.' });
    return;
  }
  return saveUpload(sessionId, (req.query as { name?: unknown }).name, req.body);
});

// Notes and saved prompts share the Markdown editor's operations.
for (const library of [notes, prompts]) {
  const base = `/api/${library.collection}`;
  app.get(base, async (): Promise<NoteNode[]> => library.listNotes());

  app.get(`${base}/content`, async (req): Promise<NoteContent> => library.readNote(pathOf(req)));

  app.put(`${base}/content`, { bodyLimit: 6 * 1024 * 1024 }, async (req, reply) => {
    const body = (req.body ?? {}) as { path?: unknown; text?: unknown; base?: unknown };
    try {
      return await library.saveNote(body.path, body.text, body.base);
    } catch (err) {
      // Changed somewhere else: the newer text goes back, for the editor to show.
      if (err instanceof NoteError && err.status === 409) {
        return reply.code(409).send({ error: err.message, note: await library.readNote(body.path) });
      }
      throw err;
    }
  });

  app.post(base, async (req) => {
    const body = (req.body ?? {}) as { parent?: unknown; title?: unknown };
    return { path: await library.createNote(body.parent ?? '', body.title) };
  });

  app.patch(base, async (req) => {
    const body = (req.body ?? {}) as { path?: unknown; title?: unknown; parent?: unknown };
    return { path: await library.moveNote(body.path, body.title, body.parent) };
  });

  app.delete(base, async (req) => {
    await library.deleteNote(pathOf(req));
    return { ok: true };
  });

  // A note as a .md file, or it and its sub-notes (or every note, with no path) as a .zip.
  app.get(`${base}/export`, async (req, reply) => {
    const query = req.query as { path?: unknown; format?: unknown };
    const file = await library.exportNotes(query.path ?? '', query.format === 'zip');
    const ascii = file.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return reply
      .header('content-type', file.type)
      .header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(file.data);
  });
}

app.get('/api/terminals', async (): Promise<TerminalInfo[]> => listTerminals());

app.post('/api/terminals', async (req): Promise<TerminalInfo> => {
  return openTerminal((req.body as { path?: unknown } | null)?.path);
});

app.delete('/api/terminals/:id', async (req) => {
  closeTerminal((req.params as { id: string }).id);
  return { ok: true };
});

registerWs(app);

const hasWebBuild = existsSync(config.webDist);
if (hasWebBuild) {
  await app.register(fastifyStatic, { root: config.webDist });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    shutdownAll();
    closeAllTerminals();
    flushDrafts();
    flushDevices();
    void app.close().finally(() => process.exit(0));
  });
}

await app.listen({ port: config.port, host: config.host });

const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a && a.family === 'IPv4' && !a.internal)
  .map((a) => a!.address);

/** A QR code for signing in one device without typing the token, or a line saying how to get one. */
async function startupQr(): Promise<string[]> {
  const base = shareUrls()[0];
  if (!base) {
    return config.container || config.host === '0.0.0.0'
      ? ['', '  Set CLACK_URL to the address other devices open, and a sign-in QR code is printed here.']
      : [];
  }
  const minutes = STARTUP_TTL_MS / 60_000;
  const pairing = createPairing(null, STARTUP_TTL_MS);
  const qr = await QRCode.toString(pairLink(base, pairing.code), { type: 'terminal', small: true });
  logAccess(`Printed a sign-in code at startup, good once, for ${minutes} minutes`);
  return [
    '',
    `  Or scan this to sign in a phone (${base}). It works once, for the next ${minutes} minutes:`,
    '',
    // The last line can be nothing but colour codes.
    ...qr
      .split('\n')
      .filter((line) => line.replace(/\x1b\[[\d;]*m/g, '').trim())
      .map((line) => `  ${line}`),
  ];
}

const lines = ['', 'clack is running', ''];
if (config.container) {
  // The container's own addresses mean nothing outside it: what counts is the port the host publishes.
  lines.push('  In a container. Open the port it is published on (4317 unless changed):');
  lines.push('  With the default Compose settings, open http://127.0.0.1:4317 on the host.');
} else {
  lines.push(`  This computer:  http://localhost:${config.port}`);
  if (config.host === '0.0.0.0') {
    for (const address of lanAddresses) lines.push(`  Local network:  http://${address}:${config.port}`);
  }
}
lines.push('', `  Access token:   ${config.token}`);
lines.push(config.tokenSource === 'env' ? '  (from CLACK_TOKEN)' : `  (saved in ${tokenFile})`);
lines.push(...(await startupQr()));
lines.push('', `  Chats work in folders under ${config.sessionsDir}`);
lines.push(`  Activity is logged to ${logDir}`);
lines.push(`  Terminals in the UI are ${config.terminal ? 'on (set CLACK_TERMINAL=off to turn them off)' : 'off'}`);
{
  // Voice input is optional: without whisper.cpp, clack runs as usual and says so here and in the composer.
  const voice = voiceStatus();
  if (!voice.enabled) lines.push('  Voice input is off (set CLACK_VOICE_INPUT=on to turn it on)');
  else if (voice.available) lines.push(`  Voice input is on, transcribed here with whisper.cpp (${voice.command})`);
  else lines.push(`  ${voice.reason}${voice.command ? '' : ` ${voice.install}`}`);
}
if (!hasWebBuild) {
  lines.push('', '  No web build found. Run `npm run build`, or use `npm run dev` and open the Vite URL.');
}
console.log(lines.join('\n') + '\n');
