import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { PlanItem } from '../../shared/protocol.ts';
import { planText } from '../../web/src/lib/planText.ts';

const data = mkdtempSync(join(tmpdir(), 'clack-plans-'));
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
process.env.CLACK_CODEX = 'on';
process.env.CLAUDE_CONFIG_DIR = join(data, 'claude');
after(() => rmSync(data, { force: true, recursive: true }));

const { importSnapshot, listPlans, plansBus, removePlan, renamePlan, savedPlan, snapshotName } = await import('../src/planLibrary.ts');
const { savePlan, forgetPlans, readPlans } = await import('../src/plans.ts');
const { saveSegments } = await import('../src/chats.ts');
const source = { chatId: 'original', chatTitle: 'Release notes', folder: 'work' };
const summaries = async () => [{ sessionId: source.chatId, title: source.chatTitle, folder: source.folder }];
const item: PlanItem = { kind: 'plan', id: 'codex:one:plan', markdown: '# Ship **Clack**\n\nRun tests.', steps: [], ts: 1 };

test('existing snapshots import once, including earlier chat segments and chats deleted before first use', async () => {
  saveSegments(source.chatId, [
    { provider: 'codex', sessionId: 'thread', startedAt: 0 },
    { provider: 'claude', sessionId: 'latest', startedAt: 2 },
  ], { cwd: 'work' });
  mkdirSync(join(data, 'plans'), { recursive: true });
  const first = snapshotName('codex', 'thread');
  const removed = snapshotName('claude', 'old');
  for (const name of [first, removed]) {
    writeFileSync(join(data, 'plans', name), JSON.stringify({ [item.id]: item }));
  }
  await importSnapshot(removed, { chatId: 'old' });
  forgetPlans('claude', 'old');
  const [a, b] = await Promise.all([listPlans(summaries), listPlans(summaries)]);
  assert.deepEqual(a, b);
  assert.equal(a.length, 2);
  const card = a.find(card => card.chatId === source.chatId)!;
  assert.equal(card.title, 'Ship Clack');
  assert.equal(card.excerpt, 'Run tests.');
  assert.equal(card.chatTitle, source.chatTitle);
  assert.equal(card.updated, 1);
  assert.equal('markdown' in card, false);
  assert.deepEqual(await savedPlan(card.id), item);
  forgetPlans('codex', 'thread');
  assert.deepEqual(await savedPlan(card.id), item);
});

test('one card per turn across revisions, separate from other chats and replay snapshots', async () => {
  const initial = await listPlans(summaries);
  const events: string[] = [];
  const changed = (id: string) => events.push(id);
  plansBus.on('changed', changed);
  const update = (plan: PlanItem) => savePlan('codex', 'current', plan, source);
  update({ ...item, markdown: '' });
  assert.equal(events.length, 0, 'a streaming placeholder is not a plan');
  update(item);
  const revised: PlanItem = { ...item, markdown: '## Revised', steps: [{ label: 'Build', status: 'completed' }] };
  update(revised);
  const id = events[0]!;
  assert.deepEqual(events, [id, id]);
  const cards = await listPlans(summaries);
  assert.equal(cards.length, initial.length + 1);
  assert.equal(cards[0]!.id, id);
  assert.equal(cards[0]!.completed, 1);
  assert.equal(cards[0]!.written, true);
  assert.deepEqual(await savedPlan(id), revised);

  assert.equal(await removePlan(id), true);
  assert.equal(await removePlan(id), false);
  assert.deepEqual(readPlans('codex', 'current')[item.id], revised);
  update(item);
  assert.equal(await savedPlan(id), undefined, 'late updates do not undo a deletion');
  assert.deepEqual(events, [id, id, id]);
  plansBus.off('changed', changed);
  assert.deepEqual(await listPlans(summaries), initial);
  assert.equal(await savedPlan('../' + snapshotName('codex', 'current')), undefined);
  assert.equal(await removePlan('../chats'), false);
});

test('a library name survives updates and restart without rewriting the proposal or transcript', async () => {
  const session = 'rename-test';
  const proposal = { ...item, model: 'gpt-5' };
  savePlan('codex', session, proposal, source);
  const [card] = await listPlans(summaries);
  const id = card!.id;
  for (const invalid of ['', '   ', null, 123, 'two\nlines', 'x'.repeat(121)]) {
    assert.throws(() => renamePlan(id, invalid), RangeError);
  }
  assert.equal(renamePlan('../invalid', 'Test'), undefined);
  const changes: string[] = [];
  plansBus.once('changed', id => changes.push(id));
  const renamed = renamePlan(id, '  Better title  ');
  assert.deepEqual(changes, [id]);
  assert.deepEqual(renamed, { ...card, title: 'Better title', renamed: true });
  assert.deepEqual(await savedPlan(id), proposal);
  assert.deepEqual(readPlans('codex', session)[item.id], proposal);

  const fresh = await import('../src/planLibrary.ts?restart');
  const revised = { ...proposal, markdown: '# New proposal\n\nReady to review.' };
  fresh.keepPlan(snapshotName('codex', session), 'codex', revised, source);
  const saved = (await fresh.listPlans(summaries)).find((p: { id: string }) => p.id === id);
  assert.equal(saved.title, 'Better title');
  assert.equal(saved.excerpt, 'Ready to review.');
  assert.deepEqual(await fresh.savedPlan(id), revised);
  await removePlan(id);
  assert.equal(renamePlan(id, 'Deleted'), undefined);
  assert.equal(await savedPlan(id), undefined);
});

test('a checklist can be continued in a draft without carrying tool identifiers or changing the saved plan', async () => {
  const steps: PlanItem = {
    kind: 'plan', id: 'claude:second:plan',
    steps: [
      { label: 'Build', status: 'completed', since: 'tool' },
      { label: 'Review', status: 'in_progress', taskId: 'private' },
      { label: 'Release', status: 'pending' },
    ],
  };
  savePlan('claude', 'second', steps, source);
  const [card] = await listPlans(summaries);
  assert.equal(card!.written, false);
  assert.equal(card!.total, 3);
  const copy = '## Checklist\n\n- [x] Build\n- [ ] Review (in progress)\n- [ ] Release';
  assert.equal(planText(steps), copy);
  assert.equal(planText(item), item.markdown);
  assert.equal(planText({ ...steps, markdown: item.markdown }), item.markdown + '\n\n' + copy);
  assert.deepEqual(await savedPlan(card!.id), steps);
});

test('live turns publish the final Markdown and progress with their Clack chat and model', async () => {
  const { LiveSession } = await import('../src/sessions.ts');
  for (const provider of ['claude', 'codex'] as const) {
    const chatId = randomUUID();
    const chat = new LiveSession({
      chatId, title: 'Review', cwd: join(data, 'sessions'),
      prefs: { provider, model: 'reviewer', effort: null },
      segments: [{ provider, sessionId: randomUUID(), startedAt: Date.now() }],
    });
    chat.appendPlan('turn', '# First');
    chat.appendPlan('turn', ' draft');
    chat.updatePlan('turn', { markdown: '# Final draft' });
    chat.updatePlan('turn', { steps: [{ label: 'Test', status: 'pending' }] });
    const matches = (await listPlans(summaries)).filter(card => card.chatId === chatId);
    assert.equal(matches.length, 1);
    const card = matches[0]!;
    assert.equal(card.title, 'Final draft');
    assert.equal(card.model, 'reviewer');
    assert.equal(card.provider, provider);
    assert.equal(card.total, 1);
    assert.equal((await savedPlan(card.id))?.markdown, '# Final draft');
    assert.equal(chat.hasProcess, false);
  }
});
