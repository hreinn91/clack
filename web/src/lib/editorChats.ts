import type { SessionSummary } from '../../../shared/protocol';

/** A file reference is always relative to the conversation's working directory. */
export function relativeChatFile(path: string | undefined, cwd: string | undefined): string | undefined {
  if (!path || !cwd || !path.startsWith(cwd + '/')) return;
  const relative = path.slice(cwd.length + 1);
  if (relative.split('/').some(part => !part || part === '.' || part === '..')) return;
  return relative;
}

export function chatsForFile(path: string, root: string, sessions: SessionSummary[],
  folderPath: (folder: string) => string | null, visits: readonly string[]): SessionSummary[] {
  const ranks = new Map(visits.map((id, index) => [id, index]));
  return sessions.flatMap(chat => {
    if (chat.archived || chat.missing || chat.parent) return [];
    const cwd = folderPath(chat.folder);
    if (!cwd || (cwd !== root && !cwd.startsWith(root + '/')) || !relativeChatFile(path, cwd)) return [];
    return [{ chat, cwd }];
  }).sort((a, b) => b.cwd.length - a.cwd.length ||
    (ranks.get(a.chat.sessionId) ?? ranks.size) - (ranks.get(b.chat.sessionId) ?? ranks.size) ||
    b.chat.lastModified - a.chat.lastModified).map(entry => entry.chat);
}

/** Markdown file links in a reply. Only intercept paths inside this chat's folder. */
export function chatFileLink(href: string, cwd: string) {
  if (!href || href.startsWith('#') || href.startsWith('//') || href.includes('?')) return;
  let path: string;
  try { path = decodeURIComponent(href); } catch { return; }
  const lines = /(?:#L|:)([1-9]\d*)(?:-L?([1-9]\d*)|:\d+)?$/i.exec(path);
  if (lines) path = path.slice(0, lines.index);
  if (path.includes('#') || /[\0\\]/.test(path) || /^[a-z][a-z\d+.-]*:/i.test(path)) return;
  if (!path.startsWith('/')) path = cwd + '/' + path.replace(/^\.\//, '');
  const file = relativeChatFile(path, cwd);
  if (!file) return;
  return { path: file, lines: lines ? { from: Number(lines[1]), to: Number(lines[2] ?? lines[1]) } : undefined };
}
