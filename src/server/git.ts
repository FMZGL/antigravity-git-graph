import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  BranchInfo,
  ChangedFile,
  CommitDetail,
  CommitSummary,
  DiffLine,
  FileDiffResult,
  FileStatus,
  GitRef,
  UncommittedDetail,
  UncommittedSummary,
} from '../shared/types.js';
import { normalizeFsPath } from './state.js';

const execFileAsync = promisify(execFile);
const MAX_DIFF_BYTES = 200 * 1024;
const MAX_UNTRACKED_BYTES = 200 * 1024;

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'core.quotepath=false', ...args],
    {
      cwd,
      maxBuffer: 12 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    }
  );
  return stdout;
}

export async function resolveGitTopLevel(dirPath: string): Promise<string | null> {
  try {
    if (!fs.existsSync(dirPath)) return null;
    const stat = fs.statSync(dirPath);
    const cwd = stat.isDirectory() ? dirPath : path.dirname(dirPath);
    const out = await runGit(cwd, ['rev-parse', '--show-toplevel']);
    const top = out.trim();
    return top ? normalizeFsPath(top) : null;
  } catch {
    return null;
  }
}

export async function getCurrentBranchAndHead(
  repoPath: string
): Promise<{ currentBranch: string | null; headHash: string | null; isDetachedHead: boolean }> {
  let headHash: string | null = null;
  let currentBranch: string | null = null;
  let isDetachedHead = false;
  try {
    headHash = (await runGit(repoPath, ['rev-parse', 'HEAD'])).trim() || null;
  } catch {
    // Empty repository with no commits yet
  }
  try {
    currentBranch = (await runGit(repoPath, ['symbolic-ref', '--short', 'HEAD'])).trim() || null;
  } catch {
    if (headHash) {
      isDetachedHead = true;
    }
  }
  return { currentBranch, headHash, isDetachedHead };
}

export async function getRepoFingerprint(repoPath: string): Promise<{
  currentBranch: string | null;
  headHash: string | null;
  isDetachedHead: boolean;
  uncommittedCount: number;
  fingerprint: string;
}> {
  const [headInfo, refsOut, statusOut] = await Promise.all([
    getCurrentBranchAndHead(repoPath),
    runGit(repoPath, ['show-ref', '--heads', '--tags']).catch(() => ''),
    runGit(repoPath, ['status', '--porcelain=v1', '-uall']).catch(() => ''),
  ]);

  let uncommittedCount = 0;
  const dirtyStats: string[] = [];
  const statusLines = statusOut.split(/\r?\n/);

  for (const line of statusLines) {
    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    if (x === '?' && y === '?') {
      uncommittedCount++;
    } else {
      if (x !== ' ' && x !== '?') uncommittedCount++;
      if (y !== ' ' && y !== '?') uncommittedCount++;
    }

    if (dirtyStats.length < 50) {
      let relPath = line.slice(3);
      if (relPath.includes(' -> ')) {
        relPath = relPath.split(' -> ').pop() ?? relPath;
      }
      try {
        const fullPath = path.join(repoPath, relPath);
        const st = fs.statSync(fullPath);
        dirtyStats.push(`${relPath}:${st.size}:${Math.trunc(st.mtimeMs)}`);
      } catch {
        dirtyStats.push(`${relPath}:missing`);
      }
    }
  }

  const hash = crypto.createHash('sha1');
  hash.update(repoPath);
  hash.update('\0');
  hash.update(headInfo.currentBranch ?? '');
  hash.update('\0');
  hash.update(headInfo.headHash ?? '');
  hash.update('\0');
  hash.update(headInfo.isDetachedHead ? 'detached' : 'branch');
  hash.update('\0');
  hash.update(refsOut);
  hash.update('\0');
  hash.update(statusOut);
  hash.update('\0');
  hash.update(dirtyStats.join('|'));

  return {
    currentBranch: headInfo.currentBranch,
    headHash: headInfo.headHash,
    isDetachedHead: headInfo.isDetachedHead,
    uncommittedCount,
    fingerprint: hash.digest('hex'),
  };
}

