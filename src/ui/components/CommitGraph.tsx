import React, { useMemo } from 'react';
import type { CommitSummary, UncommittedSummary } from '../../shared/types';
import { computeGraphLayout, formatRelativeTime } from '../utils/graphLayout';

const ROW_HEIGHT = 30;
const LANE_WIDTH = 14;
const LEFT_PAD = 12;

interface CommitGraphProps {
  commits: CommitSummary[];
  uncommitted: UncommittedSummary;
  selectedKey: string | null; // 'UNCOMMITTED' or commit hash
  hasMore: boolean;
  loadingMore: boolean;
  onSelectUncommitted: () => void;
  onSelectCommit: (commit: CommitSummary) => void;
  onLoadMore: () => void;
}

function laneX(lane: number): number {
  return LEFT_PAD + lane * LANE_WIDTH;
}

export const CommitGraph: React.FC<CommitGraphProps> = ({
  commits,
  uncommitted,
  selectedKey,
  hasMore,
  loadingMore,
  onSelectUncommitted,
  onSelectCommit,
  onLoadMore,
}) => {
  const { rows, maxLanes, headLane } = useMemo(() => computeGraphLayout(commits), [commits]);
  const svgWidth = Math.max(LEFT_PAD * 2 + maxLanes * LANE_WIDTH, 32);
  const midY = ROW_HEIGHT / 2;

  return (
    <div className="graph-table">
      {uncommitted.totalCount > 0 && (
        <div
          className={`graph-row uncommitted-row ${selectedKey === 'UNCOMMITTED' ? 'selected' : ''}`}
          onClick={onSelectUncommitted}
          title="点击查看未提交的工作区改动"
        >
          <div className="graph-svg-cell" style={{ width: svgWidth }}>
            <svg width={svgWidth} height={ROW_HEIGHT}>
              {commits.length > 0 && (
                <line
                  x1={laneX(headLane)}
                  y1={midY + 4}
                  x2={laneX(headLane)}
                  y2={ROW_HEIGHT}
                  stroke="#9a6700"
                  strokeWidth={1.8}
                  strokeDasharray="3 2"
                />
              )}
              <circle
                cx={laneX(headLane)}
                cy={midY}
                r={4.2}
                fill="var(--bg-primary)"
                stroke="#d29922"
                strokeWidth={2}
              />
            </svg>
          </div>
          <div className="graph-main-cell">
            <span className="commit-subject uncommitted-title">
              未提交改动 ({uncommitted.totalCount} 个文件)
            </span>
            {uncommitted.stagedCount > 0 && (
              <span className="ref-pill local">已暂存 {uncommitted.stagedCount}</span>
            )}
            {uncommitted.unstagedCount > 0 && (
              <span className="ref-pill tag">未暂存 {uncommitted.unstagedCount}</span>
            )}
            {uncommitted.untrackedCount > 0 && (
              <span className="ref-pill stash">新增 {uncommitted.untrackedCount}</span>
            )}
          </div>
          <div className="graph-meta-cell">
            <span className="commit-hash">WIP</span>
          </div>
        </div>
      )}

      {rows.map((row) => {
        const { commit, lane, color, segments } = row;
        const cx = laneX(lane);
        const isSelected = selectedKey === commit.hash;

        return (
          <div
            key={commit.hash}
            className={`graph-row ${isSelected ? 'selected' : ''}`}
            onClick={() => onSelectCommit(commit)}
            title={`${commit.shortHash} — ${commit.subject}`}
          >
            <div className="graph-svg-cell" style={{ width: svgWidth }}>
              <svg width={svgWidth} height={ROW_HEIGHT}>
                {segments.map((seg, idx) => {
                  const x1 = laneX(seg.fromLane);
                  const x2 = laneX(seg.toLane);

                  if (seg.half === 'full') {
                    return (
                      <line
                        key={idx}
                        x1={x1}
                        y1={0}
                        x2={x2}
                        y2={ROW_HEIGHT}
                        stroke={seg.color}
                        strokeWidth={1.8}
                      />
                    );
                  }

                  if (seg.half === 'top') {
                    if (x1 === x2) {
                      return (
                        <line
                          key={idx}
                          x1={x1}
                          y1={0}
                          x2={x2}
                          y2={midY}
                          stroke={seg.color}
                          strokeWidth={1.8}
                        />
                      );
                    }
                    const d = `M ${x1} 0 C ${x1} ${midY * 0.75}, ${x2} ${midY * 0.25}, ${x2} ${midY}`;
                    return (
                      <path
                        key={idx}
                        d={d}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={1.8}
                      />
                    );
                  }

                  // bottom half
                  if (x1 === x2) {
                    return (
                      <line
                        key={idx}
                        x1={x1}
                        y1={midY}
                        x2={x2}
                        y2={ROW_HEIGHT}
                        stroke={seg.color}
                        strokeWidth={1.8}
                      />
                    );
                  }
                  const d = `M ${x1} ${midY} C ${x1} ${midY + midY * 0.75}, ${x2} ${midY + midY * 0.25}, ${x2} ${ROW_HEIGHT}`;
                  return (
                    <path
                      key={idx}
                      d={d}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={1.8}
                    />
                  );
                })}

                {commit.isHead ? (
                  <>
                    <circle cx={cx} cy={midY} r={5.4} fill={color} fillOpacity={0.22} />
                    <circle cx={cx} cy={midY} r={3.8} fill={color} stroke="var(--bg-primary)" strokeWidth={1.3} />
                  </>
                ) : (
                  <circle cx={cx} cy={midY} r={3.6} fill={color} />
                )}
              </svg>
            </div>

            <div className="graph-main-cell">
              {commit.refs.map((ref, idx) => (
                <span key={`${ref.type}-${ref.name}-${idx}`} className={`ref-pill ${ref.type}`} title={ref.name}>
                  {ref.type === 'head' ? `HEAD → ${ref.name}` : ref.type === 'tag' ? `🏷 ${ref.name}` : ref.name}
                </span>
              ))}
              <span className="commit-subject">{commit.subject || '(无提交说明)'}</span>
            </div>

            <div className="graph-meta-cell">
              <span className="commit-author" title={commit.authorName}>
                {commit.authorName}
              </span>
              <span className="commit-date">{formatRelativeTime(commit.timestamp)}</span>
              <span className="commit-hash">{commit.shortHash}</span>
            </div>
          </div>
        );
      })}

      {commits.length === 0 && uncommitted.totalCount === 0 && (
        <div className="loading-bar">当前条件下暂无匹配的提交记录</div>
      )}

      {hasMore && (
        <div className="load-more-bar">
          <button className="icon-btn" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore ? '正在加载更多提交...' : '加载更多提交'}
          </button>
        </div>
      )}
    </div>
  );
};
