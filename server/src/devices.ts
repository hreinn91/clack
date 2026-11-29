import { createHash, createHmac, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DeviceInfo, DeviceVia } from '../../shared/protocol.ts';
import { config, devicesFile } from './config.ts';
import { logAccess } from './log.ts';

/**
 * Every signed-in browser is a device with a secret of its own, kept in its
 * cookie. Only a hash of each secret is stored, so the file cannot be used to
 * sign in. Signing one device out deletes its entry and nothing else.
 */
export type Device = {
  id: string;
  /** sha256 of the cookie secret, hex. */
  hash: string;
  name: string;
  created: number;
  lastSeen: number;
  via: DeviceVia;
};

type Stored = {
  /** Tells whether the access token changed since the file was written: if so, every device is signed out. */
  tokenCheck: string;
  devices: Device[];
};

const YEAR_MS = 365 * 24 * 60 * 60_000;
/** lastSeen is written to disk at most this often per device; it is kept current in memory regardless. */
const SEEN_WRITE_MS = 5 * 60_000;
const MAX_NAME = 60;

/**
 * 'changed' when the list changes, 'removed' with a device's id when it is
 * signed out, and 'paired' when a code a device showed has been used.
 */
export const devicesBus = new EventEmitter<{ changed: []; removed: [id: string]; paired: [by: string, name: string] }>();

const tokenCheck = createHmac('sha256', config.token).update('clack-devices-v1').digest('base64url');
const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');

function load(): Map<string, Device> {
  const byHash = new Map<string, Device>();
  try {
    const stored = JSON.parse(readFileSync(devicesFile, 'utf8')) as Partial<Stored>;
    if (!Array.isArray(stored.devices)) return byHash;
    // A new token signs everyone out, as it always has.
    if (stored.tokenCheck !== tokenCheck) {
      if (stored.devices.length) logAccess(`The access token changed, so every device was signed out (${count(stored.devices.length)})`);
      return byHash;
    }
    const cutoff = Date.now() - YEAR_MS;
    let dropped = 0;
    for (const device of stored.devices) {
      // A device unused for a year has an expired cookie anyway.
      if (device && typeof device.hash === 'string' && device.lastSeen > cutoff) byHash.set(device.hash, device);
      else dropped++;
    }
    if (dropped) logAccess(`Forgot ${count(dropped)} not used for a year`);
  } catch {
    // No file yet, or one that cannot be read: nobody is signed in.
  }
  return byHash;
}

function count(n: number): string {
  return n === 1 ? '1 device' : `${n} devices`;
}

const devices = load();
const lastWritten = new Map<string, number>();

function save(): void {
  const stored: Stored = { tokenCheck, devices: [...devices.values()] };
  mkdirSync(dirname(devicesFile), { recursive: true, mode: 0o700 });
  // Written beside the real file and moved over it, so a crash never leaves half a file.
  const tmp = `${devicesFile}.tmp`;
  writeFileSync(tmp, JSON.stringify(stored, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, devicesFile);
  const now = Date.now();
  for (const device of devices.values()) lastWritten.set(device.id, now);
}

/** A name to tell devices apart until someone picks a better one: "iPhone · Safari". */
export function nameFromAgent(agent: string | undefined): string {
  const ua = agent ?? '';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'Chromebook'
          : /Macintosh|Mac OS X/.test(ua)
            ? 'Mac'
            : /Windows/.test(ua)
              ? 'Windows'
              : /Linux/.test(ua)
                ? 'Linux'
                : 'Device';
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /SamsungBrowser\//.test(ua)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : '';
  return browser ? `${os} · ${browser}` : os;
}

/** Signs a new device in. The secret goes in its cookie and is never kept anywhere else. */
export function addDevice(agent: string | undefined, via: DeviceVia): { device: Device; secret: string } {
  const secret = randomBytes(32).toString('base64url');
  const now = Date.now();
  const device: Device = {
    id: randomBytes(9).toString('base64url'),
    hash: hashOf(secret),
    name: nameFromAgent(agent),
    created: now,
    lastSeen: now,
    via,
  };
  devices.set(device.hash, device);
  save();
  devicesBus.emit('changed');
  return { device, secret };
}

/** The device a cookie secret belongs to, marked as seen just now. */
export function deviceFor(secret: string): Device | undefined {
  const device = devices.get(hashOf(secret));
  if (!device) return undefined;
  const now = Date.now();
  device.lastSeen = now;
  if (now - (lastWritten.get(device.id) ?? 0) > SEEN_WRITE_MS) save();
  return device;
}

export function deviceById(id: string): Device | undefined {
  for (const device of devices.values()) if (device.id === id) return device;
  return undefined;
}

export function listDevices(current: Device | null): DeviceInfo[] {
  return [...devices.values()]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map((d) => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen, via: d.via, current: d.id === current?.id }));
}

/** Gives a device a new name and returns the one it had. */
export function renameDevice(id: string, name: unknown): string {
  const device = deviceById(id);
  if (!device) throw new Error('That device is not signed in.');
  const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '';
  if (!clean) throw new Error('Give the device a name.');
  const before = device.name;
  device.name = clean;
  save();
  devicesBus.emit('changed');
  return before;
}

/** Signs a device out: its cookie stops working at once and its open connections are closed. */
export function removeDevice(id: string): boolean {
  const device = deviceById(id);
  if (!device) return false;
  devices.delete(device.hash);
  lastWritten.delete(id);
  save();
  devicesBus.emit('removed', id);
  devicesBus.emit('changed');
  return true;
}

// lastSeen kept only in memory is written out when the server stops.
export function flushDevices(): void {
  if (devices.size) save();
}
