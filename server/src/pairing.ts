import { createHash, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { config } from './config.ts';

/**
 * A sign-in code lets one more device in without typing the token. Only a
 * signed-in device (or the server's own startup output) can make one, it works
 * once, and it stops working after a few minutes. Like the cookie secrets, the
 * codes are only kept as hashes.
 */
type Pending = { expiresAt: number; /** The device that asked for the code; null for the one printed at startup. */ by: string | null };

/** How long a code made on a signed-in device works. */
export const PAIR_TTL_MS = 2 * 60_000;
/** The startup code gives someone time to find their phone. */
export const STARTUP_TTL_MS = 10 * 60_000;

const pending = new Map<string, Pending>();
const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');

function sweep(now = Date.now()): void {
  for (const [hash, entry] of pending) if (entry.expiresAt <= now) pending.delete(hash);
}

/** A new code. A device has one code at a time: asking again replaces the last one. */
export function createPairing(by: string | null, ttlMs = PAIR_TTL_MS): { code: string; expiresAt: number } {
  sweep();
  if (by) for (const [hash, entry] of pending) if (entry.by === by) pending.delete(hash);
  const code = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + ttlMs;
  pending.set(hashOf(code), { expiresAt, by });
  return { code, expiresAt };
}

/** Uses a code up. Returns who made it, or undefined if it is wrong, used already, or expired. */
export function redeemPairing(code: unknown): Pending | undefined {
  sweep();
  if (typeof code !== 'string' || code.length > 100) return undefined;
  const hash = hashOf(code);
  const entry = pending.get(hash);
  if (!entry) return undefined;
  pending.delete(hash);
  return entry;
}

/** Codes made by a device stop working when it is signed out. */
export function dropPairings(by: string): void {
  for (const [hash, entry] of pending) if (entry.by === by) pending.delete(hash);
}

/** Private ranges people use at home come first, ahead of VPN and container bridge addresses. */
function rank(address: string): number {
  if (address.startsWith('192.168.')) return 0;
  if (address.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
  return 3;
}

/**
 * Addresses another device can open this server at, best guess first. In a
 * container, or when the server only listens on this computer, there is no way
 * to know, so only CLACK_URL counts there.
 */
export function shareUrls(): string[] {
  if (config.publicUrl) return [config.publicUrl];
  if (config.container || config.host !== '0.0.0.0') return [];
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address)
    .sort((a, b) => rank(a) - rank(b))
    .map((address) => `http://${address}:${config.port}`);
}

/** The link a sign-in QR code holds. The code is after '#', so the browser never sends it in a request line. */
export function pairLink(base: string, code: string): string {
  return `${base.replace(/\/+$/, '')}/#pair=${code}`;
}
