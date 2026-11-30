import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const data = realpathSync(mkdtempSync(join(tmpdir(), 'clack-uploads-')));
process.env.CLACK_DATA_DIR = data;
process.env.CLACK_TOKEN ??= 'test-token';
const { isAttachment, saveUpload, uploadsDir } = await import('../src/uploads.ts');
const { attachedPictures } = await import('../src/agents/codex/run.ts');
after(() => rmSync(data, { recursive: true, force: true }));

const chat = '4d5e6f70-8192-4a3b-9c4d-5e6f7a8b9c0d';
const other = '0d9c8b7a-6f5e-4d4c-8b3a-291807f6e5d4';
// A chat working in a folder far from Clack's own.
const cwd = '/Users/someone/code/website';

test("a chat's own attachments count as readable for it, wherever it works; nothing else does", async () => {
  const saved = await saveUpload(chat, 'clipboard image.png', Buffer.from('png'));
  assert.equal(saved.path, join(uploadsDir(chat), 'clipboard image.png'));
  assert.ok(isAttachment(saved.path, cwd, chat));

  assert.ok(!isAttachment(join(uploadsDir(other), 'theirs.png'), cwd, chat), "another chat's attachments");
  assert.ok(!isAttachment(join(uploadsDir(chat), '..', other, 'theirs.png'), cwd, chat), 'stepping out of the folder');
  assert.ok(!isAttachment(uploadsDir(chat), cwd, chat), 'the folder itself');
  assert.ok(!isAttachment('~/Desktop/photo.png', cwd, chat));
  assert.ok(!isAttachment('image.png', cwd, chat), 'a file in the chat folder is not an attachment (and needs no exception)');
  assert.ok(!isAttachment(undefined, cwd, chat));
});

test('Codex gets the pictures attached to a message, from the chat folder or its attachments', () => {
  const text = [
    'What is in these?',
    '',
    'Attached files:',
    `- ${join(uploadsDir(chat), 'clipboard.png')}`,
    '- assets/logo.jpg',
    `- ${join(uploadsDir(other), 'theirs.png')}`,
    '- /etc/elsewhere.png',
    `- ${join(uploadsDir(chat), 'notes.txt')}`,
  ].join('\n');
  assert.deepEqual(attachedPictures(text, cwd, chat), [join(uploadsDir(chat), 'clipboard.png'), join(cwd, 'assets/logo.jpg')]);
  assert.deepEqual(attachedPictures('No attachments here.', cwd, chat), []);
});
