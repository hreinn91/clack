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
