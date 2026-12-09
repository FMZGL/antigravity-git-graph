import type { ChangedFile } from '../../shared/types';

export interface FileTreeFolderNode {
  kind: 'folder';
  id: string;
  name: string;
  children: FileTreeNode[];
  fileCount: number;
  additions: number;
  deletions: number;
  hasLineStats: boolean;
}

export interface FileTreeFileNode {
  kind: 'file';
  id: string;
  name: string;
  file: ChangedFile;
}

export type FileTreeNode = FileTreeFolderNode | FileTreeFileNode;

interface RawFolder {
  name: string;
  fullPath: string;
  folders: Map<string, RawFolder>;
  files: FileTreeFileNode[];
}

function normalizeGitPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function finalizeFolder(raw: RawFolder): FileTreeFolderNode {
  // Compact single-child folder chains (VS Code / Git Graph style):
  // Only compact when this folder has zero direct files and exactly one subfolder.
  let current = raw;
  const compactedNames = [raw.name];
  while (current.files.length === 0 && current.folders.size === 1) {
    const onlyChild = current.folders.values().next().value as RawFolder;
    compactedNames.push(onlyChild.name);
    current = onlyChild;
  }

  const folderChildren = Array.from(current.folders.values())
    .map(finalizeFolder)
    .sort((a, b) => compareNames(a.name, b.name));

  const fileChildren = [...current.files].sort((a, b) => compareNames(a.name, b.name));

  let fileCount = fileChildren.length;
  let additions = 0;
  let deletions = 0;
  let hasLineStats = false;

  for (const fileNode of fileChildren) {
    const { file } = fileNode;
    if (!file.isBinary && (file.additions !== null || file.deletions !== null)) {
      hasLineStats = true;
      additions += file.additions ?? 0;
      deletions += file.deletions ?? 0;
    }
  }

  for (const sub of folderChildren) {
    fileCount += sub.fileCount;
    additions += sub.additions;
    deletions += sub.deletions;
    if (sub.hasLineStats) hasLineStats = true;
  }

  return {
    kind: 'folder',
    id: current.fullPath,
    name: compactedNames.join('/'),
    children: [...folderChildren, ...fileChildren],
    fileCount,
    additions,
    deletions,
    hasLineStats,
  };
}

export function buildFileTree(files: ChangedFile[]): FileTreeNode[] {
  const root: RawFolder = {
    name: '',
    fullPath: '',
    folders: new Map(),
    files: [],
  };

  for (const file of files) {
    const normalized = normalizeGitPath(file.path);
    const parts = normalized.split('/').filter(Boolean);
    const baseName = parts.length > 0 ? parts[parts.length - 1] : normalized;
    const dirParts = parts.slice(0, -1);

    let cursor = root;
    let accPath = '';
    for (const seg of dirParts) {
      accPath = accPath ? `${accPath}/${seg}` : seg;
      let next = cursor.folders.get(seg);
      if (!next) {
        next = {
          name: seg,
          fullPath: accPath,
          folders: new Map(),
          files: [],
        };
        cursor.folders.set(seg, next);
      }
      cursor = next;
    }

    cursor.files.push({
      kind: 'file',
      id: `${file.section ?? 'commit'}:${file.status}:${file.path}:${file.oldPath ?? ''}`,
      name: baseName,
      file,
    });
  }

  const topFolders = Array.from(root.folders.values())
    .map(finalizeFolder)
    .sort((a, b) => compareNames(a.name, b.name));

  const topFiles = [...root.files].sort((a, b) => compareNames(a.name, b.name));

  return [...topFolders, ...topFiles];
}

export function collectFolderIds(nodes: FileTreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: FileTreeNode[]) => {
    for (const node of list) {
      if (node.kind === 'folder') {
        ids.push(node.id);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return ids;
}
