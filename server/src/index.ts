import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import QRCode from 'qrcode';
import type {
  DeviceInfo,
  FileListing,
  FilePreview,
  FolderInfo,
  LogPage,
  Me,
  ModelOption,
  Pairing,
  PlanUsage,
  TerminalInfo,
  Upload,
} from '../../shared/protocol.ts';
import { clearCookie, login, loginWithCode, logout, refreshCookie, sameOrigin, upgradeLegacy, whoIs } from './auth.ts';
import { config, tokenFile } from './config.ts';
import { deviceById, devicesBus, flushDevices, listDevices, removeDevice, renameDevice } from './devices.ts';
import type { Device } from './devices.ts';
import { FileError, listDir, openImage, previewFile } from './files.ts';
import { MAX_UPLOAD_BYTES, saveUpload } from './uploads.ts';
import { ensureFolder, listFolders } from './folders.ts';
import { logAccess, logDir, recentLogs } from './log.ts';
import { listModels } from './models.ts';
import { createPairing, dropPairings, pairLink, shareUrls, STARTUP_TTL_MS } from './pairing.ts';
import { createSession, deleteChat, listSummaries, moveChat, openSession, renameChat, setArchived, shutdownAll } from './sessions.ts';
import { closeAllTerminals, closeTerminal, listTerminals, openTerminal } from './terminal.ts';
import { planUsage } from './usage.ts';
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

app.addHook('onRequest', async (req, reply) => {
  const path = req.url.split('?')[0]!;
  const socket = path === '/ws' || path.startsWith('/ws/');
  if (!path.startsWith('/api/') && !socket) return;
  if (!sameOrigin(req)) {
    logRefusedOrigin(String(req.headers.origin), `${req.method} ${path.slice(0, 100)}`, req.ip);
    return reply.code(403).send({ error: 'Cross-origin request refused' });
  }
  let who = whoIs(req);
  if (who === 'legacy') {
    // A WebSocket handshake cannot set a cookie, and signing in or out makes a
    // device of its own; anywhere else the browser gets its device now.
    if (!socket && (path === '/api/me' || !OPEN_ROUTES.has(path))) who = upgradeLegacy(req, reply);
  } else if (who && path === '/api/me') {
    refreshCookie(req, reply);
  }
  req.authed = who !== null;
  req.device = who === 'legacy' ? null : who;
  if (OPEN_ROUTES.has(path)) return;
  if (!req.authed) return reply.code(401).send({ error: 'Not signed in' });
});

app.get('/api/me', async (req): Promise<Me> => {
  // The name is the server account's by default, so it is kept from anyone not signed in.
  return req.authed
    ? { authed: true, name: config.userName, dataDir: config.dataDir, terminal: config.terminal }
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
  logAccess(`Showed a sign-in code, good until ${new Date(pairing.expiresAt).toLocaleTimeString()}`, { device: req.device, ip: req.ip });
  return { ...pairing, urls: shareUrls() };
});

app.post('/api/pair/redeem', async (req, reply) => {
  const signedIn = loginWithCode(req, reply, (req.body as { code?: unknown } | null)?.code);
  if (!signedIn) return reply;
  if (signedIn.by) devicesBus.emit('paired', signedIn.by, signedIn.device.name);
  return { ok: true };
});

app.get('/api/sessions', async () => listSummaries());

// A chat always runs in a folder directly under data/sessions. The name is
// reduced to a plain folder name first, so it cannot reach anywhere else.
app.post('/api/sessions', async (req, reply) => {
  const name = (req.body as { folder?: unknown } | null)?.folder;
  try {
    return { sessionId: createSession(await ensureFolder(name)).sessionId };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'Could not create that folder.' });
  }
});

// Changes to an existing chat: its name, whether it is put away, and the folder it works in.
app.patch('/api/sessions/:id', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  const body = (req.body ?? {}) as { title?: unknown; archived?: unknown; folder?: unknown };
  try {
    if (body.title !== undefined) await renameChat(id, body.title);
    if (body.folder !== undefined) await moveChat(id, body.folder);
    if (typeof body.archived === 'boolean') await setArchived(id, body.archived);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That change could not be made.' });
  }
});

app.delete('/api/sessions/:id', async (req, reply) => {
  try {
    await deleteChat((req.params as { id: string }).id);
    return { ok: true };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : 'That chat could not be deleted.' });
  }
});

app.get('/api/folders', async (): Promise<FolderInfo[]> => listFolders());

// The most recent activity. The complete record is in the files under `dir`.
app.get('/api/logs', async (req): Promise<LogPage> => {
  const limit = Number((req.query as { limit?: string }).limit) || 500;
  return { dir: logDir, entries: recentLogs(limit) };
});

// How much of the Claude plan's limits is used. `fresh=1` asks Claude Code again rather than answering from memory.
app.get('/api/usage', async (req): Promise<PlanUsage> => planUsage((req.query as { fresh?: string }).fresh === '1'));

app.get('/api/models', async (_req, reply): Promise<ModelOption[] | undefined> => {
  try {
    return await listModels();
  } catch (err) {
    app.log.warn(err, 'could not list models');
    reply.code(502).send({ error: 'Could not get the model list from Claude Code.' });
    return;
  }
});

// ---- the data directory: its files and folders, and shells opened in them ----

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof FileError) return reply.code(err.status).send({ error: err.message });
  return reply.send(err);
});

const pathOf = (req: { query: unknown }) => (req.query as { path?: unknown }).path ?? '';

app.get('/api/files', async (req): Promise<FileListing> => listDir(pathOf(req)));

app.get('/api/files/preview', async (req): Promise<FilePreview> => previewFile(pathOf(req)));

app.get('/api/files/image', async (req, reply) => {
  const image = await openImage(pathOf(req));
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
});

// A file attached to a chat arrives as its raw bytes and is saved in that chat's folder.
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) => {
  done(null, body);
});

app.post('/api/sessions/:id/files', { bodyLimit: MAX_UPLOAD_BYTES }, async (req, reply): Promise<Upload | undefined> => {
  if (!Buffer.isBuffer(req.body)) {
    reply.code(400).send({ error: 'Send the file itself as the body.' });
    return;
  }
  let cwd: string;
  try {
    cwd = (await openSession((req.params as { id: string }).id)).cwd;
  } catch {
    reply.code(404).send({ error: 'That chat does not exist.' });
    return;
  }
  return saveUpload(cwd, (req.query as { name?: unknown }).name, req.body);
});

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
  logAccess(`Printed a sign-in code at startup, good until ${new Date(pairing.expiresAt).toLocaleTimeString()}`);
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
  lines.push('  http://localhost:4317 on the host, or the host\'s address from another device.');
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
if (!hasWebBuild) {
  lines.push('', '  No web build found. Run `npm run build`, or use `npm run dev` and open the Vite URL.');
}
console.log(lines.join('\n') + '\n');