export async function getBranches(repoPath: string): Promise<BranchInfo[]> {
  try {
    const out = await runGit(repoPath, [
      'branch',
      '-a',
      '--format=%(HEAD)\t%(refname:short)\t%(refname)',
    ]);
    const branches: BranchInfo[] = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [headMarker, shortName, fullRef] = line.split('\t');
      if (!shortName || shortName.endsWith('/HEAD')) continue;
      branches.push({
        name: shortName,
        isCurrent: headMarker === '*',
        isRemote: fullRef.startsWith('refs/remotes/'),
      });
    }
    return branches;
  } catch {
    return [];
  }
}

export async function getUncommittedSummary(repoPath: string): Promise<UncommittedSummary> {
  try {
    const out = await runGit(repoPath, ['status', '--porcelain=v1', '-uall']);
    let stagedCount = 0;
    let unstagedCount = 0;
    let untrackedCount = 0;
    for (const line of out.split(/\r?\n/)) {
      if (line.length < 3) continue;
      const x = line[0];
      const y = line[1];
      if (x === '?' && y === '?') {
        untrackedCount++;
      } else {
        if (x !== ' ' && x !== '?') stagedCount++;
        if (y !== ' ' && y !== '?') unstagedCount++;
      }
    }
    return {
      stagedCount,
      unstagedCount,
      untrackedCount,
      totalCount: stagedCount + unstagedCount + untrackedCount,
    };
  } catch {
    return { stagedCount: 0, unstagedCount: 0, untrackedCount: 0, totalCount: 0 };
  }
}

function parseDecorations(raw: string): { refs: GitRef[]; isHead: boolean } {
  const refs: GitRef[] = [];
  let isHead = false;
  const trimmed = raw.trim();
  if (!trimmed) return { refs, isHead };

  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === 'HEAD') {
      isHead = true;
      refs.push({ name: 'HEAD', type: 'head' });
    } else if (token.startsWith('HEAD -> ')) {
      isHead = true;
      refs.push({ name: token.slice('HEAD -> '.length).trim(), type: 'head' });
    } else if (token.startsWith('tag: ')) {
      refs.push({ name: token.slice('tag: '.length).trim(), type: 'tag' });
    } else if (token === 'refs/stash') {
      refs.push({ name: 'stash', type: 'stash' });
    } else if (token.includes('/')) {
      if (token.endsWith('/HEAD')) continue;
      refs.push({ name: token, type: 'remote' });
    } else {
      refs.push({ name: token, type: 'local' });
    }
  }
  return { refs, isHead };
}

export async function getCommits(
  repoPath: string,
  options: { branch?: string; search?: string; skip?: number; limit?: number }
): Promise<{ commits: CommitSummary[]; hasMore: boolean }> {
  const limit = Math.min(Math.max(options.limit ?? 80, 10), 250);
  const skip = Math.max(options.skip ?? 0, 0);
  const search = (options.search ?? '').trim();
  const branch = (options.branch ?? '').trim();

  const RECORD_SEP = '\x1e';
  const FIELD_SEP = '\x1f';
  const format = `%H${FIELD_SEP}%h${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%at${FIELD_SEP}%D${FIELD_SEP}%s${RECORD_SEP}`;

  const args = ['log', '--topo-order', `--format=${format}`];

  if (branch) {
    args.push(branch);
  } else {
    args.push('--all');
  }

  // If searching, fetch a larger slice and filter in Node so users can search by hash, subject, author, or ref seamlessly
  if (search) {
    args.push('-n', '1000');
  } else {
    args.push(`--skip=${skip}`, `-n`, String(limit + 1));
  }

  let out = '';
  try {
    out = await runGit(repoPath, args);
  } catch {
    return { commits: [], hasMore: false };
  }

  const parsed: CommitSummary[] = [];
  for (const record of out.split(RECORD_SEP)) {
    const clean = record.replace(/^\r?\n/, '');
    if (!clean) continue;
    const fields = clean.split(FIELD_SEP);
    if (fields.length < 8) continue;
    const [hash, shortHash, parentsRaw, authorName, authorEmail, tsRaw, decoRaw, subject] = fields;
    const { refs, isHead } = parseDecorations(decoRaw);
    parsed.push({
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      parents: parentsRaw.trim() ? parentsRaw.trim().split(' ') : [],
      authorName,
      authorEmail,
      timestamp: Number.parseInt(tsRaw, 10) || 0,
      subject,
      refs,
      isHead,
    });
  }

  if (search) {
    const needle = search.toLowerCase();
    const filtered = parsed.filter(
      (c) =>
        c.subject.toLowerCase().includes(needle) ||
        c.hash.toLowerCase().startsWith(needle) ||
        c.authorName.toLowerCase().includes(needle) ||
        c.refs.some((r) => r.name.toLowerCase().includes(needle))
    );
    const slice = filtered.slice(skip, skip + limit);
    return { commits: slice, hasMore: filtered.length > skip + limit };
  }

  const hasMore = parsed.length > limit;
  return { commits: hasMore ? parsed.slice(0, limit) : parsed, hasMore };
}

