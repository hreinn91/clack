import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';

// Signed-in devices, sign-in codes and the sign-in log, against a real server
// with a data directory of its own, so the list of devices it keeps is too.

const TOKEN = 'devices-test';
const port = 45000 + Math.floor(Math.random() * 2000);
const data = mkdtempSync(join(tmpdir(), 'clack-devices-'));
const server = spawn(process.execPath, ['src/index.ts'], {
  cwd: join(import.meta.dirname, '..'),
  env: { ...process.env, CLACK_DATA_DIR: data, CLACK_TOKEN: TOKEN, CLACK_PORT: String(port), CLACK_HOST: '127.0.0.1', CLACK_CODEX: 'off', CLACK_TERMINAL: 'off' },
  stdio: 'ignore',
});

after(async () => {
  // The server writes its logs until it has stopped: only then is its folder removed.
  if (server.exitCode === null && server.signalCode === null) {
    await new Promise((done) => {
      server.once('exit', done);
      server.kill();
    });
  }
  rmSync(data, { recursive: true, force: true, maxRetries: 3 });
});

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:130.0) Gecko/20100101 Firefox/130.0';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';

type Reply = { status: number; body: any; cookie?: string };

function send(path: string, { method = 'GET', cookie, agent, origin, body }: { method?: string; cookie?: string; agent?: string; origin?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (agent) headers['user-agent'] = agent;
  if (origin) headers.origin = origin;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Promise<Reply>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        let parsed: unknown = text;
        try {
          parsed = JSON.parse(text);
        } catch {
          // Not JSON.
        }
        resolve({ status: res.statusCode ?? 0, body: parsed, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] });
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function signIn(agent: string): Promise<string> {
  const reply = await send('/api/login', { method: 'POST', agent, body: { token: TOKEN } });
  assert.equal(reply.status, 200);
  assert.ok(reply.cookie?.startsWith('clack_session='));
  return reply.cookie!;
}

/** A WebSocket opened as a signed-in browser, and every message it gets. */
async function connect(cookie: string): Promise<{ socket: WebSocket; messages: any[]; closed: Promise<number> }> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie } });
  const messages: any[] = [];
  socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  const closed = new Promise<number>((resolve) => socket.on('close', (code) => resolve(code)));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  return { socket, messages, closed };
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

before(async () => {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await send('/api/me')).status === 200) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('the server did not start');
});

test('each sign-in gets a cookie of its own, and signing one device out ends only that one', async () => {
  const phone = await signIn(IPHONE);
  const laptop = await signIn(MAC);
  assert.notEqual(phone, laptop);

  const list = await send('/api/devices', { cookie: phone });
  assert.equal(list.status, 200);
  const names = list.body.map((d: { name: string }) => d.name).sort();
  assert.deepEqual(names, ['Mac · Firefox', 'iPhone · Safari']);
  assert.equal(list.body.find((d: { current: boolean }) => d.current).name, 'iPhone · Safari');
  assert.ok(list.body.every((d: { via: string }) => d.via === 'token'));

  // Only hashes are kept: no cookie in the file could be used to sign in.
  const stored = readFileSync(join(data, 'devices.json'), 'utf8');
  for (const cookie of [phone, laptop]) assert.ok(!stored.includes(cookie.split('=')[1]!), 'a cookie secret was written to disk');

  const laptopId = list.body.find((d: { name: string }) => d.name === 'Mac · Firefox').id;
  assert.equal((await send(`/api/devices/${laptopId}`, { method: 'PATCH', cookie: phone, body: { name: '  Work   laptop ' } })).status, 200);
  const renamed = await send('/api/devices', { cookie: laptop });
  assert.equal(renamed.body.find((d: { id: string }) => d.id === laptopId).name, 'Work laptop');

  assert.equal((await send(`/api/devices/${laptopId}`, { method: 'DELETE', cookie: phone })).status, 200);
  assert.equal((await send('/api/sessions', { cookie: laptop })).status, 401, 'the signed-out device is out');
  assert.equal((await send('/api/sessions', { cookie: phone })).status, 200, 'the other one is not');
  assert.equal((await send('/api/me', { cookie: laptop })).body.authed, false);

  // Signing out of this device forgets it as well, so a copy of the cookie is no good either.
  assert.equal((await send('/api/logout', { method: 'POST', cookie: phone })).status, 200);
  assert.equal((await send('/api/sessions', { cookie: phone })).status, 401);
});

