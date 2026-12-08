import React, { useState } from 'react';
import type { ChangedFile, CommitDetail as CommitDetailType, UncommittedDetail } from '../../shared/types';

interface CommitDetailProps {
  mode: 'commit' | 'uncommitted';
  commitDetail: CommitDetailType | null;
  uncommittedDetail: UncommittedDetail | null;
  loading: boolean;
  canAttachContext: boolean;
  attachedLabel: string | null;
  onSelectFile: (file: ChangedFile, diffMode: 'commit' | 'staged' | 'unstaged' | 'untracked') => void;
  onJumpToCommit: (hash: string) => void;
  onAttachCommitContext: () => void;
  onClose: () => void;
}

function splitFilePath(fullPath: string): { base: string; dir: string } {
  const normalized = fullPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return { base: normalized, dir: '' };
  return {
    base: normalized.slice(idx + 1),
    dir: normalized.slice(0, idx),
  };
}

function formatFullDate(isoOrUnix: string | number): string {
  const d = typeof isoOrUnix === 'number' ? new Date(isoOrUnix * 1000) : new Date(isoOrUnix);
  if (Number.isNaN(d.getTime())) return String(isoOrUnix);
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

const FileItem: React.FC<{
  file: ChangedFile;
  onClick: () => void;
}> = ({ file, onClick }) => {
  const { base, dir } = splitFilePath(file.path);
  return (
    <div className="file-row" onClick={onClick} title={`点击查看 ${file.path} 的 Diff`}>
      <span className={`status-badge status-${file.status}`}>{file.status}</span>
      <div className="file-name-wrap">
        <span className="file-basename">{base}</span>
        {file.oldPath && <span className="file-dirpath">← {file.oldPath}</span>}
        {!file.oldPath && dir && <span className="file-dirpath">{dir}</span>}
      </div>
      <div className="file-stats">
        {file.isBinary ? (
          <span style={{ color: 'var(--text-tertiary)' }}>Binary</span>
        ) : (
          <>
            {file.additions !== null && file.additions > 0 && (
              <span className="stat-add">+{file.additions}</span>
            )}
            {file.deletions !== null && file.deletions > 0 && (
              <span className="stat-del">-{file.deletions}</span>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export const CommitDetail: React.FC<CommitDetailProps> = ({
  mode,
  commitDetail,
  uncommittedDetail,
  loading,
  canAttachContext,
  attachedLabel,
  onSelectFile,
  onJumpToCommit,
  onAttachCommitContext,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyHash = () => {
    if (!commitDetail) return;
    void navigator.clipboard?.writeText(commitDetail.hash);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  if (loading) {
    return (
      <div className="detail-pane">
        <div className="detail-header">
          <span>正在加载改动详情...</span>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="loading-bar">读取文件中...</div>
      </div>
    );
  }

  if (mode === 'uncommitted' && uncommittedDetail) {
    const total =
      uncommittedDetail.staged.length +
      uncommittedDetail.unstaged.length +
      uncommittedDetail.untracked.length;
    const isAttached = attachedLabel === '未提交改动清单';

    return (
      <div className="detail-pane" style={{ height: '100%' }}>
        <div className="detail-header">
          <div className="detail-header-left">
            <span className="ref-pill tag">WIP</span>
            <strong style={{ fontSize: 12.5 }}>未提交改动（{total} 个文件）</strong>
          </div>
          <div className="toolbar-group">
            {canAttachContext && (
              <button
                className={`icon-btn ${isAttached ? 'attached' : 'primary'}`}
                onClick={onAttachCommitContext}
                title="把当前未提交改动清单附到你的下一条对话消息中"
              >
                {isAttached ? '✓ 已附到下一条消息' : '📎 附到下一条消息'}
              </button>
            )}
            <button className="icon-btn" onClick={onClose} title="收起详情面板">
              ✕
            </button>
          </div>
        </div>

        <div className="detail-scroll">
          {uncommittedDetail.staged.length > 0 && (
            <div>
              <div className="file-section-title">
                <span>已暂存（Staged · {uncommittedDetail.staged.length}）</span>
              </div>
              <div className="file-list">
                {uncommittedDetail.staged.map((f) => (
                  <FileItem
                    key={`staged-${f.path}`}
                    file={f}
                    onClick={() => onSelectFile(f, 'staged')}
                  />
                ))}
              </div>
            </div>
          )}

          {uncommittedDetail.unstaged.length > 0 && (
            <div>
              <div className="file-section-title">
                <span>未暂存修改（Unstaged · {uncommittedDetail.unstaged.length}）</span>
              </div>
              <div className="file-list">
                {uncommittedDetail.unstaged.map((f) => (
                  <FileItem
                    key={`unstaged-${f.path}`}
                    file={f}
                    onClick={() => onSelectFile(f, 'unstaged')}
                  />
                ))}
              </div>
            </div>
          )}

          {uncommittedDetail.untracked.length > 0 && (
            <div>
              <div className="file-section-title">
                <span>未跟踪新文件（Untracked · {uncommittedDetail.untracked.length}）</span>
              </div>
              <div className="file-list">
                {uncommittedDetail.untracked.map((f) => (
                  <FileItem
                    key={`untracked-${f.path}`}
                    file={f}
                    onClick={() => onSelectFile(f, 'untracked')}
                  />
                ))}
              </div>
            </div>
          )}

          {total === 0 && <div className="loading-bar">当前工作区干净，没有未提交改动</div>}
        </div>
      </div>
    );
  }

  if (!commitDetail) return null;
  const isAttached = attachedLabel === `Commit ${commitDetail.shortHash}`;

  return (
    <div className="detail-pane" style={{ height: '100%' }}>
      <div className="detail-header">
        <div className="detail-header-left">
          <button
            className="detail-hash-btn"
            onClick={handleCopyHash}
            title="点击复制完整 Commit Hash"
          >
            {copied ? '已复制' : commitDetail.shortHash}
          </button>
          {commitDetail.refs.map((ref, idx) => (
            <span key={`${ref.type}-${ref.name}-${idx}`} className={`ref-pill ${ref.type}`}>
              {ref.type === 'head' ? `HEAD → ${ref.name}` : ref.name}
            </span>
          ))}
        </div>
        <div className="toolbar-group">
          {canAttachContext && (
            <button
              className={`icon-btn ${isAttached ? 'attached' : 'primary'}`}
              onClick={onAttachCommitContext}
              title="将本次 Commit 的摘要与改动文件清单附到下一条消息上下文"
            >
              {isAttached ? '✓ 已附到下一条消息' : '📎 附到下一条消息'}
            </button>
          )}
          <button className="icon-btn" onClick={onClose} title="收起详情面板">
            ✕
          </button>
        </div>
      </div>

      <div className="detail-scroll">
        <div className="commit-info-box">
          <div className="commit-info-title">{commitDetail.subject}</div>
          {commitDetail.body && <div className="commit-info-body">{commitDetail.body}</div>}
          <div className="commit-info-meta">
            <span>作者：{commitDetail.authorName}</span>
            <span>时间：{formatFullDate(commitDetail.timestamp || commitDetail.authorDate)}</span>
            {commitDetail.parents.length > 0 && (
              <span>
                父提交：
                {commitDetail.parents.map((p, i) => (
                  <React.Fragment key={p}>
                    {i > 0 && ', '}
                    <button className="parent-link" onClick={() => onJumpToCommit(p)}>
                      {p.slice(0, 7)}
                    </button>
                  </React.Fragment>
                ))}
              </span>
            )}
          </div>
        </div>

        <div>
          <div className="file-section-title">
            <span>改动文件（{commitDetail.files.length} 个 · 点击查看红绿 Diff）</span>
          </div>
          <div className="file-list">
            {commitDetail.files.map((f) => (
              <FileItem
                key={`${f.status}-${f.path}`}
                file={f}
                onClick={() => onSelectFile(f, 'commit')}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
