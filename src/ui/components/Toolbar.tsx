import React from 'react';
import type { BranchInfo, RepoEntry } from '../../shared/types';

interface ToolbarProps {
  repos: RepoEntry[];
  activeRepo: RepoEntry | null;
  currentBranch: string | null;
  isDetachedHead: boolean;
  headHash: string | null;
  branches: BranchInfo[];
  selectedBranch: string;
  search: string;
  loading: boolean;
  onSelectRepo: (repoPath: string) => void;
  onSelectBranch: (branch: string) => void;
  onSearchChange: (val: string) => void;
  onRefresh: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  repos,
  activeRepo,
  currentBranch,
  isDetachedHead,
  headHash,
  branches,
  selectedBranch,
  search,
  loading,
  onSelectRepo,
  onSelectBranch,
  onSearchChange,
  onRefresh,
}) => {
  const localBranches = branches.filter((b) => !b.isRemote);
  const remoteBranches = branches.filter((b) => b.isRemote);
  const showRepoDropdown = repos.length > 1 || (!activeRepo && repos.length > 0);
  const hasUnbornCurrentBranch =
    Boolean(currentBranch) && !localBranches.some((b) => b.name === currentBranch);

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        {showRepoDropdown ? (
          <select
            className="toolbar-select repo-select"
            value={activeRepo?.path ?? ''}
            onChange={(e) => e.target.value && onSelectRepo(e.target.value)}
            title={
              activeRepo
                ? `当前面板锁定仓库：${activeRepo.path}（可切换其他近期 Antigravity 对话仓库）`
                : '选择近期 Antigravity 对话仓库'
            }
          >
            {!activeRepo && <option value="">选择近期对话仓库...</option>}
            {repos.map((r) => (
              <option key={r.path} value={r.path}>
                {r.name}
              </option>
            ))}
          </select>
        ) : activeRepo ? (
          <div className="repo-badge" title={`当前对话仓库：${activeRepo.path}`}>
            <span className="repo-badge-dot" />
            <span className="repo-badge-name">{activeRepo.name}</span>
          </div>
        ) : (
          <div className="repo-badge muted" title="等待绑定当前 Antigravity 对话中的 Git 仓库">
            <span className="repo-badge-name">未绑定仓库</span>
          </div>
        )}

        <select
          className="toolbar-select branch-select"
          value={selectedBranch}
          onChange={(e) => onSelectBranch(e.target.value)}
          disabled={!activeRepo}
          title="切换分支视图（默认跟随当前检出分支）"
        >
          {isDetachedHead && (
            <option value="HEAD">
              ● HEAD ({headHash ? headHash.slice(0, 7) : 'detached'})
            </option>
          )}
          {hasUnbornCurrentBranch && currentBranch && (
            <option value={currentBranch}>● {currentBranch}</option>
          )}
          <option value="">全部分支</option>
          {localBranches.length > 0 && (
            <optgroup label="本地分支">
              {localBranches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.isCurrent ? `● ${b.name}` : b.name}
                </option>
              ))}
            </optgroup>
          )}
          {remoteBranches.length > 0 && (
            <optgroup label="远程分支">
              {remoteBranches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>

      <input
        type="text"
        className="toolbar-input search-input"
        placeholder="搜提交信息 / Hash / 作者..."
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        disabled={!activeRepo}
      />

      <button
        className="icon-btn"
        onClick={onRefresh}
        disabled={loading}
        title="手动刷新当前对话仓库与分支状态"
      >
        {loading ? '…' : '↻'}
      </button>
    </div>
  );
};
