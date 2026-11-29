import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DeviceVia } from '../../shared/protocol.ts';
import { config } from './config.ts';
import { addDevice, deviceById, deviceFor, nameFromAgent, removeDevice } from './devices.ts';
import type { Device } from './devices.ts';
import { logAccess } from './log.ts';
import { redeemPairing } from './pairing.ts';

const COOKIE = 'clack_session';
const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * Before devices were tracked, every browser got this same value, derived from
 * the token. It still lets a browser in, once: the browser is given a device
 * of its own on its next request and the old value is replaced.
 */
const legacyValue = createHmac('sha256', config.token).update('clack-session-v1').digest('base64url');

function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

function setCookie(reply: FastifyReply, secret: string): void {
  reply.header('set-cookie', `${COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ONE_YEAR}`);
}

/**
 * Who sent a request: their device, 'legacy' for a cookie from before devices
 * were tracked, or null when nobody is signed in.
 */
export function whoIs(req: FastifyRequest): Device | 'legacy' | null {
  const value = readCookie(req, COOKIE);
  if (!value) return null;
  const device = deviceFor(value);
  if (device) return device;
  return safeEqual(value, legacyValue) ? 'legacy' : null;
}

/**
 * Devices just made for browsers with the old cookie, by address and browser.
 * Two tabs coming back at once (after a restart, say) both send the old cookie
 * before either has the new one; they share one device instead of leaving a
 * second behind that nothing uses.
 */
const upgrades = new Map<string, { device: Device; secret: string; at: number }>();
const UPGRADE_SHARED_MS = 30_000;

/** Gives a browser with the old shared cookie a device of its own. */
export function upgradeLegacy(req: FastifyRequest, reply: FastifyReply): Device {
  const now = Date.now();
  for (const [key, entry] of upgrades) if (now - entry.at > UPGRADE_SHARED_MS) upgrades.delete(key);
  const key = `${req.ip}\n${req.headers['user-agent'] ?? ''}`;
  const recent = upgrades.get(key);
  if (recent && deviceById(recent.device.id)) {
    setCookie(reply, recent.secret);
    return recent.device;
  }
  const { device, secret } = addDevice(req.headers['user-agent'], 'legacy');
  upgrades.set(key, { device, secret, at: now });
  setCookie(reply, secret);
  logAccess('Moved to a sign-in of its own (it was signed in before devices were listed)', { device, ip: req.ip });
  return device;
}

/** A signed-in device's cookie starts its year again, so a device in use never times out. */
export function refreshCookie(req: FastifyRequest, reply: FastifyReply): void {
  const value = readCookie(req, COOKIE);
  if (value) setCookie(reply, value);
}

/**
 * Browsers send an Origin header on cross-site requests and on every WebSocket
 * handshake. Rejecting a mismatch stops another website from driving this
 * server through the signed-in browser.
 */
export function sameOrigin(req: FastifyRequest): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// Wrong tokens and wrong sign-in codes count against the same limit.
const failures = new Map<string, { count: number; resetAt: number; reported?: boolean }>();
const MAX_FAILURES = 10;
const WINDOW_MS = 10 * 60_000;

/** Refuses the request if this address has failed too often lately. */
function tooMany(req: FastifyRequest, reply: FastifyReply): boolean {
  const entry = failures.get(req.ip);
  if (entry && entry.resetAt < Date.now()) failures.delete(req.ip);
  const current = failures.get(req.ip);
  if (!current || current.count < MAX_FAILURES) return false;
  // Once per lockout: someone hammering the form should not fill the log.
  if (!current.reported) {
    current.reported = true;
    logAccess(`Sign-in blocked for ${WINDOW_MS / 60_000} minutes after ${MAX_FAILURES} failed attempts from this address`, { ip: req.ip, error: true });
  }
  reply.code(429).send({ error: 'Too many attempts. Try again in a few minutes.' });
  return true;
}

function failed(req: FastifyRequest): void {
  const current = failures.get(req.ip);
  failures.set(req.ip, { count: (current?.count ?? 0) + 1, resetAt: current?.resetAt ?? Date.now() + WINDOW_MS });
}

function signIn(req: FastifyRequest, reply: FastifyReply, via: DeviceVia): Device {
  failures.delete(req.ip);
  const { device, secret } = addDevice(req.headers['user-agent'], via);
  setCookie(reply, secret);
  return device;
}

/** What the browser says it is, for attempts that never got as far as a device. Anything else is quoted as it came. */
function agentOf(req: FastifyRequest): string {
  const agent = req.headers['user-agent'];
  const name = nameFromAgent(agent);
  if (name !== 'Device') return name;
  return agent ? `an unknown client ("${agent.slice(0, 80)}")` : 'an unknown client';
}

export function login(req: FastifyRequest, reply: FastifyReply, token: unknown): boolean {
  if (tooMany(req, reply)) return false;
  if (typeof token !== 'string' || !safeEqual(token.trim(), config.token)) {
    failed(req);
    // What was typed is left out on purpose: a wrong token is often one typo away from the right one.
    logAccess(`Wrong access token, from ${agentOf(req)}`, { ip: req.ip, error: true });
    reply.code(401).send({ error: 'Wrong token' });
    return false;
  }
  const device = signIn(req, reply, 'token');
  logAccess('Signed in with the access token', { device, ip: req.ip });
  return true;
}

/**
 * Signs a device in with a one-time code made on another device. Returns the
 * new device and the id of the one that made the code (null for the startup code).
 */
export function loginWithCode(req: FastifyRequest, reply: FastifyReply, code: unknown): { device: Device; by: string | null } | null {
  if (tooMany(req, reply)) return null;
  const pairing = redeemPairing(code);
  if (!pairing) {
    failed(req);
    logAccess(`Sign-in code refused (wrong, expired or already used), from ${agentOf(req)}`, { ip: req.ip, error: true });
    reply.code(401).send({ error: 'That sign-in code has expired or was already used. Make a new one on a signed-in device.' });
    return null;
  }
  const device = signIn(req, reply, 'pair');
  const maker = pairing.by ? deviceById(pairing.by)?.name : undefined;
  logAccess(
    pairing.by ? `Signed in with a sign-in code from ${maker ?? 'another device'}` : 'Signed in with the sign-in code printed at startup',
    { device, ip: req.ip },
  );
  return { device, by: pairing.by };
}

/** Signs this browser out: its device is forgotten, so the cookie would not work again even if it were kept. */
export function logout(req: FastifyRequest, reply: FastifyReply): void {
  const device = req.device;
  if (device) {
    removeDevice(device.id);
    logAccess('Signed out', { device, ip: req.ip });
  } else if (req.authed) {
    // The old shared cookie, which every browser from before had: only this browser lets go of it.
    logAccess(`Signed out ${agentOf(req)}, which was signed in before devices were listed`, { ip: req.ip });
  }
  clearCookie(reply);
}

export function clearCookie(reply: FastifyReply): void {
  reply.header('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}
