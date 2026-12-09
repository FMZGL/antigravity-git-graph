import fs from 'node:fs';
import path from 'node:path';

export interface ActiveWorkspaceRecord {
  conversationId: string | null;
  workspacePaths: string[];
  recentWorkspaces: string[];
  cwd: string | null;
  source: string;
  updatedAt: number;
}

const MAX_RECENT_WORKSPACES = 24;

export function normalizeFsPath(p: string): string {
  const resolved = path.resolve(p);
  if (process.platform === 'win32' && /^[a-z]:/.test(resolved)) {
    return resolved[0].toUpperCase() + resolved.slice(1);
  }
  return resolved;
}

export function sameFsPath(a: string, b: string): boolean {
  const na = normalizeFsPath(a);
  const nb = normalizeFsPath(b);
  return process.platform === 'win32' ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

export function dedupeFsPaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = normalizeFsPath(trimmed);
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

export class WorkspaceContextStore {
  private readonly filePath: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'active-workspace.json');
  }

  readActiveWorkspace(): ActiveWorkspaceRecord | null {
    try {
      if (!fs.existsSync(this.filePath)) return null;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<ActiveWorkspaceRecord>;
      const workspacePaths = Array.isArray(raw.workspacePaths)
        ? dedupeFsPaths(raw.workspacePaths.filter((p): p is string => typeof p === 'string'))
        : [];
      const cwd = typeof raw.cwd === 'string' && raw.cwd.trim() ? normalizeFsPath(raw.cwd.trim()) : null;
      if (workspacePaths.length === 0 && cwd) {
        workspacePaths.push(cwd);
      }
      const rawRecent = Array.isArray(raw.recentWorkspaces)
        ? raw.recentWorkspaces.filter((p): p is string => typeof p === 'string')
        : [];
      const recentWorkspaces = dedupeFsPaths([...workspacePaths, ...rawRecent]).slice(
        0,
        MAX_RECENT_WORKSPACES
      );

      if (workspacePaths.length === 0 && recentWorkspaces.length === 0) return null;
      return {
        conversationId: typeof raw.conversationId === 'string' ? raw.conversationId : null,
        workspacePaths,
        recentWorkspaces,
        cwd,
        source: typeof raw.source === 'string' ? raw.source : 'unknown',
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
      };
    } catch {
      return null;
    }
  }

  recordWorkspace(paths: string[], source: string): void {
    const workspacePaths = dedupeFsPaths(paths);
    if (workspacePaths.length === 0) return;

    const existing = this.readActiveWorkspace();
    const recentWorkspaces = dedupeFsPaths([
      ...workspacePaths,
      ...(existing?.recentWorkspaces ?? []),
    ]).slice(0, MAX_RECENT_WORKSPACES);

    const record: ActiveWorkspaceRecord = {
      conversationId: existing?.conversationId ?? null,
      workspacePaths,
      recentWorkspaces,
      cwd: workspacePaths[0],
      source,
      updatedAt: Date.now(),
    };

    const serialized = JSON.stringify(record, null, 2);
    const tmpFile = `${this.filePath}.tmp.${process.pid}`;
    try {
      fs.writeFileSync(tmpFile, serialized, 'utf-8');
      fs.renameSync(tmpFile, this.filePath);
    } catch {
      try {
        fs.writeFileSync(this.filePath, serialized, 'utf-8');
      } catch {
        // Ignore write failures
      }
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
