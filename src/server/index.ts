import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  RootsListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { GraphPayload, RepoEntry, StatusFingerprintResult } from '../shared/types.js';
import {
  getBranches,
  getCommitDetail,
  getCommits,
  getFileDiff,
  getRepoFingerprint,
  getUncommittedDetail,
  getUncommittedSummary,
  resolveGitTopLevel,
} from './git.js';
import { dedupeFsPaths, normalizeFsPath, sameFsPath, WorkspaceContextStore } from './state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const APP_URI = 'ui://git-graph/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

function getDataDir(): string {
  const arg = process.argv.find((a) => a.startsWith('--data-dir='));
  if (arg) return arg.slice('--data-dir='.length);
  return path.join(PLUGIN_ROOT, '.data');
}

function loadAppHtml(): string {
  const customPath = process.env.GIT_GRAPH_APP_HTML;
  const htmlPath = customPath || path.join(PLUGIN_ROOT, 'dist', 'ui', 'index.html');
  return fs.readFileSync(htmlPath, 'utf-8');
}

function uriToFsPath(uri: string): string | null {
  try {
    if (uri.startsWith('file://')) {
      return normalizeFsPath(fileURLToPath(uri));
    }
    return normalizeFsPath(uri);
  } catch {
    return null;
  }
}

const workspaceStore = new WorkspaceContextStore(getDataDir());
let cachedMcpRoots: string[] = [];