test('a sign-in code signs in one device, once, and only a signed-in device can make one', async () => {
  assert.equal((await send('/api/pair', { method: 'POST', body: {} })).status, 401);

  const laptop = await signIn(MAC);
  const pairing = await send('/api/pair', { method: 'POST', cookie: laptop, body: {} });
  assert.equal(pairing.status, 200);
  assert.match(pairing.body.code, /^[\w-]{43}$/, '256 random bits');
  assert.ok(pairing.body.expiresAt > Date.now() && pairing.body.expiresAt <= Date.now() + 2 * 60_000 + 1000);
  // Listening on 127.0.0.1 only: no address another device could reach.
  assert.deepEqual(pairing.body.urls, []);

  const phone = await send('/api/pair/redeem', { method: 'POST', agent: ANDROID, body: { code: pairing.body.code } });
  assert.equal(phone.status, 200);
  assert.equal((await send('/api/sessions', { cookie: phone.cookie })).status, 200);
  const devices = await send('/api/devices', { cookie: laptop });
  assert.equal(devices.body.find((d: { name: string }) => d.name === 'Android · Chrome')?.via, 'pair');

  const again = await send('/api/pair/redeem', { method: 'POST', agent: ANDROID, body: { code: pairing.body.code } });
  assert.equal(again.status, 401, 'a code works once');
  assert.equal(again.cookie, undefined);

  // A newer code replaces the last one, and a code put away stops working at once.
  const first = (await send('/api/pair', { method: 'POST', cookie: laptop, body: {} })).body.code;
  const second = (await send('/api/pair', { method: 'POST', cookie: laptop, body: {} })).body.code;
  assert.equal((await send('/api/pair/redeem', { method: 'POST', body: { code: first } })).status, 401);
  assert.equal((await send('/api/pair', { method: 'DELETE', cookie: laptop })).status, 200);
  assert.equal((await send('/api/pair/redeem', { method: 'POST', body: { code: second } })).status, 401);
});

test('the device showing a code hears when it is used, and a device signed out elsewhere is disconnected', async () => {
  const laptop = await signIn(MAC);
  const live = await connect(laptop);
  const code = (await send('/api/pair', { method: 'POST', cookie: laptop, body: {} })).body.code;
  const phone = await send('/api/pair/redeem', { method: 'POST', agent: IPHONE, body: { code } });
  assert.equal(phone.status, 200);
  await until(() => live.messages.some((m) => m.t === 'paired'), 'the paired message');
  assert.equal(live.messages.find((m) => m.t === 'paired').name, 'iPhone · Safari');

  // The phone signs the laptop out: the laptop's open page is told at once.
  const laptopId = (await send('/api/devices', { cookie: laptop })).body.find((d: { current: boolean }) => d.current).id;
  assert.equal((await send(`/api/devices/${laptopId}`, { method: 'DELETE', cookie: phone.cookie })).status, 200);
  assert.equal(await live.closed, 4401);
});

test('a browser with the cookie from before devices were listed stays signed in and gets one of its own', async () => {
  const legacy = `clack_session=${createHmac('sha256', TOKEN).update('clack-session-v1').digest('base64url')}`;
  // Two tabs coming back at once share one device.
  const [a, b] = await Promise.all([send('/api/me', { cookie: legacy, agent: IPHONE }), send('/api/me', { cookie: legacy, agent: IPHONE })]);
  assert.equal(a.body.authed, true);
  assert.ok(a.cookie && a.cookie !== legacy, 'swapped for a cookie of its own');
  assert.equal(a.cookie, b.cookie);
  assert.equal((await send('/api/sessions', { cookie: a.cookie })).status, 200);
  const devices = (await send('/api/devices', { cookie: a.cookie })).body as { via: string }[];
  assert.equal(devices.filter((d) => d.via === 'legacy').length, 1);
});

test('sign-in activity is logged with the device and address, and never what was typed', async () => {
  const typo = `${TOKEN}-typo`;
  assert.equal((await send('/api/login', { method: 'POST', agent: MAC, body: { token: typo } })).status, 401);
  const badCode = 'x'.repeat(43);
  assert.equal((await send('/api/pair/redeem', { method: 'POST', agent: MAC, body: { code: badCode } })).status, 401);
  const laptop = await signIn(MAC);
  assert.equal((await send('/api/sessions', { cookie: laptop, origin: 'http://elsewhere.example' })).status, 403);
  assert.equal((await send('/api/sessions', { cookie: laptop, origin: 'http://elsewhere.example' })).status, 403);

  const page = await send('/api/logs?limit=2000', { cookie: laptop });
  assert.equal(page.status, 200);
  const access = (page.body.entries as { kind: string; text: string; device?: string; ip?: string; error?: boolean; sessionId: string }[]).filter(
    (e) => e.kind === 'access',
  );
  const has = (text: string) => access.find((e) => e.text.includes(text));

  const signedIn = access.filter((e) => e.text === 'Signed in with the access token');
  assert.deepEqual([...new Set(signedIn.map((e) => e.device))].sort(), ['Mac · Firefox', 'iPhone · Safari']);
  assert.ok(signedIn.every((e) => e.ip === '127.0.0.1' && e.sessionId === ''));
  assert.ok(has('Signed in with a sign-in code from Mac · Firefox'));
  assert.ok(has('Showed a sign-in code'));
  assert.ok(has('Signed out'));
  assert.ok(has('Renamed a device from "Mac · Firefox" to "Work laptop"'));
  assert.ok(has('Signed out "'), 'signing another device out');
  assert.ok(has('Moved to a sign-in of its own'));
  assert.equal(access.filter((e) => e.text.includes('Moved to a sign-in of its own')).length, 1, 'two tabs, one device');
  assert.equal(has('Wrong access token, from Mac · Firefox')?.error, true);
  assert.equal(has('Sign-in code refused')?.error, true);
  // Once per site, however often it tries.
  assert.equal(access.filter((e) => e.text.startsWith('Refused a request from another website: http://elsewhere.example')).length, 1);

  const all = JSON.stringify(page.body.entries);
  assert.ok(!all.includes(typo), 'a wrong token is never logged');
  assert.ok(!all.includes(badCode), 'a wrong code is never logged');
  assert.ok(!all.includes(laptop.split('=')[1]!), 'a cookie is never logged');
});
