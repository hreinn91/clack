import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { findCommand } from '../../commands.ts';
import { config } from '../../config.ts';

export const executable = () => findCommand(config.antigravityPath);
export const missing = 'Install the Antigravity CLI (agy) on the Clack server or set CLACK_ANTIGRAVITY_PATH.';
export const signIn = 'Sign in with agy login on the Clack server, then refresh.';
export const update = 'Update the Antigravity CLI on the Clack server. This version does not support the required ACP features.';

// Never inherit Clack's token, provider keys, NODE_OPTIONS or unrelated server secrets.
function environment() {
  const keys = ['PATH', 'HOME', 'USER', 'SHELL', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', 'SYSTEMROOT', 'USERPROFILE',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE'];
  return Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]!]));
}

export async function cli(args: string[], timeout = 8000): Promise<string> {
  const path = executable();
  if (!path) throw new Error(missing);
  try {
    const { stdout } = await promisify(execFile)(path, args, { cwd: config.dataDir, env: environment(), timeout, maxBuffer: 2_000_000 });
    return stdout;
  } catch {
    // execFile errors can contain account details, paths and CLI log output.
    throw new Error(`Antigravity could not run agy ${args[0]}. Check agy login --status and the installed version.`);
  }
}

const bubblewrap = '/usr/bin/bwrap';
const sandboxError = 'Antigravity needs working bubblewrap (bwrap) and unprivileged user namespaces on Linux. Check the server sandbox settings.';

export async function checkSandbox() {
  if (process.platform === 'darwin') {
    if (!existsSync('/usr/bin/sandbox-exec')) throw new Error('Antigravity requires sandbox-exec on macOS.');
    return;
  }
  if (process.platform !== 'linux') throw new Error('Clack supports Antigravity on macOS and Linux.');
  try {
    await promisify(execFile)(bubblewrap, ['--ro-bind', '/', '/', '--', '/bin/true'], { timeout: 3000, env: environment() });
  } catch {
    throw new Error(sandboxError);
  }
}

// agy's --sandbox restricts the terminal. Also constrain the worker and its descendants,
// including native file tools, on macOS and Linux. Leave the CLI's conversation store writable in Plan.
function launch(path: string, cwd: string, temp: string, writable: boolean) {
  const args = ['acp', '--stdio', '--process-per-session', '--sandbox', '--disable-telemetry', '--include-default-customizations=false'];
  const stores = ['antigravity-cli', 'antigravity-unified-session'].map(dir => join(homedir(), '.gemini', dir));
  if (realpathSync(cwd) !== cwd) throw new Error('The Antigravity workspace has moved. Reopen the folder to continue.');
  const allowed = [temp, ...stores, ...(writable ? [cwd] : [])];
  if (process.platform === 'darwin') {
    const profile = ['(version 1)', '(allow default)', '(deny file-write*)', '(allow file-write* (literal "/dev/null") (literal "/dev/tty"))',
      ...allowed.map(dir => `(allow file-write* (subpath ${JSON.stringify(dir)}))`)].join('\n');
    return ['/usr/bin/sandbox-exec', ['-p', profile, path, ...args]] as const;
  }
  if (process.platform === 'linux' && existsSync(bubblewrap)) {
    return [bubblewrap, ['--die-with-parent', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc',
      ...allowed.filter(existsSync).flatMap(dir => ['--bind', dir, dir]), '--', path, ...args]] as const;
  }
  throw new Error(sandboxError);
}

type Id = string | number;
type Frame = { id?: Id; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code: number; message: string } };
type Pending = { resolve(value: unknown): void; reject(error: Error): void; timeout?: NodeJS.Timeout };
type Init = { protocolVersion: number; agentCapabilities?: { loadSession?: boolean; promptCapabilities?: { image?: boolean };
  sessionCapabilities?: { resume?: object; fork?: object }; _meta?: { antigravity?: { systemPrompt?: { append?: boolean } } } } };

const active = new Set<Acp>();
export function shutdownAll() {
  for (const agent of active) agent.close();
}

/** One ACP connection, one workspace. Never multiplex permission requests across chats. */
export class Acp {
  private child: ChildProcessWithoutNullStreams;
  private sequence = 0;
  private pending = new Map<number, Pending>();
  private ended = false;
  readonly closed: Promise<void>;
  onUpdate?: (sessionId: string, update: Record<string, unknown>) => void;
  onRequest?: (method: string, params: Record<string, unknown>, respond: (result: unknown) => void) => void;

