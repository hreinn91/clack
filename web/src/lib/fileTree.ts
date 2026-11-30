// A folder's files as a tree: folders first, then files, each in name order
// (numbers counted as numbers, so file2 comes before file10).

export type FileFolder = {
  /** From the chat's folder; '' for the folder itself. */
  path: string;
  name: string;
  folders: FileFolder[];
  /** Full paths from the chat's folder. */
  files: string[];
};

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function buildFileTree(paths: string[]): FileFolder {
  const root: FileFolder = { path: '', name: '', folders: [], files: [] };
  const folders = new Map([['', root]]);
  for (const path of paths) {
    let parent = root;
    const parts = path.split('/');
    for (const name of parts.slice(0, -1)) {
      const at = parent.path ? `${parent.path}/${name}` : name;
      let folder = folders.get(at);
      if (!folder) {
        folder = { path: at, name, folders: [], files: [] };
        parent.folders.push(folder);
        folders.set(at, folder);
      }
      parent = folder;
    }
    parent.files.push(path);
  }
  const order = (folder: FileFolder) => {
    folder.folders.sort((a, b) => byName(a.name, b.name));
    folder.files.sort((a, b) => byName(baseName(a), baseName(b)));
    folder.folders.forEach(order);
  };
  order(root);
  return root;
}

/** The folders a file is in, from the top down: "a/b/c.ts" → ["a", "a/b"]. */
export function foldersOf(path: string): string[] {
  const out: string[] = [];
  for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) out.push(path.slice(0, at));
  return out;
}
