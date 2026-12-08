import React, { useMemo, useState } from 'react';
import type { DiffLine, FileDiffResult } from '../../shared/types';

interface DiffViewerProps {
  diff: FileDiffResult | null;
  loading: boolean;
  canAttachContext: boolean;
  attachedLabel: string | null;
  onAttachFileDiff: () => void;
  onBack: () => void;
}

interface SplitRow {
  type: 'hunk' | 'meta' | 'pair';
  text?: string;
  left?: DiffLine | null;
  right?: DiffLine | null;
}

function buildSplitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.type === 'hunk') {
      rows.push({ type: 'hunk', text: line.content });
      i++;
      continue;
    }
    if (line.type === 'meta') {
      rows.push({ type: 'meta', text: line.content });
      i++;
      continue;
    }
    if (line.type === 'context') {
      rows.push({ type: 'pair', left: line, right: line });
      i++;
      continue;
    }

    // Group contiguous delete + add lines side by side
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === 'delete') {
      dels.push(lines[i++]);
    }
    while (i < lines.length && lines[i].type === 'add') {
      adds.push(lines[i++]);
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({
        type: 'pair',
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      });
    }
  }

  return rows;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diff,
  loading,
  canAttachContext,
  attachedLabel,
  onAttachFileDiff,
  onBack,
}) => {
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');
  const splitRows = useMemo(() => (diff ? buildSplitRows(diff.lines) : []), [diff]);

  const isAttached = diff ? attachedLabel === `Diff: ${diff.filePath}` : false;

  return (
    <div className="diff-overlay">
      <div className="diff-toolbar">
        <div className="diff-toolbar-left">
          <button className="icon-btn" onClick={onBack}>
            ← 返回
          </button>
          <span className="diff-filepath" title={diff?.filePath}>
            {diff?.filePath ?? '加载 Diff...'}
          </span>
          {diff && !diff.isBinary && (
            <span className="file-stats">
              <span className="stat-add">+{diff.additions}</span>
              <span className="stat-del">-{diff.deletions}</span>
            </span>
          )}
        </div>

        <div className="toolbar-group">
          <div className="segmented">
            <button
              className={viewMode === 'unified' ? 'active' : ''}
              onClick={() => setViewMode('unified')}
            >
              Unified
            </button>
            <button
              className={viewMode === 'split' ? 'active' : ''}
              onClick={() => setViewMode('split')}
            >
              Split
            </button>
          </div>

          {canAttachContext && diff && (
            <button
              className={`icon-btn ${isAttached ? 'attached' : 'primary'}`}
              onClick={onAttachFileDiff}
              title="将当前文件的红绿 Diff 附到下一条对话消息上下文"
            >
              {isAttached ? '✓ 已附到消息' : '📎 附 Diff 到消息'}
            </button>
          )}
        </div>
      </div>

      {diff?.isTruncated && (
        <div className="diff-notice">
          该文件 Diff 较大，已自动截断前 200 KB 以保证侧边栏流畅渲染。
        </div>
      )}

      <div className="diff-scroll">
        {loading ? (
          <div className="loading-bar">正在加载文件 Diff...</div>
        ) : !diff ? (
          <div className="loading-bar">无 Diff 内容</div>
        ) : diff.lines.length === 0 ? (
          <div className="loading-bar">该文件无文本行改动（可能是权限变更或空文件）</div>
        ) : viewMode === 'unified' ? (
          <table className="diff-table">
            <tbody>
              {diff.lines.map((line, idx) => {
                if (line.type === 'hunk') {
                  return (
                    <tr key={idx} className="diff-row-hunk">
                      <td className="diff-ln">…</td>
                      <td className="diff-ln">…</td>
                      <td className="diff-sign"></td>
                      <td className="diff-code">{line.content}</td>
                    </tr>
                  );
                }
                if (line.type === 'meta') {
                  return (
                    <tr key={idx} className="diff-row-meta">
                      <td className="diff-ln"></td>
                      <td className="diff-ln"></td>
                      <td className="diff-sign"></td>
                      <td className="diff-code">{line.content}</td>
                    </tr>
                  );
                }
                const rowClass =
                  line.type === 'add'
                    ? 'diff-row-add'
                    : line.type === 'delete'
                      ? 'diff-row-delete'
                      : '';
                const sign = line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' ';
                return (
                  <tr key={idx} className={rowClass}>
                    <td className="diff-ln">{line.oldLineNo ?? ''}</td>
                    <td className="diff-ln">{line.newLineNo ?? ''}</td>
                    <td className="diff-sign">{sign}</td>
                    <td className="diff-code">{line.content}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="diff-table">
            <tbody>
              {splitRows.map((row, idx) => {
                if (row.type === 'hunk') {
                  return (
                    <tr key={idx} className="diff-row-hunk">
                      <td colSpan={6} className="diff-code" style={{ padding: '2px 8px' }}>
                        {row.text}
                      </td>
                    </tr>
                  );
                }
                if (row.type === 'meta') {
                  return (
                    <tr key={idx} className="diff-row-meta">
                      <td colSpan={6} className="diff-code" style={{ padding: '2px 8px' }}>
                        {row.text}
                      </td>
                    </tr>
                  );
                }
                const leftCls = row.left?.type === 'delete' ? 'diff-row-delete' : '';
                const rightCls = row.right?.type === 'add' ? 'diff-row-add' : '';
                return (
                  <tr key={idx}>
                    <td className={`diff-ln ${leftCls}`}>{row.left?.oldLineNo ?? ''}</td>
                    <td className={`diff-sign ${leftCls}`}>
                      {row.left?.type === 'delete' ? '-' : ''}
                    </td>
                    <td className={`diff-code ${leftCls}`} style={{ width: '50%' }}>
                      {row.left?.content ?? ''}
                    </td>
                    <td className={`diff-ln split-divider ${rightCls}`}>
                      {row.right?.newLineNo ?? ''}
                    </td>
                    <td className={`diff-sign ${rightCls}`}>
                      {row.right?.type === 'add' ? '+' : ''}
                    </td>
                    <td className={`diff-code ${rightCls}`} style={{ width: '50%' }}>
                      {row.right?.content ?? ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