function parseNumstatMap(out: string): Map<string, { additions: number | null; deletions: number | null; isBinary: boolean }> {
  const map = new Map<string, { additions: number | null; deletions: number | null; isBinary: boolean }>();
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [addRaw, delRaw, ...pathParts] = parts;
    const filePath = pathParts[pathParts.length - 1];
    const isBinary = addRaw === '-' || delRaw === '-';
    map.set(filePath, {
      additions: isBinary ? null : Number.parseInt(addRaw, 10) || 0,
      deletions: isBinary ? null : Number.parseInt(delRaw, 10) || 0,
      isBinary,
    });
  }
  return map;
}

function normalizeStatus(code: string): FileStatus {
  const ch = code.trim()[0]?.toUpperCase();
  if (ch === 'A' || ch === 'M' || ch === 'D' || ch === 'R' || ch === 'C' || ch === 'T' || ch === 'U') {
    return ch;
  }
  return 'M';
}

export async function getCommitDetail(repoPath: string, hash: string): Promise<CommitDetail> {
  const FIELD_SEP = '\x1f';
  const metaFormat = `%H${FIELD_SEP}%h${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%aI${FIELD_SEP}%at${FIELD_SEP}%D${FIELD_SEP}%s${FIELD_SEP}%b`;
  const [metaOut, nameStatusOut, numstatOut] = await Promise.all([
    runGit(repoPath, ['show', '-s', `--format=${metaFormat}`, hash]),
    runGit(repoPath, ['show', '--format=', '--name-status', '--find-renames', '--root', '-m', '--first-parent', hash]),
    runGit(repoPath, ['show', '--format=', '--numstat', '--find-renames', '--root', '-m', '--first-parent', hash]),
  ]);

  const fields = metaOut.split(FIELD_SEP);
  const [fullHash, shortHash, parentsRaw, authorName, authorEmail, authorDate, tsRaw, decoRaw, subject, ...bodyParts] =
    fields;
  const { refs } = parseDecorations(decoRaw ?? '');

  const statsMap = parseNumstatMap(numstatOut);
  const files: ChangedFile[] = [];

  for (const line of nameStatusOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const statusCode = parts[0];
    const status = normalizeStatus(statusCode);
    let filePath = parts[1];
    let oldPath: string | undefined;
    if ((status === 'R' || status === 'C') && parts.length >= 3) {
      oldPath = parts[1];
      filePath = parts[2];
    }
    const stat = statsMap.get(filePath) ?? statsMap.get(oldPath ? `{${oldPath} => ${filePath}}` : filePath);
    files.push({
      path: filePath,
      oldPath,
      status,
      additions: stat ? stat.additions : null,
      deletions: stat ? stat.deletions : null,
      isBinary: stat?.isBinary,
    });
  }

  return {
    hash: (fullHash ?? hash).trim(),
    shortHash: (shortHash ?? hash.slice(0, 7)).trim(),
    parents: parentsRaw?.trim() ? parentsRaw.trim().split(' ') : [],
    authorName: authorName ?? '',
    authorEmail: authorEmail ?? '',
    authorDate: authorDate ?? '',
    timestamp: Number.parseInt(tsRaw ?? '0', 10) || 0,
    subject: subject ?? '',
    body: bodyParts.join(FIELD_SEP).trim(),
    refs,
    files,
  };
}

