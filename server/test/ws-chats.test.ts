import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ServerMessage } from '../../shared/protocol.ts';

// One page with two chats open at once, side by side: each chat's snapshot
// and events reach it, closing one leaves the other, and a 'close' that names
// no chat lets go of all of them, as it did when a page had only one.

const base = realpathSync(mkdtempSync(join(tmpdir(), 'clack-ws-chats-')));
mkdirSync(join(base, 'data', 'sessions', 'left'), { recursive: true });
mkdirSync(join(base, 'data', 'sessions', 'right'), { recursive: true });
process.env.CLACK_DATA_DIR = join(base, 'data');
process.env.CLACK_TOKEN ??= 'test-token';
process.env.CLACK_CODEX = 'off';
process.env.CLAUDE_CONFIG_DIR = join(base, 'claude');

const { default: Fastify } = await import('fastify');
const { default: fastifyWebsocket } = await import('@fastify/websocket');
const { registerWs } = await import('../src/ws.ts');
const { createSession } = await import('../src/sessions.ts');

const app = Fastify();
await app.register(fastifyWebsocket);
registerWs(app);
await app.listen({ port: 0, host: '127.0.0.1' });
const port = (app.server.address() as AddressInfo).port;

after(async () => {
  await app.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const left = createSession(join(base, 'data', 'sessions', 'left'), 'claude');
const right = createSession(join(base, 'data', 'sessions', 'right'), 'claude');

/** A page's connection, with what it has been sent so far. */
async function page() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const got: ServerMessage[] = [];
  socket.addEventListener('message', (event) => got.push(JSON.parse(String(event.data)) as ServerMessage));
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const send = (msg: object) => socket.send(JSON.stringify(msg));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
  /** The notices that reached this page since the last look, by chat. */
  const notices = () => {
    const seen = got.splice(0).flatMap((msg) =>
      msg.t === 'event' && msg.event.t === 'item' && msg.event.item.kind === 'notice' ? [`${msg.sessionId === left.sessionId ? 'left' : 'right'}: ${msg.event.item.text}`] : [],
    );
    return seen.sort();
  };
  return { socket, got, send, settle, notices };
}

test('two chats open on one page each get their own snapshot and events', async () => {
  const p = await page();
  p.send({ t: 'open', sessionId: left.sessionId });
  p.send({ t: 'open', sessionId: right.sessionId });
  await p.settle();
  const snapshots = p.got.filter((msg) => msg.t === 'snapshot').map((msg) => (msg as { sessionId: string }).sessionId);
  assert.deepEqual(snapshots.sort(), [left.sessionId, right.sessionId].sort());
  p.got.length = 0;

  left.notice('info', 'from the left');
  right.notice('info', 'from the right');
  await p.settle();
  assert.deepEqual(p.notices(), ['left: from the left', 'right: from the right']);

  // Something sent to a chat this page has not opened is refused, as before.
  p.send({ t: 'seen', sessionId: '00000000-0000-4000-8000-000000000000' });
  await p.settle();
  assert.ok(p.got.some((msg) => msg.t === 'error' && /not open on this connection/.test(msg.message)));
  p.got.length = 0;

  // Closing one leaves the other open.
  p.send({ t: 'close', sessionId: right.sessionId });
  await p.settle();
  left.notice('info', 'still here');
  right.notice('info', 'not for this page');
  await p.settle();
  assert.deepEqual(p.notices(), ['left: still here']);

  // Opened twice, a chat is still sent each event once.
  p.send({ t: 'open', sessionId: left.sessionId });
  await p.settle();
  p.got.length = 0;
  left.notice('info', 'once');
  await p.settle();
  assert.deepEqual(p.notices(), ['left: once']);

  // A 'close' naming no chat lets go of everything.
  p.send({ t: 'open', sessionId: right.sessionId });
  await p.settle();
  p.send({ t: 'close' });
  await p.settle();
  p.got.length = 0;
  left.notice('info', 'gone');
  right.notice('info', 'gone too');
  await p.settle();
  assert.deepEqual(p.notices(), []);
  p.socket.close();
});

test('a chat closed while it was still opening is not opened after all', async () => {
  const p = await page();
  p.send({ t: 'open', sessionId: left.sessionId });
  p.send({ t: 'close', sessionId: left.sessionId });
  await p.settle();
  p.got.length = 0;
  left.notice('info', 'too late');
  await p.settle();
  assert.deepEqual(p.notices(), []);
  p.socket.close();
});
