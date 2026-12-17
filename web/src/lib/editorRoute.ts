import type { ChangesLocation } from './gitChanges';

export type GitLocation = { view: 'history' | 'pulls'; repo?: string; file?: string };
export type EditorLocation = {
  /** Same target for the full and split layouts, independently of the visible chat. */
  target: string;
  path?: string;
  line?: number;
  changes?: ChangesLocation;
  git?: GitLocation;
  restore?: string;
  expanded?: boolean;
};

const chatId = /^[0-9a-f-]{36}$/i;

export function editorAddress(target: string, chat?: string, expanded = false): string {
  if (!chat) return target;
  const params = new URLSearchParams(target.split('?')[1]);
  if (expanded) {
    params.set('chat', chat);
    return '#/edit?' + params;
  }
  return `#/s/${chat}?beside=editor${params.size ? '&' + params : ''}`;
}

export function parseEditorAddress(hash: string): EditorLocation | undefined {
  const [base, query] = hash.split('?');
  const params = new URLSearchParams(query);
  const beside = base?.match(/^#\/s\/([0-9a-f-]{36})$/i);
  if (base !== '#/edit' && !(beside && params.get('beside') === 'editor')) return;
  const chat = beside?.[1] ?? params.get('chat');
  const restore = chat && chatId.test(chat) ? chat : undefined;
  params.delete('beside');
  params.delete('chat');
  const target = '#/edit' + (params.size ? '?' + params : '');
  const expanded = !!restore && !beside;
  const view = params.get('view');
  const file = params.get('file') || undefined;
  if (view === 'changes') return { target, restore, expanded, changes: {
    folder: params.get('folder') || undefined, file, area: params.get('area') || undefined,
  } };
  if (view === 'history' || view === 'pulls') return { target, restore, expanded, git: { view, repo: params.get('repo') || undefined, file } };
  const path = params.get('path') ?? '';
  const line = Number(params.get('line'));
  const plain = path.startsWith('/') && !path.split('/').some(part => part === '..' || part === '.');
  return plain ? { target, restore, expanded, path, ...(Number.isSafeInteger(line) && line > 0 ? { line } : {}) } : { target, restore, expanded };
}