export async function getUncommittedDetail(repoPath: string): Promise<UncommittedDetail> {
  const [statusOut, stagedNumOut, unstagedNumOut] = await Promise.all([
    runGit(repoPath, ['status', '--porcelain=v1', '-uall']),
    runGit(repoPath, ['diff', '--cached', '--numstat']).catch(() => ''),
    runGit(repoPath, ['diff', '--numstat']).catch(() => ''),
  ]);

  const stagedStats = parseNumstatMap(stagedNumOut);
  const unstagedStats = parseNumstatMap(unstagedNumOut);

  const staged: ChangedFile[] = [];
  const unstaged: ChangedFile[] = [];
  const untracked: ChangedFile[] = [];

  for (const line of statusOut.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    const rawPath = line.slice(3);
    let filePath = rawPath;
    let oldPath: string | undefined;
    if (rawPath.includes(' -> ')) {
      const [from, to] = rawPath.split(' -> ');
      oldPath = from;
      filePath = to;
    }

    if (x === '?' && y === '?') {
      untracked.push({
        path: filePath,
        status: '?',
        additions: null,
        deletions: null,
        section: 'untracked',
      });
      continue;
    }

    if (x !== ' ' && x !== '?') {
      const stat = stagedStats.get(filePath);
      staged.push({
        path: filePath,
        oldPath,
        status: normalizeStatus(x),
        additions: stat ? stat.additions : null,
        deletions: stat ? stat.deletions : null,
        isBinary: stat?.isBinary,
        section: 'staged',
      });
    }

    if (y !== ' ' && y !== '?') {
      const stat = unstagedStats.get(filePath);
      unstaged.push({
        path: filePath,
        status: normalizeStatus(y),
        additions: stat ? stat.additions : null,
        deletions: stat ? stat.deletions : null,
        isBinary: stat?.isBinary,
        section: 'unstaged',
      });
    }
  }

  return { staged, unstaged, untracked };
}

function parseUnifiedDiff(raw: string): {
  lines: DiffLine[];
  additions: number;
  deletions: number;
  isBinary: boolean;
} {
  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let isBinary = false;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const rawLine of raw.split(/\r?\n/)) {
    if (rawLine.startsWith('Binary files ') || rawLine.startsWith('GIT binary patch')) {
      isBinary = true;
      lines.push({ type: 'meta', content: rawLine, oldLineNo: null, newLineNo: null });
      continue;
    }

    const hunkMatch = rawLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunkMatch) {
      inHunk = true;
      oldLine = Number.parseInt(hunkMatch[1], 10);
      newLine = Number.parseInt(hunkMatch[2], 10);
      lines.push({ type: 'hunk', content: rawLine, oldLineNo: null, newLineNo: null });
      continue;
    }

    if (!inHunk) {
      if (
        rawLine.startsWith('diff --git ') ||
        rawLine.startsWith('index ') ||
        rawLine.startsWith('--- ') ||
        rawLine.startsWith('+++ ') ||
        rawLine.startsWith('new file mode') ||
        rawLine.startsWith('deleted file mode') ||
        rawLine.startsWith('rename ') ||
        rawLine.startsWith('similarity ')
      ) {
        continue;
      }
      continue;
    }

    if (rawLine.startsWith('+')) {
      additions++;
      lines.push({
        type: 'add',
        content: rawLine.slice(1),
        oldLineNo: null,
        newLineNo: newLine++,
      });
    } else if (rawLine.startsWith('-')) {
      deletions++;
      lines.push({
        type: 'delete',
        content: rawLine.slice(1),
        oldLineNo: oldLine++,
        newLineNo: null,
      });
    } else if (rawLine.startsWith('\\ No newline at end of file')) {
      lines.push({ type: 'meta', content: rawLine, oldLineNo: null, newLineNo: null });
    } else {
      lines.push({
        type: 'context',
        content: rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine,
        oldLineNo: oldLine++,
        newLineNo: newLine++,
      });
    }
  }

  return { lines, additions, deletions, isBinary };
}

