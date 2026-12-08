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
  UncommittedDetail,
} from '../shared/types';
import { CommitDetail } from './components/CommitDetail';
import { CommitGraph } from './components/CommitGraph';
import { DiffViewer } from './components/DiffViewer';
import { Toolbar } from './components/Toolbar';

export default function App() {
  const appRef = useRef<McpApp | null>(null);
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
    const app = new McpApp({ name: 'Git Graph', version: '1.0.0' }, {});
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
        // Reset selection when switching repo from chat
        setSelectedKey(null);
        setDetailMode(null);
        setShowDiff(false);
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
    };
  }, [applyPayload]);

  const fetchGraph = useCallback(
    async (opts: {
      repoPath?: string;
      branch?: string;
      search?: string;
      skip?: number;
      append?: boolean;
    }) => {
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const payload = await callTool<GraphPayload>('git_get_graph', {
          repoPath: opts.repoPath,
          branch: opts.branch ?? '',
          search: opts.search ?? '',
          skip: opts.skip ?? 0,
          limit: 80,
        });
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
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [callTool]
  );

  const handleSelectRepo = useCallback(
    (repoPath: string) => {
      setSelectedKey(null);
      setDetailMode(null);
      setCommitDetail(null);
      setUncommittedDetail(null);
      setShowDiff(false);
      setSearchInput('');
      void fetchGraph({ repoPath, branch: '', search: '' });
    },
    [fetchGraph]
  );

  const handleSelectBranch = useCallback(
    (branch: string) => {
      if (!graph?.activeRepo) return;
      setSelectedKey(null);
      setDetailMode(null);
      setShowDiff(false);
      void fetchGraph({ repoPath: graph.activeRepo.path, branch, search: searchInput });
    },
    [fetchGraph, graph?.activeRepo, searchInput]
  );

  const handleSearchChange = useCallback(
    (val: string) => {
      setSearchInput(val);
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      searchTimerRef.current = setTimeout(() => {
        if (!graph?.activeRepo) return;
        void fetchGraph({
          repoPath: graph.activeRepo.path,
          branch: graph.selectedBranch,
          search: val,
        });
      }, 280);
    },
    [fetchGraph, graph?.activeRepo, graph?.selectedBranch]
  );

  const handleRefresh = useCallback(() => {
    void fetchGraph({
      repoPath: graph?.activeRepo?.path,
      branch: graph?.selectedBranch ?? '',
      search: searchInput,
    });
  }, [fetchGraph, graph?.activeRepo?.path, graph?.selectedBranch, searchInput]);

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
    if (detailMode === 'uncommitted' && uncommittedDetail) {
      const lines = [
        `[Git Graph 上下文 · 未提交改动]`,
        `仓库: ${graph.activeRepo.path}`,
        `分支: ${graph.currentBranch ?? 'HEAD'}`,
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
  }, [attachContext, commitDetail, detailMode, graph?.activeRepo, graph?.currentBranch, uncommittedDetail]);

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

  const handleAddScanRoot = useCallback(
    async (dir: string) => {
      try {
        const res = await callTool<{ repos: GraphPayload['repos']; scanRoots: string[] }>(
          'git_manage_repos',
          { action: 'add_scan_root', path: dir }
        );
        setGraph((prev) => (prev ? { ...prev, repos: res.repos, scanRoots: res.scanRoots } : prev));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [callTool]
  );

  const handleRemoveScanRoot = useCallback(
    async (dir: string) => {
      try {
        const res = await callTool<{ repos: GraphPayload['repos']; scanRoots: string[] }>(
          'git_manage_repos',
          { action: 'remove_scan_root', path: dir }
        );
        setGraph((prev) => (prev ? { ...prev, repos: res.repos, scanRoots: res.scanRoots } : prev));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [callTool]
  );

  const handleAddCustomRepo = useCallback(
    async (dir: string) => {
      try {
        await callTool('git_manage_repos', { action: 'add_repo', path: dir });
        handleSelectRepo(dir);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [callTool, handleSelectRepo]
  );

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
        branches={graph?.branches ?? []}
        selectedBranch={graph?.selectedBranch ?? ''}
        search={searchInput}
        scanRoots={graph?.scanRoots ?? []}
        loading={loading}
        onSelectRepo={handleSelectRepo}
        onSelectBranch={handleSelectBranch}
        onSearchChange={handleSearchChange}
        onRefresh={handleRefresh}
        onAddScanRoot={handleAddScanRoot}
        onRemoveScanRoot={handleRemoveScanRoot}
        onAddCustomRepo={handleAddCustomRepo}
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
          <div>正在读取当前对话工作区的 Git 仓库...</div>
        </div>
      ) : !graph?.activeRepo ? (
        <div className="empty-state">
          <h3>当前对话目录尚未初始化 Git 仓库</h3>
          {graph?.workspacePath && <div className="empty-path">{graph.workspacePath}</div>}
          <p style={{ maxWidth: 360 }}>
            切换到带 Git 的项目对话后会自动显示对应分支图；你现在也可以直接点下方或顶部下拉框查看其他本地项目：
          </p>
          {graph && graph.repos.length > 0 && (
            <div className="quick-repo-list">
              {graph.repos.slice(0, 10).map((r) => (
                <button
                  key={r.path}
                  className="icon-btn"
                  onClick={() => handleSelectRepo(r.path)}
                  title={r.path}
                >
                  📁 {r.name}
                </button>
              ))}
            </div>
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
                  branch: graph.selectedBranch,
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
