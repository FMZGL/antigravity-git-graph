import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  ChangedFile,
  CommitDetail as CommitDetailType,
  CommitSummary,
  FileDiffResult,
  GraphPayload,
  StatusFingerprintResult,
  UncommittedDetail,
} from '../shared/types';
import { CommitDetail } from './components/CommitDetail';
import { CommitGraph } from './components/CommitGraph';
import { DiffViewer } from './components/DiffViewer';
import { Toolbar } from './components/Toolbar';

const POLL_INTERVAL_MS = 3000;

function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

function sameRepoList(
  a: GraphPayload['repos'] | undefined,
  b: GraphPayload['repos'] | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!samePath(a[i].path, b[i].path) || a[i].name !== b[i].name) return false;
  }
  return true;
}

export default function App() {
  const appRef = useRef<McpApp | null>(null);
  const connectedRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [graph, setGraph] = useState<GraphPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detailMode, setDetailMode] = useState<'commit' | 'uncommitted' | null>(null);
  const [commitDetail, setCommitDetail] = useState<CommitDetailType | null>(null);
  const [uncommittedDetail, setUncommittedDetail] = useState<UncommittedDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [activeDiff, setActiveDiff] = useState<FileDiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  const [splitRatio, setSplitRatio] = useState(54); // top pane %
  const [canAttachContext, setCanAttachContext] = useState(false);
  const [attachedLabel, setAttachedLabel] = useState<string | null>(null);

  const syncStateRef = useRef({
    activeRepoPath: null as string | null,
    workspacePath: null as string | null,
    repos: [] as GraphPayload['repos'],
    fingerprint: null as string | null,
    selectedBranch: '',
    followCurrentBranch: true,
    searchInput: '',
    detailMode: null as 'commit' | 'uncommitted' | null,
    activeDiff: null as FileDiffResult | null,
    showDiff: false,
    commitsCount: 80,
    loading: true,
    loadingMore: false,
  });

  syncStateRef.current = {
    activeRepoPath: graph?.activeRepo?.path ?? null,
    workspacePath: graph?.workspacePath ?? null,
    repos: graph?.repos ?? [],
    fingerprint: graph?.fingerprint ?? null,
    selectedBranch: graph?.selectedBranch ?? '',
    followCurrentBranch: graph?.followCurrentBranch ?? true,
    searchInput,
    detailMode,
    activeDiff,
    showDiff,
    commitsCount: Math.max(80, graph?.commits.length ?? 80),
    loading,
    loadingMore,
  };

  const callTool = useCallback(
    async <T,>(name: string, args: Record<string, unknown>): Promise<T> => {
      const app = appRef.current;
      if (!app) throw new Error('MCP App 尚未连接');
      const res = await app.callServerTool({ name, arguments: args });
      const sc = res.structuredContent as (T & { error?: string }) | undefined;
      if (res.isError) {
        const textMsg =
          res.content?.find((c): c is { type: 'text'; text: string } => c.type === 'text')?.text ??
          sc?.error ??
          '调用工具失败';
        throw new Error(textMsg);
      }
      if (!sc) throw new Error('返回结果为空');
      return sc;
    },
    []
  );

  const applyPayload = useCallback((payload: GraphPayload) => {
    setGraph(payload);
    setSearchInput(payload.search ?? '');
    setError(payload.error ?? null);
    setLoading(false);
  }, []);

  // Connect MCP App SDK
  useEffect(() => {
    const app = new McpApp({ name: 'Git Graph', version: '1.1.0' }, {});
    appRef.current = app;

    app.ontoolinput = () => {
      setLoading(true);
    };

    app.ontoolresult = (result) => {
      if (result.isError) {
        const msg =
          result.content?.find((c): c is { type: 'text'; text: string } => c.type === 'text')?.text ??
          '加载 Git Graph 失败';
        setError(msg);
        setLoading(false);
        return;
      }
      if (result.structuredContent) {
        const payload = result.structuredContent as unknown as GraphPayload;
        applyPayload(payload);
        // Reset selection when tool result updates from chat
        setSelectedKey(null);
        setDetailMode(null);
        setCommitDetail(null);
        setUncommittedDetail(null);
        setShowDiff(false);
        setActiveDiff(null);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.setAttribute('data-theme', ctx.theme);
      }
      if (ctx.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
    };

    let active = true;
    void app
      .connect()
      .then(() => {
        if (!active) return;
        connectedRef.current = true;
        const ctx = app.getHostContext();
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          document.documentElement.setAttribute('data-theme', ctx.theme);
        }
        if (ctx?.styles?.variables) {
          applyHostStyleVariables(ctx.styles.variables);
        }
        const caps = app.getHostCapabilities();
        setCanAttachContext(Boolean(caps?.updateModelContext));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      active = false;
      connectedRef.current = false;
    };
  }, [applyPayload]);

  const fetchGraph = useCallback(
    async (opts: {
      repoPath?: string;
      branch?: string;
      followCurrentBranch?: boolean;
      search?: string;
      skip?: number;
      limit?: number;
      append?: boolean;
      silent?: boolean;
    }) => {
      if (opts.append) {
        setLoadingMore(true);
      } else if (!opts.silent) {
        setLoading(true);
      }
      if (!opts.silent) {
        setError(null);
      }
      try {
        const toolArgs: Record<string, unknown> = {
          search: opts.search ?? '',
          skip: opts.skip ?? 0,
          limit: opts.limit ?? 80,
        };
        if (opts.repoPath) {
          toolArgs.repoPath = opts.repoPath;
        }
        if (typeof opts.followCurrentBranch === 'boolean') {
          toolArgs.followCurrentBranch = opts.followCurrentBranch;
        }
        if (opts.branch !== undefined) {
          toolArgs.branch = opts.branch;
        }

        const payload = await callTool<GraphPayload>('git_get_graph', toolArgs);
        if (opts.append) {
          setGraph((prev) =>
            prev
              ? {
                  ...payload,
                  commits: [...prev.commits, ...payload.commits],
                }
              : payload
          );
        } else {
          setGraph(payload);
        }
        if (opts.silent) {
          setError(payload.error ?? null);
        }
      } catch (err) {
        if (!opts.silent) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!opts.silent) {
          setLoading(false);
        }
        setLoadingMore(false);
      }
    },
    [callTool]
  );

  // Silent background sync (3s interval + window focus / visibilitychange)
  const checkForUpdates = useCallback(async () => {
    if (!connectedRef.current || pollInFlightRef.current) return;
    const state = syncStateRef.current;
    if (state.loading || state.loadingMore) return;

    pollInFlightRef.current = true;
    try {
      const fp = await callTool<StatusFingerprintResult>('git_get_status_fingerprint', {
        repoPath: state.activeRepoPath ?? undefined,
      });

      const repoChanged = !samePath(fp.activeRepoPath, state.activeRepoPath);
      const emptyWorkspaceChanged = !fp.activeRepoPath && !samePath(fp.workspacePath, state.workspacePath);

      if (repoChanged || emptyWorkspaceChanged) {
        setSelectedKey(null);
        setDetailMode(null);
        setCommitDetail(null);
        setUncommittedDetail(null);
        setShowDiff(false);
        setActiveDiff(null);
        setSearchInput('');
        await fetchGraph({
          repoPath: fp.activeRepoPath ?? undefined,
          followCurrentBranch: true,
          search: '',
          skip: 0,
          limit: 80,
          silent: true,
        });
        return;
      }

      if (fp.fingerprint && fp.fingerprint !== state.fingerprint) {
        await fetchGraph({
          repoPath: state.activeRepoPath ?? undefined,
          followCurrentBranch: state.followCurrentBranch,
          branch: state.followCurrentBranch ? undefined : state.selectedBranch,
          search: state.searchInput,
          skip: 0,
          limit: state.commitsCount,
          silent: true,
        });

        // Keep open uncommitted detail & diff fresh when AI modifies files in conversation
        if (fp.activeRepoPath && state.detailMode === 'uncommitted') {
          try {
            const detail = await callTool<UncommittedDetail>('git_get_uncommitted', {
              repoPath: fp.activeRepoPath,
            });
            setUncommittedDetail(detail);
          } catch {
            // Ignore silent refresh errors
          }
        }

        if (
          fp.activeRepoPath &&
          state.showDiff &&
          state.activeDiff &&
          state.activeDiff.mode !== 'commit'
        ) {
          try {
            const refreshedDiff = await callTool<FileDiffResult>('git_get_file_diff', {
              repoPath: fp.activeRepoPath,
              filePath: state.activeDiff.filePath,
              oldPath: state.activeDiff.oldPath,
              mode: state.activeDiff.mode,
            });
            setActiveDiff(refreshedDiff);
          } catch {
            // File may have been staged/committed/deleted; keep view non-disruptive
          }
        }
      } else if (!sameRepoList(fp.workspaceRepos, state.repos)) {
        // Silently keep recent Antigravity conversation repo options fresh without changing the pinned active repo
        setGraph((prev) => {
          if (!prev) return prev;
          const updatedActive = prev.activeRepo
            ? fp.workspaceRepos.find((r) => samePath(r.path, prev.activeRepo?.path)) ?? prev.activeRepo
            : null;
          return {
            ...prev,
            repos: fp.workspaceRepos,
            activeRepo: updatedActive,
          };
        });
      }
    } catch {
      // Silent check never interrupts the user with transient errors
    } finally {
      pollInFlightRef.current = false;
    }
  }, [callTool, fetchGraph]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates();
      }
    }, POLL_INTERVAL_MS);

    const onFocus = () => {
      void checkForUpdates();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkForUpdates]);

  const handleSelectRepo = useCallback(
    (repoPath: string) => {
      setSelectedKey(null);
      setDetailMode(null);
      setCommitDetail(null);
      setUncommittedDetail(null);
      setShowDiff(false);
      setActiveDiff(null);
      setSearchInput('');
      void fetchGraph({ repoPath, followCurrentBranch: true, search: '' });
    },
    [fetchGraph]
  );

  const handleSelectBranch = useCallback(
    (branch: string) => {
      if (!graph?.activeRepo) return;
      const isSelectingCurrent =
        (Boolean(graph.currentBranch) && branch === graph.currentBranch) ||
        (graph.isDetachedHead && branch === 'HEAD');
      setSelectedKey(null);
      setDetailMode(null);
      setShowDiff(false);
      void fetchGraph({
        repoPath: graph.activeRepo.path,
        branch,
        followCurrentBranch: isSelectingCurrent,
        search: searchInput,
      });
    },
    [fetchGraph, graph?.activeRepo, graph?.currentBranch, graph?.isDetachedHead, searchInput]
  );

  const handleSearchChange = useCallback(
    (val: string) => {
      setSearchInput(val);
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      searchTimerRef.current = setTimeout(() => {
        if (!graph?.activeRepo) return;
        void fetchGraph({
          repoPath: graph.activeRepo.path,
          followCurrentBranch: graph.followCurrentBranch,
          branch: graph.followCurrentBranch ? undefined : graph.selectedBranch,
          search: val,
        });
      }, 280);
    },
    [fetchGraph, graph?.activeRepo, graph?.followCurrentBranch, graph?.selectedBranch]
  );

  const handleRefresh = useCallback(async () => {
    const repoPath = graph?.activeRepo?.path;
    await fetchGraph({
      repoPath,
      followCurrentBranch: graph?.followCurrentBranch ?? true,
      branch: graph?.followCurrentBranch ? undefined : graph?.selectedBranch,
      search: searchInput,
    });
    if (repoPath && detailMode === 'uncommitted') {
      try {
        const detail = await callTool<UncommittedDetail>('git_get_uncommitted', { repoPath });
        setUncommittedDetail(detail);
      } catch {
        // Ignore
      }
    }
  }, [callTool, detailMode, fetchGraph, graph?.activeRepo?.path, graph?.followCurrentBranch, graph?.selectedBranch, searchInput]);

  const handleSelectCommit = useCallback(
    async (commitOrHash: CommitSummary | string) => {
      if (!graph?.activeRepo) return;
      const hash = typeof commitOrHash === 'string' ? commitOrHash : commitOrHash.hash;
      setSelectedKey(hash);
      setDetailMode('commit');
      setDetailLoading(true);
      setShowDiff(false);
      setError(null);
      try {
        const detail = await callTool<CommitDetailType>('git_get_commit_detail', {
          repoPath: graph.activeRepo.path,
          hash,
        });
        setCommitDetail(detail);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setDetailLoading(false);
      }
    },
    [callTool, graph?.activeRepo]
  );

  const handleSelectUncommitted = useCallback(async () => {
    if (!graph?.activeRepo) return;
    setSelectedKey('UNCOMMITTED');
    setDetailMode('uncommitted');
    setDetailLoading(true);
    setShowDiff(false);
    setError(null);
    try {
      const detail = await callTool<UncommittedDetail>('git_get_uncommitted', {
        repoPath: graph.activeRepo.path,
      });
      setUncommittedDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetailLoading(false);
    }
  }, [callTool, graph?.activeRepo]);

  const handleSelectFile = useCallback(
    async (file: ChangedFile, diffMode: 'commit' | 'staged' | 'unstaged' | 'untracked') => {
      if (!graph?.activeRepo) return;
      setShowDiff(true);
      setDiffLoading(true);
      setActiveDiff(null);
      setError(null);
      try {
        const diff = await callTool<FileDiffResult>('git_get_file_diff', {
          repoPath: graph.activeRepo.path,
          filePath: file.path,
          oldPath: file.oldPath,
          hash: diffMode === 'commit' ? commitDetail?.hash : undefined,
          mode: diffMode,
        });
        setActiveDiff(diff);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setDiffLoading(false);
      }
    },
    [callTool, commitDetail?.hash, graph?.activeRepo]
  );

  const attachContext = useCallback(async (label: string, text: string) => {
    const app = appRef.current;
    if (!app) return;
    try {
      await app.updateModelContext({
        content: [{ type: 'text', text }],
      });
      setAttachedLabel(label);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const clearAttachedContext = useCallback(async () => {
    const app = appRef.current;
    if (!app) return;
    try {
      await app.updateModelContext({ content: [] });
      setAttachedLabel(null);
    } catch {
      setAttachedLabel(null);
    }
  }, []);

  const handleAttachCommitOrWip = useCallback(() => {
    if (!graph?.activeRepo) return;
    const branchLabel = graph.currentBranch ?? (graph.isDetachedHead ? 'HEAD (detached)' : 'HEAD');
    if (detailMode === 'uncommitted' && uncommittedDetail) {
      const lines = [
        `[Git Graph 上下文 · 未提交改动]`,
        `仓库: ${graph.activeRepo.path}`,
        `分支: ${branchLabel}`,
        '',
        uncommittedDetail.staged.length > 0
          ? `已暂存 (${uncommittedDetail.staged.length}):\n` +
            uncommittedDetail.staged.map((f) => `  ${f.status} ${f.path}`).join('\n')
          : null,
        uncommittedDetail.unstaged.length > 0
          ? `未暂存 (${uncommittedDetail.unstaged.length}):\n` +
            uncommittedDetail.unstaged.map((f) => `  ${f.status} ${f.path}`).join('\n')
          : null,
        uncommittedDetail.untracked.length > 0
          ? `未跟踪 (${uncommittedDetail.untracked.length}):\n` +
            uncommittedDetail.untracked.map((f) => `  ? ${f.path}`).join('\n')
          : null,
      ].filter(Boolean);
      void attachContext('未提交改动清单', lines.join('\n'));
      return;
    }

    if (commitDetail) {
      const fileLines = commitDetail.files
        .map((f) => {
          const stats = f.isBinary
            ? '(binary)'
            : `(+${f.additions ?? 0}/-${f.deletions ?? 0})`;
          return `  ${f.status} ${f.path} ${stats}`;
        })
        .join('\n');
      const text = [
        `[Git Graph 上下文 · Commit 详情]`,
        `仓库: ${graph.activeRepo.path}`,
        `Commit: ${commitDetail.hash}`,
        `作者: ${commitDetail.authorName} <${commitDetail.authorEmail}>`,
        `时间: ${commitDetail.authorDate}`,
        `标题: ${commitDetail.subject}`,
        commitDetail.body ? `说明:\n${commitDetail.body}` : null,
        `改动文件 (${commitDetail.files.length}):\n${fileLines}`,
      ]
        .filter(Boolean)
        .join('\n');
      void attachContext(`Commit ${commitDetail.shortHash}`, text);
    }
  }, [
    attachContext,
    commitDetail,
    detailMode,
    graph?.activeRepo,
    graph?.currentBranch,
    graph?.isDetachedHead,
    uncommittedDetail,
  ]);

  const handleAttachFileDiff = useCallback(() => {
    if (!graph?.activeRepo || !activeDiff) return;
    const MAX_CTX = 24_000;
    const clippedDiff =
      activeDiff.rawDiff.length > MAX_CTX
        ? activeDiff.rawDiff.slice(0, MAX_CTX) + '\n... (diff truncated for context)'
        : activeDiff.rawDiff;
    const text = [
      `[Git Graph 上下文 · 文件 Diff]`,
      `仓库: ${graph.activeRepo.path}`,
      activeDiff.hash ? `Commit: ${activeDiff.hash}` : `来源: ${activeDiff.mode} (未提交改动)`,
      `文件: ${activeDiff.filePath} (+${activeDiff.additions} / -${activeDiff.deletions})`,
      '```diff',
      clippedDiff,
      '```',
    ].join('\n');
    void attachContext(`Diff: ${activeDiff.filePath}`, text);
  }, [activeDiff, attachContext, graph?.activeRepo]);

  const handleStartResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setSplitRatio(Math.min(82, Math.max(20, pct)));
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="app-shell">
      <Toolbar
        repos={graph?.repos ?? []}
        activeRepo={graph?.activeRepo ?? null}
        currentBranch={graph?.currentBranch ?? null}
        isDetachedHead={graph?.isDetachedHead ?? false}
        headHash={graph?.headHash ?? null}
        branches={graph?.branches ?? []}
        selectedBranch={graph?.selectedBranch ?? ''}
        search={searchInput}
        loading={loading}
        onSelectRepo={handleSelectRepo}
        onSelectBranch={handleSelectBranch}
        onSearchChange={handleSearchChange}
        onRefresh={() => void handleRefresh()}
      />

      {attachedLabel && (
        <div className="context-toast">
          <span>📎 已附到你的下一条对话消息：{attachedLabel}</span>
          <button onClick={() => void clearAttachedContext()}>清除</button>
        </div>
      )}

      {error && <div className="error-banner">⚠ {error}</div>}

      {loading && !graph ? (
        <div className="empty-state">
          <div>正在读取当前对话工作区的 Git 仓库与分支...</div>
        </div>
      ) : !graph?.activeRepo ? (
        <div className="empty-state">
          {graph?.workspacePath ? (
            <>
              <h3>当前对话目录不是 Git 仓库</h3>
              <div className="empty-path">{graph.workspacePath}</div>
              <p className="empty-hint">
                切换到包含 Git 仓库的 Antigravity 对话并发送任意消息，或在对话里说「打开 Git Graph」，面板会自动对应到该仓库与当前分支。
              </p>
            </>
          ) : (
            <>
              <h3>等待绑定当前 Antigravity 对话</h3>
              <p className="empty-hint">
                在当前对话中发送任意消息，或直接说「打开 Git Graph」，面板将自动识别当前项目仓库与检出分支，无需手动输入路径。
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="main-split" ref={splitContainerRef}>
          <div
            className="graph-pane"
            style={{ height: detailMode ? `${splitRatio}%` : '100%' }}
          >
            <CommitGraph
              commits={graph.commits}
              uncommitted={graph.uncommitted}
              selectedKey={selectedKey}
              hasMore={graph.hasMore}
              loadingMore={loadingMore}
              onSelectUncommitted={() => void handleSelectUncommitted()}
              onSelectCommit={(c) => void handleSelectCommit(c)}
              onLoadMore={() => {
                if (!graph.activeRepo) return;
                void fetchGraph({
                  repoPath: graph.activeRepo.path,
                  followCurrentBranch: graph.followCurrentBranch,
                  branch: graph.followCurrentBranch ? undefined : graph.selectedBranch,
                  search: searchInput,
                  skip: graph.commits.length,
                  append: true,
                });
              }}
            />
          </div>

          {detailMode && (
            <>
              <div
                className="split-resizer"
                onMouseDown={handleStartResize}
                title="按住上下拖动调整分支图与详情高度"
              />
              <div style={{ height: `calc(${100 - splitRatio}% - 6px)`, minHeight: 120 }}>
                <CommitDetail
                  mode={detailMode}
                  commitDetail={commitDetail}
                  uncommittedDetail={uncommittedDetail}
                  loading={detailLoading}
                  canAttachContext={canAttachContext}
                  attachedLabel={attachedLabel}
                  onSelectFile={(file, m) => void handleSelectFile(file, m)}
                  onJumpToCommit={(hash) => void handleSelectCommit(hash)}
                  onAttachCommitContext={handleAttachCommitOrWip}
                  onClose={() => {
                    setDetailMode(null);
                    setSelectedKey(null);
                  }}
                />
              </div>
            </>
          )}

          {showDiff && (
            <DiffViewer
              diff={activeDiff}
              loading={diffLoading}
              canAttachContext={canAttachContext}
              attachedLabel={attachedLabel}
              onAttachFileDiff={handleAttachFileDiff}
              onBack={() => setShowDiff(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}