  constructor(cwd: string, writable = false) {
    const path = executable();
    if (!path) throw new Error(missing);
    const temp = realpathSync(mkdtempSync(join(tmpdir(), 'clack-agy-')));
    let command;
    try {
      command = launch(path, cwd, temp, writable);
    } catch (error) {
      void rm(temp, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const [binary, args] = command;
    const child = this.child = spawn(binary, args, {
      cwd, env: { ...environment(), TMPDIR: temp, TMP: temp, TEMP: temp }, stdio: 'pipe', detached: process.platform !== 'win32',
    });
    active.add(this);
    child.stderr.resume(); // Diagnostics can contain credentials. Never forward them to the chat.
    this.closed = new Promise(resolve => child.once('close', () => {
      active.delete(this);
      this.close(new Error('Antigravity exited. Check agy login --status and ACP sandbox support on the server.'));
      void rm(temp, { recursive: true, force: true }).catch(() => undefined);
      resolve();
    }));
    child.on('error', () => this.close(new Error(missing)));
    child.stdin.on('error', () => this.close());
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (!line.trim() || this.ended) return;
      try {
        this.receive(JSON.parse(line));
      } catch {
        this.close(new Error('Antigravity sent an invalid ACP message.'));
      }
    });
  }

  private send(frame: Frame) {
    if (!this.ended) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  }

  private receive(frame: Frame) {
    const { method, id, params = {} } = frame;
    if (method) {
      if (id === undefined) {
        if (method === 'session/update' && typeof params.sessionId === 'string' && params.update && typeof params.update === 'object') {
          this.onUpdate?.(params.sessionId, params.update as Record<string, unknown>);
        }
      } else if (method === 'session/request_permission' || method === 'elicitation/create') {
        const respond = (result: unknown) => this.send({ id, result });
        if (this.onRequest) this.onRequest(method, params, respond);
        else respond(method === 'elicitation/create' ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } });
      } else {
        this.send({ id, error: { code: -32601, message: 'Client method not supported' } });
      }
      return;
    }
    if (typeof id !== 'number') return;
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    clearTimeout(call.timeout);
    if (frame.error) {
      const message = frame.error.message.replace(/[0-9a-f]{64}/gi, '[redacted]');
      call.reject(new Error(frame.error.code === -32601 ? update : /authenticat|not logged|sign in/i.test(message)
        ? signIn : `Antigravity: ${message.slice(0, 400)}`));
    } else call.resolve(frame.result);
  }

  request<T>(method: string, params: object, timeout = 20_000): Promise<T> {
    return new Promise((resolve, reject) => {
      if (this.ended) return reject(new Error('Antigravity stopped.'));
      const id = ++this.sequence;
      const call: Pending = { resolve: value => resolve(value as T), reject };
      if (timeout) call.timeout = setTimeout(() => this.close(new Error(`Antigravity timed out during ${method}.`)), timeout);
      this.pending.set(id, call);
      this.send({ id, method, params: params as Record<string, unknown> });
    });
  }

  async initialize() {
    const reply = await this.request<Init>('initialize', {
      protocolVersion: 1, clientCapabilities: { elicitation: { form: {}, url: {} } }, clientInfo: { name: 'clack', version: '0.1.0' },
    }, 8000);
    if (reply.protocolVersion !== 1 || !reply.agentCapabilities?.loadSession) throw new Error(update);
    return reply.agentCapabilities;
  }

  cancel(sessionId: string) {
    this.send({ method: 'session/cancel', params: { sessionId } });
  }

  close(error = new Error('Antigravity stopped.')) {
    if (this.ended) return;
    this.ended = true;
    for (const call of this.pending.values()) {
      clearTimeout(call.timeout);
      call.reject(error);
    }
    this.pending.clear();
    const child = this.child;
    this.child.stdin.end();
    if (!child.pid || child.exitCode !== null || child.signalCode) return;
    const kill = setTimeout(() => {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid!, 'SIGKILL');
      } catch { /* already stopped */ }
    }, 1800);
    kill.unref();
    void this.closed.then(() => clearTimeout(kill));
  }
}
