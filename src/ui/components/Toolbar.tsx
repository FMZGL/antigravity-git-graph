import React, { useState } from 'react';
import type { BranchInfo, RepoEntry } from '../../shared/types';

interface ToolbarProps {
  repos: RepoEntry[];
  activeRepo: RepoEntry | null;
  branches: BranchInfo[];
  selectedBranch: string;
  search: string;
  scanRoots: string[];
  loading: boolean;
  onSelectRepo: (repoPath: string) => void;
  onSelectBranch: (branch: string) => void;
  onSearchChange: (val: string) => void;
  onRefresh: () => void;
  onAddScanRoot: (dir: string) => Promise<void>;
  onRemoveScanRoot: (dir: string) => Promise<void>;
  onAddCustomRepo: (dir: string) => Promise<void>;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  repos,
  activeRepo,
  branches,
  selectedBranch,
  search,
  scanRoots,
  loading,
  onSelectRepo,
  onSelectBranch,
  onSearchChange,
  onRefresh,
  onAddScanRoot,
  onRemoveScanRoot,
  onAddCustomRepo,
}) => {
  const [showSettings, setShowSettings] = useState(false);
  const [newRoot, setNewRoot] = useState('');
  const [customRepo, setCustomRepo] = useState('');

  const localBranches = branches.filter((b) => !b.isRemote);
  const remoteBranches = branches.filter((b) => b.isRemote);

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-group">
          <select
            className="toolbar-select repo-select"
            value={activeRepo?.path ?? ''}
            onChange={(e) => e.target.value && onSelectRepo(e.target.value)}
            title={activeRepo?.path ?? '选择 Git 仓库'}
          >
            {!activeRepo && <option value="">选择仓库...</option>}
            {repos.map((r) => (
              <option key={r.path} value={r.path}>
                {r.isWorkspace ? `★ ${r.name}（当前）` : r.name}
              </option>
            ))}
          </select>

          <select
            className="toolbar-select branch-select"
            value={selectedBranch}
            onChange={(e) => onSelectBranch(e.target.value)}
            disabled={!activeRepo}
            title="按分支筛选提交"
          >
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
          title="刷新当前仓库"
        >
          {loading ? '…' : '↻'}
        </button>

        <button
          className={`icon-btn ${showSettings ? 'primary' : ''}`}
          onClick={() => setShowSettings((v) => !v)}
          title="管理项目扫描目录或手动添加仓库"
        >
          ⚙
        </button>
      </div>

      {showSettings && (
        <div className="settings-panel">
          <div className="settings-title">
            <span>仓库扫描目录（自动发现本地 Git 项目）</span>
            <button
              className="icon-btn"
              style={{ height: 22, padding: '0 6px' }}
              onClick={() => setShowSettings(false)}
            >
              收起
            </button>
          </div>
          <div className="root-tags">
            {scanRoots.map((root) => (
              <span key={root} className="root-tag">
                {root}
                <button
                  title="移除此扫描目录"
                  onClick={() => void onRemoveScanRoot(root)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="settings-row">
            <input
              type="text"
              className="toolbar-input"
              placeholder="新增扫描根目录，如 ~/projects 或 D:\Code"
              value={newRoot}
              onChange={(e) => setNewRoot(e.target.value)}
            />
            <button
              className="icon-btn"
              disabled={!newRoot.trim()}
              onClick={async () => {
                if (!newRoot.trim()) return;
                await onAddScanRoot(newRoot.trim());
                setNewRoot('');
              }}
            >
              + 扫描目录
            </button>
          </div>
          <div className="settings-row">
            <input
              type="text"
              className="toolbar-input"
              placeholder="或直接打开指定 Git 仓库绝对路径..."
              value={customRepo}
              onChange={(e) => setCustomRepo(e.target.value)}
            />
            <button
              className="icon-btn primary"
              disabled={!customRepo.trim()}
              onClick={async () => {
                if (!customRepo.trim()) return;
                await onAddCustomRepo(customRepo.trim());
                setCustomRepo('');
                setShowSettings(false);
              }}
            >
              打开仓库
            </button>
          </div>
        </div>
      )}
    </>
  );
};
