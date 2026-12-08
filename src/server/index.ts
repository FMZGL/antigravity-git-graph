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
import type { GraphPayload } from '../shared/types.js';
import {
  getBranches,
  getCommitDetail,
  getCommits,
  getCurrentBranchAndHead,
  getFileDiff,
  getUncommittedDetail,
  getUncommittedSummary,
  resolveGitTopLevel,
} from './git.js';
import { normalizeFsPath, sameFsPath, StateStore } from './state.js';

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

const store = new StateStore(getDataDir());
let cachedWorkspaceRoot: string | null = null;

const server = new Server(
  {
    name: 'git-graph',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

async function detectWorkspacePath(): Promise<string | null> {
  // 1. Live MCP roots/list from Antigravity host (only when client advertises roots, with tight timeout)
  try {
    const clientCaps = server.getClientCapabilities();
    if (clientCaps?.roots) {
      const res = await Promise.race([
        server.listRoots(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (res?.roots && res.roots.length > 0) {
        for (const root of res.roots) {
          const fsPath = uriToFsPath(root.uri);
          if (fsPath && fs.existsSync(fsPath)) {
            cachedWorkspaceRoot = fsPath;
            return fsPath;
          }
        }
      }
    }
  } catch {
    // Host may not support roots/list
  }

  if (cachedWorkspaceRoot && fs.existsSync(cachedWorkspaceRoot)) {
    return cachedWorkspaceRoot;
  }

  // 2. Fallback to process.cwd() if it is not inside the plugin installation folder
  try {
    const cwd = normalizeFsPath(process.cwd());
    if (!cwd.toLowerCase().startsWith(PLUGIN_ROOT.toLowerCase())) {
      return cwd;
    }
  } catch {
    // Ignore
  }

  return null;
}

server.setNotificationHandler(RootsListChangedNotificationSchema, async () => {
  cachedWorkspaceRoot = null;
  await detectWorkspacePath();
});

async function buildGraphPayload(args: {
  repoPath?: string;
  branch?: string;
  search?: string;
  skip?: number;
  limit?: number;
  fromEntrypoint?: boolean;
}): Promise<GraphPayload> {
  const workspacePath = await detectWorkspacePath();
  const workspaceGitRoot = workspacePath ? await resolveGitTopLevel(workspacePath) : null;
  const workspaceIsGit = Boolean(workspaceGitRoot);

  // Explicit repoPath wins (e.g. agent passes current project path, or user switches repo in dropdown)
  let targetRepoPath: string | null = null;
  if (args.repoPath && args.repoPath.trim()) {
    const resolved = await resolveGitTopLevel(args.repoPath.trim());
    if (resolved) {
      targetRepoPath = resolved;
      store.setLastRepo(resolved);
    } else {
      // User/agent explicitly asked for a non-git directory (e.g. current conversation directory User/)
      const repos = store.discoverRepos(workspaceGitRoot);
      return {
        workspacePath: normalizeFsPath(args.repoPath.trim()),
        workspaceIsGit: false,
        activeRepo: null,
        currentBranch: null,
        headHash: null,
        repos,
        scanRoots: store.getScanRoots(),
        branches: [],
        uncommitted: { stagedCount: 0, unstagedCount: 0, untrackedCount: 0, totalCount: 0 },
        commits: [],
        hasMore: false,
        selectedBranch: '',
        search: '',
      };
    }
  } else if (workspaceGitRoot) {
    // Default strictly to the active Antigravity conversation workspace when it is a Git repo
    targetRepoPath = workspaceGitRoot;
    store.setLastRepo(workspaceGitRoot);
  } else if (workspacePath && args.fromEntrypoint) {
    // Active conversation workspace exists but is NOT a Git repo — show honest state + repo switcher!
    const repos = store.discoverRepos(null);
    return {
      workspacePath,
      workspaceIsGit: false,
      activeRepo: null,
      currentBranch: null,
      headHash: null,
      repos,
      scanRoots: store.getScanRoots(),
      branches: [],
      uncommitted: { stagedCount: 0, unstagedCount: 0, untrackedCount: 0, totalCount: 0 },
      commits: [],
      hasMore: false,
      selectedBranch: '',
      search: '',
    };
  } else {
    const last = store.getLastRepo();
    if (last && (await resolveGitTopLevel(last))) {
      targetRepoPath = await resolveGitTopLevel(last);
    }
  }

  const repos = store.discoverRepos(workspaceGitRoot);

  if (!targetRepoPath && repos.length > 0) {
    targetRepoPath = repos[0].path;
  }

  if (!targetRepoPath) {
    return {
      workspacePath,
      workspaceIsGit: false,
      activeRepo: null,
      currentBranch: null,
      headHash: null,
      repos,
      scanRoots: store.getScanRoots(),
      branches: [],
      uncommitted: { stagedCount: 0, unstagedCount: 0, untrackedCount: 0, totalCount: 0 },
      commits: [],
      hasMore: false,
      selectedBranch: '',
      search: '',
    };
  }

  // Ensure activeRepo appears in repos list
  if (!repos.some((r) => sameFsPath(r.path, targetRepoPath!))) {
    repos.unshift({
      name: path.basename(targetRepoPath) || targetRepoPath,
      path: targetRepoPath,
      isWorkspace: workspaceGitRoot ? sameFsPath(workspaceGitRoot, targetRepoPath) : false,
    });
  }

  const activeRepo = repos.find((r) => sameFsPath(r.path, targetRepoPath!)) ?? {
    name: path.basename(targetRepoPath),
    path: targetRepoPath,
    isWorkspace: workspaceGitRoot ? sameFsPath(workspaceGitRoot, targetRepoPath) : false,
  };

  const selectedBranch = (args.branch ?? '').trim();
  const search = (args.search ?? '').trim();

  const [{ currentBranch, headHash }, branches, uncommitted, commitResult] = await Promise.all([
    getCurrentBranchAndHead(targetRepoPath),
    getBranches(targetRepoPath),
    getUncommittedSummary(targetRepoPath),
    getCommits(targetRepoPath, {
      branch: selectedBranch,
      search,
      skip: args.skip ?? 0,
      limit: args.limit ?? 80,
    }),
  ]);

  return {
    workspacePath,
    workspaceIsGit,
    activeRepo,
    currentBranch,
    headHash,
    repos,
    scanRoots: store.getScanRoots(),
    branches,
    uncommitted,
    commits: commitResult.commits,
    hasMore: commitResult.hasMore,
    selectedBranch,
    search,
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
          'Open the read-only Git Graph side pane for the current workspace (or a specified Git repository path) to inspect branches, commit DAG history, uncommitted changes, and file diffs.',
        inputSchema: {
          type: 'object',
          properties: {
            repoPath: {
              type: 'string',
              description:
                'Optional absolute path to the current project workspace or Git repository. Omit to auto-detect the active Antigravity workspace.',
            },
            branch: {
              type: 'string',
              description: 'Optional branch name to filter commits (omit for all branches).',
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
      {
        name: 'git_manage_repos',
        title: 'Manage Scan Roots and Repositories',
        description: 'App-only tool to add/remove repository scan directories or custom repo paths.',
        inputSchema: {
          type: 'object',
          required: ['action'],
          properties: {
            action: {
              type: 'string',
              enum: ['list', 'add_scan_root', 'remove_scan_root', 'add_repo'],
            },
            path: { type: 'string' },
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
        search: typeof args.search === 'string' ? args.search : undefined,
        fromEntrypoint: true,
      });

      const summaryText = payload.activeRepo
        ? `Opened Git Graph for ${payload.activeRepo.path} (branch: ${payload.currentBranch ?? 'HEAD'}, commits loaded: ${payload.commits.length}, uncommitted files: ${payload.uncommitted.totalCount}).`
        : payload.workspacePath
          ? `Opened Git Graph. Current workspace ${payload.workspacePath} is not a Git repository; ${payload.repos.length} local Git repositories are available in the switcher.`
          : `Opened Git Graph. ${payload.repos.length} local Git repositories available.`;

      return {
        content: [{ type: 'text', text: summaryText }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }

    if (name === 'git_get_graph') {
      const payload = await buildGraphPayload({
        repoPath: typeof args.repoPath === 'string' ? args.repoPath : undefined,
        branch: typeof args.branch === 'string' ? args.branch : undefined,
        search: typeof args.search === 'string' ? args.search : undefined,
        skip: typeof args.skip === 'number' ? args.skip : 0,
        limit: typeof args.limit === 'number' ? args.limit : 80,
        fromEntrypoint: false,
      });
      return {
        content: [{ type: 'text', text: `Loaded ${payload.commits.length} commits.` }],
        structuredContent: payload as unknown as Record<string, unknown>,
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

    if (name === 'git_manage_repos') {
      const action = String(args.action ?? 'list');
      const targetPath = typeof args.path === 'string' ? args.path.trim() : '';
      let message = '';

      if (action === 'add_scan_root' && targetPath) {
        if (!fs.existsSync(targetPath)) {
          throw new Error(`目录不存在: ${targetPath}`);
        }
        store.addScanRoot(targetPath);
        message = `已添加扫描目录: ${targetPath}`;
      } else if (action === 'remove_scan_root' && targetPath) {
        store.removeScanRoot(targetPath);
        message = `已移除扫描目录: ${targetPath}`;
      } else if (action === 'add_repo' && targetPath) {
        const top = await resolveGitTopLevel(targetPath);
        if (!top) {
          throw new Error(`该路径不是有效的 Git 仓库: ${targetPath}`);
        }
        store.addCustomRepo(top);
        store.setLastRepo(top);
        message = `已添加并切换到仓库: ${top}`;
      }

      const workspacePath = await detectWorkspacePath();
      const workspaceGitRoot = workspacePath ? await resolveGitTopLevel(workspacePath) : null;
      const repos = store.discoverRepos(workspaceGitRoot);
      const scanRoots = store.getScanRoots();

      return {
        content: [{ type: 'text', text: message || `Found ${repos.length} repositories.` }],
        structuredContent: {
          repos,
          scanRoots,
          message,
        },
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
