import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionSummary } from '../../shared/protocol.ts';
import { chatsForFile, relativeChatFile } from '../../web/src/lib/editorChats.ts';

const chat = (sessionId: string, folder: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId, folder, title: sessionId, provider: 'codex', running: false, lastModified: 1,
  archived: false, missing: false, ...overrides,
});

test('editor chat selection uses the closest containing folder, then visit order and activity', () => {
  for (const root of ['/home/projects/repo', '/data/sessions']) {
    const folderPath = (name: string) => name.startsWith('/') ? name : root + '/' + name;
    const project = root === '/data/sessions' ? 'project' : root;
    const nested = project + '/src';
    const list = [chat('root', project), chat('older', nested), chat('newer', nested, { lastModified: 2 }),
      chat('visited', nested), chat('archived', nested, { archived: true }), chat('child', nested, { parent: 'root' }),
      chat('missing', nested, { missing: true }), chat('sibling', project + '/sr'), chat('above', '/home')];
    const file = folderPath(nested) + '/ui/button.ts';
    assert.deepEqual(chatsForFile(file, root, list, folderPath, ['root', 'visited']).map(c => c.sessionId),
      ['visited', 'newer', 'older', 'root']);
  }
});

test('a chat only receives relative references inside its own folder', () => {
  assert.equal(relativeChatFile('/repo/src/a.ts', '/repo'), 'src/a.ts');
  for (const path of ['/repo2/a.ts', '/repo', '/repo/../secret', '/repo/./a', '/repo//a']) {
    assert.equal(relativeChatFile(path, '/repo'), undefined);
  }
});
