export type RefType = 'head' | 'local' | 'remote' | 'tag' | 'stash';

export interface GitRef {
  name: string;
  type: RefType;
}

export interface CommitSummary {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  timestamp: number; // unix seconds
  subject: string;
  refs: GitRef[];
  isHead: boolean;
}

export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
}

export interface RepoEntry {
  name: string;
  path: string;
  isWorkspace?: boolean;
}

export type FileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | '?';

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: FileStatus;
  additions: number | null;
  deletions: number | null;
  isBinary?: boolean;
  section?: 'staged' | 'unstaged' | 'untracked';
}

export interface UncommittedSummary {
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  totalCount: number;
}

export interface UncommittedDetail {
  staged: ChangedFile[];
  unstaged: ChangedFile[];
  untracked: ChangedFile[];
}

export interface CommitDetail {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  timestamp: number;
  subject: string;
  body: string;
  refs: GitRef[];
  files: ChangedFile[];
}

export interface DiffLine {
  type: 'context' | 'add' | 'delete' | 'hunk' | 'meta';
  content: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface FileDiffResult {
  filePath: string;
  oldPath?: string;
  mode: 'commit' | 'staged' | 'unstaged' | 'untracked';
  hash?: string;
  isBinary: boolean;
  isTruncated: boolean;
  additions: number;
  deletions: number;
  lines: DiffLine[];
  rawDiff: string;
}

export interface GraphPayload {
  workspacePath: string | null;
  workspaceIsGit: boolean;
  activeRepo: RepoEntry | null;
  currentBranch: string | null;
  isDetachedHead: boolean;
  headHash: string | null;
  repos: RepoEntry[]; // Git repos in the active Antigravity conversation workspace(s)
  branches: BranchInfo[];
  uncommitted: UncommittedSummary;
  commits: CommitSummary[];
  hasMore: boolean;
  selectedBranch: string; // '' means all branches, 'HEAD' means detached HEAD, otherwise branch name
  followCurrentBranch: boolean;
  search: string;
  fingerprint: string;
  error?: string;
}

export interface StatusFingerprintResult {
  workspacePath: string | null;
  workspaceIsGit: boolean;
  activeRepoPath: string | null;
  currentBranch: string | null;
  isDetachedHead: boolean;
  headHash: string | null;
  uncommittedCount: number;
  fingerprint: string;
  workspaceRepos: RepoEntry[];
}
