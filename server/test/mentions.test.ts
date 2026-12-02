import assert from 'node:assert/strict';
import { test } from 'node:test';
import { insertMention, mentionAt, mentionEntries, mentionText, splitMentions, suggest } from '../../web/src/lib/mentions.ts';

// The message box's @-mentions (web/src/lib/mentions.ts): pure, so tested here.

const files = ['README.md', 'package.json', 'src/app.ts', 'src/components/ChangesPane.svelte', 'src/components/Chat.svelte', 'docs/my notes.md'];
const entries = mentionEntries(files);

test('the @ being typed is found; an address or an @ inside a word is not one', () => {
  assert.deepEqual(mentionAt('look at @src/ap', 15), { start: 8, query: 'src/ap' });
  assert.deepEqual(mentionAt('@', 1), { start: 0, query: '' });
  assert.deepEqual(mentionAt('see @"docs/my no', 16), { start: 4, query: 'docs/my no' });
  assert.equal(mentionAt('mail me@example.com', 19), null);
  assert.equal(mentionAt('look at @src/app.ts now', 23), null, 'the cursor is past the mention');
});

test('folders are offered from the files, and nothing typed lists the top of the folder', () => {
  assert.deepEqual(entries.filter((e) => e.folder).map((e) => e.path).sort(), ['docs/', 'src/', 'src/components/']);
  assert.deepEqual(suggest(entries, '').map((e) => e.path), ['docs/', 'src/', 'package.json', 'README.md']);
  assert.deepEqual(suggest(entries, 'src/').map((e) => e.path), ['src/components/', 'src/app.ts'], "a folder and its / list what is in it");
  assert.equal(suggest(entries, 'chpane')[0]?.path, 'src/components/ChangesPane.svelte', 'letters in order, as in the quick switcher');
  assert.equal(suggest(entries, 'sr')[0]?.path, 'src/', "the start of a folder's own name finds the folder first");
  assert.equal(suggest(entries, 'app')[0]?.path, 'src/app.ts', "and the start of a file's name, the file");
  assert.deepEqual(suggest(entries, 'zzz'), []);
});

test('picking writes the mention: a file with a space after it, a folder left open, a path with spaces quoted', () => {
  const file = insertMention('look at @chp please', { start: 8, query: 'chp' }, 12, { path: 'src/components/ChangesPane.svelte', folder: false });
  assert.equal(file.text, 'look at @src/components/ChangesPane.svelte please');
  assert.equal(file.text.slice(0, file.caret), 'look at @src/components/ChangesPane.svelte ');
  const folder = insertMention('@sr', { start: 0, query: 'sr' }, 3, { path: 'src/', folder: true });
  assert.deepEqual(folder, { text: '@src/', caret: 5 });
  assert.equal(mentionText('docs/my notes.md'), '@"docs/my notes.md"');
  assert.equal(insertMention('@my', { start: 0, query: 'my' }, 3, { path: 'docs/my notes.md', folder: false }).text, '@"docs/my notes.md" ');
});

test('a sent message shows its mentions; a name, an address or a full stop after one are not part of a path', () => {
  assert.deepEqual(splitMentions('Compare @src/app.ts and @"docs/my notes.md". Thanks @hreinn, mail a@b.com.'), [
    { text: 'Compare ' },
    { mention: 'src/app.ts' },
    { text: ' and ' },
    { mention: 'docs/my notes.md' },
    { text: '. Thanks @hreinn, mail a@b.com.' },
  ]);
  assert.deepEqual(splitMentions('See @src/.'), [{ text: 'See ' }, { mention: 'src/' }, { text: '.' }]);
  assert.deepEqual(splitMentions('plain text'), [{ text: 'plain text' }]);
});