export async function getFileDiff(
  repoPath: string,
  options: {
    filePath: string;
    mode: 'commit' | 'staged' | 'unstaged' | 'untracked';
    hash?: string;
    oldPath?: string;
  }
): Promise<FileDiffResult> {
  const { filePath, mode, hash, oldPath } = options;

  if (mode === 'untracked') {
    const resolvedRepo = path.resolve(repoPath);
    const fullPath = path.resolve(resolvedRepo, filePath);
    if (!fullPath.startsWith(resolvedRepo + path.sep) && fullPath !== resolvedRepo) {
      throw new Error('Invalid file path outside repository');
    }
    const stat = fs.statSync(fullPath);
    const isTruncated = stat.size > MAX_UNTRACKED_BYTES;
    const buf = Buffer.alloc(Math.min(stat.size, MAX_UNTRACKED_BYTES));
    const fd = fs.openSync(fullPath, 'r');
    try {
      fs.readSync(fd, buf, 0, buf.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    const isBinary = buf.includes(0);
    if (isBinary) {
      return {
        filePath,
        mode,
        isBinary: true,
        isTruncated: false,
        additions: 0,
        deletions: 0,
        lines: [{ type: 'meta', content: 'Binary file (untracked)', oldLineNo: null, newLineNo: null }],
        rawDiff: `Binary untracked file: ${filePath}`,
      };
    }
    const text = buf.toString('utf8');
    const textLines = text.split(/\r?\n/);
    const diffLines: DiffLine[] = [
      {
        type: 'hunk',
        content: `@@ -0,0 +1,${textLines.length} @@ (新文件 / 未跟踪)`,
        oldLineNo: null,
        newLineNo: null,
      },
      ...textLines.map((content, idx) => ({
        type: 'add' as const,
        content,
        oldLineNo: null,
        newLineNo: idx + 1,
      })),
    ];
    const rawDiff = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${textLines.length} @@\n${textLines
      .map((l) => '+' + l)
      .join('\n')}`;
    return {
      filePath,
      mode,
      isBinary: false,
      isTruncated,
      additions: textLines.length,
      deletions: 0,
      lines: diffLines,
      rawDiff: rawDiff.slice(0, MAX_DIFF_BYTES),
    };
  }

  const pathArgs = oldPath && oldPath !== filePath ? ['--', oldPath, filePath] : ['--', filePath];
  let args: string[];
  if (mode === 'commit') {
    if (!hash) throw new Error('Commit hash is required for commit diff');
    args = ['show', '--format=', '-p', '--root', '-m', '--first-parent', '--find-renames', '-U3', hash, ...pathArgs];
  } else if (mode === 'staged') {
    args = ['diff', '--cached', '--find-renames', '-U3', ...pathArgs];
  } else {
    args = ['diff', '--find-renames', '-U3', ...pathArgs];
  }

  let raw = await runGit(repoPath, args);
  let isTruncated = false;
  if (Buffer.byteLength(raw, 'utf8') > MAX_DIFF_BYTES) {
    raw = raw.slice(0, MAX_DIFF_BYTES);
    const lastNl = raw.lastIndexOf('\n');
    if (lastNl > 0) raw = raw.slice(0, lastNl);
    isTruncated = true;
  }

  const parsed = parseUnifiedDiff(raw);
  return {
    filePath,
    oldPath,
    mode,
    hash,
    isBinary: parsed.isBinary,
    isTruncated,
    additions: parsed.additions,
    deletions: parsed.deletions,
    lines: parsed.lines,
    rawDiff: raw,
  };
}