const server = new Server(
  {
    name: 'git-graph',
    version: '1.1.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

async function queryMcpRoots(): Promise<string[]> {
  try {
    const clientCaps = server.getClientCapabilities();
    if (clientCaps?.roots) {
      const res = await Promise.race([
        server.listRoots(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (res?.roots && res.roots.length > 0) {
        const paths: string[] = [];
        for (const root of res.roots) {
          const fsPath = uriToFsPath(root.uri);
          if (fsPath && fs.existsSync(fsPath)) {
            paths.push(fsPath);
          }
        }
        const deduped = dedupeFsPaths(paths);
        if (deduped.length > 0) {
          cachedMcpRoots = deduped;
          return deduped;
        }
      }
    }
  } catch {
    // Host may not support roots/list
  }

  return cachedMcpRoots.filter((p) => fs.existsSync(p));
}

server.setNotificationHandler(RootsListChangedNotificationSchema, async () => {
  cachedMcpRoots = [];
  await queryMcpRoots();
});

async function resolveConversationWorkspaces(): Promise<{
  primaryWorkspacePath: string | null;
  workspacePaths: string[];
  workspaceRepos: RepoEntry[];
}> {
  // 1. Prefer live Antigravity conversation workspace recorded by plugin hooks or open_git_graph
  const hookRecord = workspaceStore.readActiveWorkspace();
  let workspacePaths = (hookRecord?.workspacePaths ?? []).filter((p) => fs.existsSync(p));

  // 2. Fallback to MCP roots/list if host exposes roots and no hook record exists yet
  if (workspacePaths.length === 0) {
    workspacePaths = await queryMcpRoots();
  }

  const workspaceRepos: RepoEntry[] = [];
  const seenRepoKeys = new Set<string>();

  for (const wp of workspacePaths) {
    const top = await resolveGitTopLevel(wp);
    if (!top) continue;
    const key = process.platform === 'win32' ? top.toLowerCase() : top;
    if (seenRepoKeys.has(key)) continue;
    seenRepoKeys.add(key);
    workspaceRepos.push({
      name: path.basename(top) || top,
      path: top,
      isWorkspace: true,
    });
  }

  return {
    primaryWorkspacePath: workspacePaths[0] ?? null,
    workspacePaths,
    workspaceRepos,
  };
}

function emptyPayload(workspacePath: string | null, repos: RepoEntry[]): GraphPayload {
  return {
    workspacePath,
    workspaceIsGit: false,
    activeRepo: null,
    currentBranch: null,
    isDetachedHead: false,
    headHash: null,
    repos,
    branches: [],
    uncommitted: { stagedCount: 0, unstagedCount: 0, untrackedCount: 0, totalCount: 0 },
    commits: [],
    hasMore: false,
    selectedBranch: '',
    followCurrentBranch: true,
    search: '',
    fingerprint: `empty:${workspacePath ?? 'none'}`,
  };
}

async function buildGraphPayload(args: {
  repoPath?: string;
  branch?: string;
  followCurrentBranch?: boolean;
  search?: string;
  skip?: number;
  limit?: number;
  fromAgentOpen?: boolean;
}): Promise<GraphPayload> {
  const explicitRepoPath = typeof args.repoPath === 'string' && args.repoPath.trim() ? args.repoPath.trim() : null;

  // When the Agent explicitly invokes open_git_graph(repoPath) in conversation, sync it to active-workspace.json
  if (args.fromAgentOpen && explicitRepoPath && fs.existsSync(explicitRepoPath)) {
    const existing = workspaceStore.readActiveWorkspace();
    const existingPaths = existing?.workspacePaths ?? [];
    const alreadyPrimary = existingPaths.length > 0 && sameFsPath(existingPaths[0], explicitRepoPath);
    if (!alreadyPrimary) {
      const inExisting = existingPaths.some((p) => sameFsPath(p, explicitRepoPath));
      const nextPaths = inExisting
        ? [explicitRepoPath, ...existingPaths.filter((p) => !sameFsPath(p, explicitRepoPath))]
        : [explicitRepoPath];
      workspaceStore.recordWorkspace(nextPaths, 'open_git_graph');
    }
  }

  const { primaryWorkspacePath, workspaceRepos } = await resolveConversationWorkspaces();

  let targetRepoPath: string | null = null;
  let effectiveWorkspacePath: string | null = primaryWorkspacePath;

  if (explicitRepoPath) {
    const normalizedExplicit = normalizeFsPath(explicitRepoPath);
    const resolved = await resolveGitTopLevel(normalizedExplicit);
    if (resolved) {
      targetRepoPath = resolved;
      if (!effectiveWorkspacePath) {
        effectiveWorkspacePath = normalizedExplicit;
      }
    } else {
      return emptyPayload(normalizedExplicit, workspaceRepos);
    }
  } else if (workspaceRepos.length > 0) {
    targetRepoPath = workspaceRepos[0].path;
  } else {
    return emptyPayload(primaryWorkspacePath, []);
  }

  // Ensure targetRepoPath is listed in repos (for multi-workspace selector when > 1)
  const repos = [...workspaceRepos];
  if (!repos.some((r) => sameFsPath(r.path, targetRepoPath!))) {
    repos.unshift({
      name: path.basename(targetRepoPath) || targetRepoPath,
      path: targetRepoPath,
      isWorkspace: true,
    });
  }

  const activeRepo = repos.find((r) => sameFsPath(r.path, targetRepoPath!)) ?? {
    name: path.basename(targetRepoPath) || targetRepoPath,
    path: targetRepoPath,
    isWorkspace: true,
  };

  // First resolve current branch + fingerprint, then query commits for the effective branch
  const [fpInfo, branches, uncommitted] = await Promise.all([
    getRepoFingerprint(targetRepoPath),
    getBranches(targetRepoPath),
    getUncommittedSummary(targetRepoPath),
  ]);

  const { currentBranch, headHash, isDetachedHead, fingerprint } = fpInfo;
  const search = (args.search ?? '').trim();

  // Default strictly to the currently checked-out branch unless user explicitly selected All ('') or another branch
  let selectedBranch: string;
  let followCurrentBranch: boolean;

  if (args.followCurrentBranch === true || args.branch === undefined) {
    selectedBranch = currentBranch ?? (isDetachedHead ? 'HEAD' : '');
    followCurrentBranch = true;
  } else {
    selectedBranch = args.branch.trim();
    followCurrentBranch =
      (Boolean(currentBranch) && selectedBranch === currentBranch) ||
      (isDetachedHead && selectedBranch === 'HEAD');
  }

  const commitResult = await getCommits(targetRepoPath, {
    branch: selectedBranch,
    search,
    skip: args.skip ?? 0,
    limit: args.limit ?? 80,
  });

  return {
    workspacePath: effectiveWorkspacePath,
    workspaceIsGit: true,
    activeRepo,
    currentBranch,
    isDetachedHead,
    headHash,
    repos,
    branches,
    uncommitted,
    commits: commitResult.commits,
    hasMore: commitResult.hasMore,
    selectedBranch,
    followCurrentBranch,
    search,
    fingerprint,
  };
}

async function buildStatusFingerprint(requestedRepoPath?: string): Promise<StatusFingerprintResult> {
  const { primaryWorkspacePath, workspaceRepos } = await resolveConversationWorkspaces();

  let activeRepoPath: string | null = null;
  if (requestedRepoPath && workspaceRepos.some((r) => sameFsPath(r.path, requestedRepoPath))) {
    // Keep user's selection within a multi-workspace conversation
    activeRepoPath = workspaceRepos.find((r) => sameFsPath(r.path, requestedRepoPath))!.path;
  } else if (workspaceRepos.length > 0) {
    // Automatically switch when active Antigravity conversation switches to another repo
    activeRepoPath = workspaceRepos[0].path;
  }

  if (!activeRepoPath) {
    return {
      workspacePath: primaryWorkspacePath,
      workspaceIsGit: false,
      activeRepoPath: null,
      currentBranch: null,
      isDetachedHead: false,
      headHash: null,
      uncommittedCount: 0,
      fingerprint: `empty:${primaryWorkspacePath ?? 'none'}`,
      workspaceRepos: [],
    };
  }

  const fp = await getRepoFingerprint(activeRepoPath);
  return {
    workspacePath: primaryWorkspacePath,
    workspaceIsGit: true,
    activeRepoPath,
    currentBranch: fp.currentBranch,
    isDetachedHead: fp.isDetachedHead,
    headHash: fp.headHash,
    uncommittedCount: fp.uncommittedCount,
    fingerprint: fp.fingerprint,
    workspaceRepos,
  };
}

// Resources
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: APP_URI,
        name: 'Git Graph UI',
        description: 'Interactive read-only Git Graph & Diff viewer for Antigravity side pane',
        mimeType: APP_MIME,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource: ${request.params.uri}`);
  }
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

// Tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'open_git_graph',
        title: 'Git Graph',
        description:
          'Open the read-only Git Graph side pane bound to the active Antigravity conversation workspace and its currently checked-out branch, to inspect commit history, uncommitted changes, and file diffs.',
        inputSchema: {
          type: 'object',
          properties: {
            repoPath: {
              type: 'string',
              description:
                'Optional absolute path to the current conversation workspace. Omit to auto-detect from the active Antigravity conversation.',
            },
            branch: {
              type: 'string',
              description:
                'Optional branch name to filter commits. Omit to automatically match the currently checked-out branch; pass empty string "" for all branches.',
            },
            search: {
              type: 'string',
              description: 'Optional keyword to filter commits by message, hash, author, or branch.',
            },
          },
        },
        _meta: {
          ui: {
            resourceUri: APP_URI,
          },
          'com.google.antigravity/ui': {
            entrypoints: [
              {
                type: 'aux_pane',
                title: 'Git Graph',
              },
            ],
          },
        },
      },
      {
        name: 'git_get_graph',
        title: 'Load Git Graph Data',
        description: 'App-only tool to load or paginate commits, branches, and uncommitted status.',
        inputSchema: {
          type: 'object',
          properties: {
            repoPath: { type: 'string' },
            branch: { type: 'string' },
            followCurrentBranch: { type: 'boolean' },
            search: { type: 'string' },
            skip: { type: 'number' },
            limit: { type: 'number' },
          },
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'git_get_status_fingerprint',
        title: 'Check Repository Fingerprint',
        description:
          'App-only lightweight tool to detect active workspace, branch, HEAD, or uncommitted file changes for silent auto-refresh.',
        inputSchema: {
          type: 'object',
          properties: {
            repoPath: { type: 'string' },
          },
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'git_get_commit_detail',
        title: 'Load Commit Detail',
        description: 'App-only tool to inspect full commit metadata and changed files.',
        inputSchema: {
          type: 'object',
          required: ['repoPath', 'hash'],
          properties: {
            repoPath: { type: 'string' },
            hash: { type: 'string' },
          },
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'git_get_uncommitted',
        title: 'Load Uncommitted Changes',
        description: 'App-only tool to list staged, unstaged, and untracked files.',
        inputSchema: {
          type: 'object',
          required: ['repoPath'],
          properties: {
            repoPath: { type: 'string' },
          },
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'git_get_file_diff',
        title: 'Load File Diff',
        description: 'App-only tool to load parsed and raw unified diff for a specific file.',
        inputSchema: {
          type: 'object',
          required: ['repoPath', 'filePath', 'mode'],
          properties: {
            repoPath: { type: 'string' },
            filePath: { type: 'string' },
            oldPath: { type: 'string' },
            hash: { type: 'string' },
            mode: {
              type: 'string',
              enum: ['commit', 'staged', 'unstaged', 'untracked'],
            },
          },
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = (rawArgs ?? {}) as Record<string, unknown>;

  try {
    if (name === 'open_git_graph') {
      const payload = await buildGraphPayload({
        repoPath: typeof args.repoPath === 'string' ? args.repoPath : undefined,
        branch: typeof args.branch === 'string' ? args.branch : undefined,
        followCurrentBranch: typeof args.branch !== 'string',
        search: typeof args.search === 'string' ? args.search : undefined,
        fromAgentOpen: true,
      });

      const branchLabel = payload.currentBranch ?? (payload.isDetachedHead ? 'HEAD (detached)' : 'HEAD');
      const summaryText = payload.activeRepo
        ? `Opened Git Graph for ${payload.activeRepo.path} (current branch: ${branchLabel}, filter: ${payload.selectedBranch || 'all branches'}, commits loaded: ${payload.commits.length}, uncommitted files: ${payload.uncommitted.totalCount}).`
        : payload.workspacePath
          ? `Opened Git Graph. Current conversation workspace ${payload.workspacePath} is not a Git repository.`
          : `Opened Git Graph. Waiting for an active Antigravity conversation workspace to be synced.`;

      return {
        content: [{ type: 'text', text: summaryText }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }

    if (name === 'git_get_graph') {
      const payload = await buildGraphPayload({
        repoPath: typeof args.repoPath === 'string' ? args.repoPath : undefined,
        branch: typeof args.branch === 'string' ? args.branch : undefined,
        followCurrentBranch: typeof args.followCurrentBranch === 'boolean' ? args.followCurrentBranch : undefined,
        search: typeof args.search === 'string' ? args.search : undefined,
        skip: typeof args.skip === 'number' ? args.skip : 0,
        limit: typeof args.limit === 'number' ? args.limit : 80,
        fromAgentOpen: false,
      });
      return {
        content: [{ type: 'text', text: `Loaded ${payload.commits.length} commits.` }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }

    if (name === 'git_get_status_fingerprint') {
      const result = await buildStatusFingerprint(
        typeof args.repoPath === 'string' ? args.repoPath : undefined
      );
      return {
        content: [{ type: 'text', text: `Fingerprint: ${result.fingerprint}` }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    if (name === 'git_get_commit_detail') {
      const repoPath = String(args.repoPath ?? '');
      const hash = String(args.hash ?? '');
      const detail = await getCommitDetail(repoPath, hash);
      return {
        content: [{ type: 'text', text: `Commit ${detail.shortHash}: ${detail.subject} (${detail.files.length} files)` }],
        structuredContent: detail as unknown as Record<string, unknown>,
      };
    }

    if (name === 'git_get_uncommitted') {
      const repoPath = String(args.repoPath ?? '');
      const detail = await getUncommittedDetail(repoPath);
      return {
        content: [
          {
            type: 'text',
            text: `Uncommitted: ${detail.staged.length} staged, ${detail.unstaged.length} unstaged, ${detail.untracked.length} untracked.`,
          },
        ],
        structuredContent: detail as unknown as Record<string, unknown>,
      };
    }

    if (name === 'git_get_file_diff') {
      const repoPath = String(args.repoPath ?? '');
      const filePath = String(args.filePath ?? '');
      const mode = String(args.mode ?? 'commit') as 'commit' | 'staged' | 'unstaged' | 'untracked';
      const hash = typeof args.hash === 'string' ? args.hash : undefined;
      const oldPath = typeof args.oldPath === 'string' ? args.oldPath : undefined;
      const diff = await getFileDiff(repoPath, { filePath, mode, hash, oldPath });
      return {
        content: [{ type: 'text', text: `Diff for ${filePath}: +${diff.additions} -${diff.deletions}` }],
        structuredContent: diff as unknown as Record<string, unknown>,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: 'text', text: msg }],
      structuredContent: { error: msg },
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`git-graph server fatal error: ${String(err)}\n`);
  process.exit(1);
});
