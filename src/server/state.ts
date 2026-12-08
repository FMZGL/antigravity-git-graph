import fs from 'node:fs';
import path from 'node:path';
import type { RepoEntry } from '../shared/types.js';

export interface PersistedState {
  scanRoots: string[];
  customRepos: string[];
  lastRepo: string | null;
}

const DEFAULT_SCAN_ROOTS: string[] = [];
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  'dist',
  'build',
  'target',
  '.next',
  '.cache',
  '__pycache__',
]);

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

export class StateStore {
  private filePath: string;
  private state: PersistedState;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'state.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<PersistedState>;
        return {
          scanRoots: Array.isArray(raw.scanRoots) ? raw.scanRoots : [...DEFAULT_SCAN_ROOTS],
          customRepos: Array.isArray(raw.customRepos) ? raw.customRepos : [],
          lastRepo: typeof raw.lastRepo === 'string' ? raw.lastRepo : null,
        };
      }
    } catch {
      // Fallback to defaults if corrupted
    }
    return {
      scanRoots: [...DEFAULT_SCAN_ROOTS],
      customRepos: [],
      lastRepo: null,
    };
  }

  private save(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch {
      // Ignore write failures
    }
  }

  getScanRoots(): string[] {
    return [...this.state.scanRoots];
  }

  getLastRepo(): string | null {
    return this.state.lastRepo;
  }

  setLastRepo(repoPath: string): void {
    const normalized = normalizeFsPath(repoPath);
    if (this.state.lastRepo && sameFsPath(this.state.lastRepo, normalized)) return;
    this.state.lastRepo = normalized;
    this.save();
  }

  addScanRoot(dirPath: string): string[] {
    const normalized = normalizeFsPath(dirPath);
    if (!this.state.scanRoots.some((r) => sameFsPath(r, normalized))) {
      this.state.scanRoots.push(normalized);
      this.save();
    }
    return this.getScanRoots();
  }

  removeScanRoot(dirPath: string): string[] {
    this.state.scanRoots = this.state.scanRoots.filter((r) => !sameFsPath(r, dirPath));
    this.save();
    return this.getScanRoots();
  }

  addCustomRepo(repoPath: string): void {
    const normalized = normalizeFsPath(repoPath);
    if (!this.state.customRepos.some((r) => sameFsPath(r, normalized))) {
      this.state.customRepos.push(normalized);
      this.save();
    }
  }

  discoverRepos(workspaceRepoPath: string | null): RepoEntry[] {
    const found: RepoEntry[] = [];
    const seen = new Set<string>();

    const pushRepo = (dirPath: string, isWorkspace = false) => {
      const normalized = normalizeFsPath(dirPath);
      const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
      if (seen.has(key)) {
        if (isWorkspace) {
          const existing = found.find((r) => sameFsPath(r.path, normalized));
          if (existing) existing.isWorkspace = true;
        }
        return;
      }
      if (!hasGitDir(normalized)) return;
      seen.add(key);
      found.push({
        name: path.basename(normalized) || normalized,
        path: normalized,
        isWorkspace,
      });
    };

    if (workspaceRepoPath) {
      pushRepo(workspaceRepoPath, true);
    }

    for (const custom of this.state.customRepos) {
      pushRepo(custom, false);
    }

    for (const root of this.state.scanRoots) {
      if (!fs.existsSync(root)) continue;
      if (hasGitDir(root)) {
        pushRepo(root, false);
        continue;
      }
      scanDirectoryForGitRepos(root, 2, (repoDir) => pushRepo(repoDir, false));
    }

    // Keep workspace repo first, then sort alphabetically
    found.sort((a, b) => {
      if (a.isWorkspace && !b.isWorkspace) return -1;
      if (!a.isWorkspace && b.isWorkspace) return 1;
      return a.name.localeCompare(b.name);
    });

    return found;
  }
}

function hasGitDir(dirPath: string): boolean {
  try {
    return fs.existsSync(path.join(dirPath, '.git'));
  } catch {
    return false;
  }
}

function scanDirectoryForGitRepos(
  dir: string,
  maxDepth: number,
  onRepo: (repoDir: string) => void
): void {
  if (maxDepth <= 0) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
    const childPath = path.join(dir, entry.name);
    if (hasGitDir(childPath)) {
      onRepo(childPath);
    } else if (maxDepth > 1) {
      scanDirectoryForGitRepos(childPath, maxDepth - 1, onRepo);
    }
  }
}
