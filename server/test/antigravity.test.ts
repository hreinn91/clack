import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { LiveSession } from '../src/sessions.ts';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'clack-agt-')));
const data = join(home, 'data');
const cwd = join(data, 'sessions', 'test');
const store = join(home, '.gemini', 'antigravity-cli');
const bin = join(home, 'agy.cjs');
mkdirSync(store, { recursive: true });
mkdirSync(cwd, { recursive: true });
copyFileSync(join(import.meta.dirname, 'fixtures', 'agy.fixture'), bin);
chmodSync(bin, 0o700);
Object.assign(process.env, {
  HOME: home, CLACK_DATA_DIR: data, CLACK_ANTIGRAVITY_PATH: bin, CLACK_ANTIGRAVITY: 'auto',
  CLACK_CODEX: 'off', CLAUDE_CONFIG_DIR: join(home, 'claude'), CLACK_TOKEN: 'test-secret',
});
const external = randomUUID();
const other = randomUUID();
const file = (id: string) => join(store, id + '.json');
const saved = (id: string) => JSON.parse(readFileSync(file(id), 'utf8'));
for (const id of [external, other]) {
  writeFileSync(file(id), JSON.stringify({ sessionId: id, cwd: id === external ? cwd : home,
    title: 'From CLI', events: [{ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Original' } }] }));
}

const { config } = await import('../src/config.ts');
const { antigravity: agent } = await import('../src/agents/antigravity/index.ts');
const { safeTarget } = await import('../src/agents/antigravity/permissions.ts');
const { backends, isProvider } = await import('../src/agents/registry.ts');
const { runClackTool, issueToolToken, validToolToken, readSkill, ANTIGRAVITY_TOOLS } = await import('../src/agents/clackTools.ts');
const { createSession, listSummaries, openSession, deleteChat, shutdownAll, setArchived } = await import('../src/sessions.ts');
const { checkSandbox } = await import('../src/agents/antigravity/acp.ts');
const { Transcript } = await import('../src/agents/antigravity/events.ts');
const { listArtifacts } = await import('../src/artifacts.ts');
const { listPlans } = await import('../src/planLibrary.ts');
const { statsReport } = await import('../src/stats/index.ts');

after(() => {
  shutdownAll();
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
});

async function until(done: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (done()) return;
    await delay(20);
  }
  assert.fail('Timed out waiting for the test ACP peer');
}

async function prompt(chat: LiveSession, text: string) {
  chat.prompt(text);
  await until(() => chat.state === 'idle');
  assert.deepEqual(chat.items.filter(i => i.kind === 'notice' && i.level === 'error'), []);
}

// Keep the fixture offline. Never bypass a platform's write restrictions for a test.
const sandbox = await checkSandbox().then(() => ({}), error => ({ skip: error.message }));

test('Markdown-only plans and native progress updates replay as a single plan', () => {
  const turn = { id: randomUUID(), plan: true };
  const stream = new Transcript(randomUUID(), [turn], {});
  stream.update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Plan' } });
  stream.update({ sessionUpdate: 'plan', entries: [{ content: 'First', status: 'pending' }] });
  stream.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '# Plan\n\n1. First' } });
  stream.finish();
  assert.deepEqual(stream.items.map(i => i.kind), ['user', 'plan']);
  const plan = stream.items.at(-1);
  assert.ok(plan?.kind === 'plan' && plan.markdown === '# Plan\n\n1. First' && plan.steps[0]?.label === 'First');
});

test('discovery, effort variants and quota groups come from the CLI', async () => {
  assert.ok(isProvider('antigravity'));
  assert.equal(backends().at(-1), agent);
  config.antigravity = 'off';
  assert.ok(!backends().includes(agent));
  config.antigravity = 'auto';
  config.antigravityPath = join(home, 'missing');
  assert.ok(!agent.enabled());
  config.antigravity = 'on';
  assert.ok(agent.enabled());
  assert.equal((await agent.status(true)).available, false);
  config.antigravityPath = bin;
  assert.equal((await agent.status(true)).available, !('skip' in sandbox));
  const list = await agent.models();
  assert.equal(list.length, 2);
  assert.equal(list[0]?.value, 'gemini-test');
  assert.deepEqual(list[0]?.efforts, ['low', 'high']);
  assert.deepEqual((await agent.usage(true)).windows, [{
    id: 'weekly', label: 'Gemini · Weekly Limit', used: 25, resetsAt: Date.parse('2030-07-14T00:00:00Z'),
  }]);
});

test('listing limits CLI imports to known folders and removal is reversible', sandbox, async () => {
  const chats = await listSummaries();
  assert.equal(chats.find(s => s.sessionId === external)?.imported, true);
  assert.ok(!chats.some(s => s.sessionId === other));
  await assert.rejects(openSession(other));
  await assert.rejects(agent.remove(external));
  await assert.rejects(agent.remove('../../x'));
  assert.equal(await deleteChat(external), 'archived');
  assert.ok(existsSync(file(external)));
  assert.equal((await listSummaries()).find(s => s.sessionId === external)?.archived, true);
  await setArchived(external, false);
  assert.equal((await listSummaries()).find(s => s.sessionId === external)?.archived, false);
});

test('streamed checklist, attached image, written plan, usage and replay share one native thread', sandbox, async () => {
  const chat = createSession(cwd, 'antigravity');
  assert.equal(chat.mode, 'default');
  await assert.rejects(chat.setMode('auto'));
  await chat.configure({ provider: 'antigravity', model: 'gemini-test', effort: 'low' });
  const image = join(data, 'uploads', chat.chatId, 'sample.png');
  mkdirSync(join(data, 'uploads', chat.chatId), { recursive: true });
  writeFileSync(image, 'test');
  await prompt(chat, 'hello\n\nAttached files:\n- ' + image);
  const native = chat.parts[0]!.sessionId;
  assert.equal(saved(native).sent.image, 'image/png');
  assert.equal(saved(native).sent.effort, 'low');
  assert.ok(chat.items.some(i => i.kind === 'plan' && i.steps[0]?.status === 'completed'));
  assert.ok(chat.items.some(i => i.kind === 'text' && i.text === 'Got answer'));
  assert.equal(chat.meta().context?.percent, 5);
  assert.equal(chat.meta().cache?.last.read, 3);
  const persona = chat.persona;
  await chat.configure({ provider: 'antigravity', model: 'gemini-test', effort: 'high' });
  assert.equal(chat.persona, persona);
  await chat.setMode('plan');
  await prompt(chat, 'plan');
  assert.equal(chat.parts.length, 1);
  assert.equal(saved(native).sent.mode, 'plan');
  assert.ok((await listPlans(listSummaries)).some(p => p.title === 'Small plan' && p.chatId === chat.chatId));
  await until(() => chat.state === 'idle');
  assert.equal(await openSession(chat.chatId), chat);
  const history = await agent.history(native);
  assert.deepEqual(history.map(i => i.id), chat.items.map(i => i.id));
  assert.equal(history.filter(i => i.kind === 'plan').length, 2);
  assert.ok(history.some(i => i.kind === 'plan' && i.markdown?.includes('Test it')));
  const stats = await statsReport({ provider: 'antigravity', scope: 'clack', range: '7', timeZone: 'UTC', titles: new Map() });
  assert.equal(stats.totals.tokens, 40);
  assert.equal(stats.totals.prompts, 2);
  assert.equal(stats.days.at(-1)?.antigravity, 40);
  const copy = await agent.fork(native, 'Copy');
  assert.notEqual(copy, native);
  assert.equal((await agent.history(copy)).length, history.length);
  await agent.remove(copy);
  assert.ok(existsSync(file(native)) && !existsSync(file(copy)));
  await chat.configure({ provider: 'claude', model: null, effort: null });
  await chat.setMode('auto');
  await chat.configure({ provider: 'antigravity', model: 'gemini-test', effort: 'low' });
  assert.equal(chat.mode, 'default');
  await prompt(chat, 'continue');
  assert.match(saved(chat.parts.at(-1)!.sessionId).sent.text, /Got answer/);
});

test('approval is one-time, outside edits fail closed and cancellation leaves no cards', sandbox, async () => {
  const chat = createSession(cwd, 'antigravity');
  symlinkSync(home, join(cwd, 'link'));
  assert.ok(!safeTarget(cwd, 'link/new'));
  assert.ok(!safeTarget(cwd, '../new'));
  assert.ok(safeTarget(cwd, 'inside/new'));
  await chat.setMode('plan');
  await prompt(chat, 'sandbox');
  assert.ok(chat.items.some(i => i.kind === 'text' && i.text === 'Got false,false,false'));
  await chat.setMode('acceptEdits');
  await prompt(chat, 'sandbox');
  assert.ok(chat.items.some(i => i.kind === 'text' && i.text === 'Got true,false,false'));
  await chat.setMode('default');
  chat.prompt('edit inside/new');
  await until(() => chat.hasPending);
  const msg = chat.snapshot();
  assert.ok(msg.t === 'snapshot');
  assert.equal(msg.pending[0]?.canAlways, false);
  chat.resolvePermission(msg.pending[0]!.id, 'allow');
  await until(() => chat.state === 'idle');
  assert.ok(chat.items.some(i => i.kind === 'text' && i.text === 'Got allow'));
  await prompt(chat, 'edit link/new');
  assert.ok(chat.items.some(i => i.kind === 'text' && i.text === 'Got deny'));
  chat.prompt('question');
  await until(() => chat.hasPending);
  const form = chat.snapshot();
  assert.ok(form.t === 'snapshot');
  assert.deepEqual(form.pending[0]?.form?.fields[0]?.options, ['Markdown']);
  chat.resolvePermission(form.pending[0]!.id, 'allow', { format: 'Markdown' });
  await until(() => chat.state === 'idle');
  assert.ok(chat.items.some(i => i.kind === 'text' && i.text === 'Got md'));
  chat.prompt('edit a');
  await until(() => chat.hasPending);
  await chat.interrupt();
  await until(() => chat.state === 'idle');
  assert.ok(!chat.hasPending);
  chat.prompt('crash');
  await until(() => chat.state === 'idle');
  assert.ok(chat.items.some(i => i.kind === 'notice' && i.level === 'error'));
});

test('the stdio bridge creates an artifact for the issuing chat and the token expires', sandbox, async () => {
  const chat = createSession(cwd, 'antigravity');
  let token: string | undefined;
  const server = createServer(async (req, res) => {
    let json = '';
    for await (const chunk of req) json += chunk;
    const body = JSON.parse(json);
    token = req.headers['x-clack-tool-token'] as string;
    if (chat.chatId !== body.chatId || !validToolToken(token, body.chatId)) {
      res.writeHead(403);
      return res.end();
    }
    const text = await runClackTool(chat.chatId, cwd, body.name, body.arguments);
    res.end(JSON.stringify({ text }));
  });
  const old = { port: config.port, host: config.host };
  try {
    config.host = '127.0.0.1';
    await new Promise<void>(resolve => server.listen(0, config.host, resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    config.port = address.port;
    await prompt(chat, 'artifact');
    assert.ok(chat.items.some(i => i.kind === 'tool' && i.name === 'mcp__clack__create_artifact' && !i.result?.isError));
    assert.equal((await listArtifacts(chat.chatId))[0]?.title, 'Bridge test');
    assert.ok(token && !validToolToken(token, chat.chatId));
  } finally {
    server.close();
    Object.assign(config, old);
  }
});

test('MCP tokens are scoped, revocable and expose the existing tools and bundled skills', async () => {
  const grant = issueToolToken('one');
  assert.ok(validToolToken(grant.token, 'one'));
  assert.ok(!validToolToken(grant.token, 'two'));
  grant.revoke();
  assert.ok(!validToolToken(grant.token, 'one'));
  assert.ok(ANTIGRAVITY_TOOLS.some(t => t.name === 'create_artifact'));
  assert.ok(ANTIGRAVITY_TOOLS.some(t => t.name === 'start_chats'));
  assert.match(await readSkill('mermaid-diagrams'), /Mermaid/);
  assert.throws(() => readSkill('../private'));
});
