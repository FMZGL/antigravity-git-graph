import type { CommitSummary } from '../../shared/types';

export const GRAPH_COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#8b5cf6', // violet
  '#f59e0b', // amber
  '#ef4444', // red
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#84cc16', // lime
];

export interface GraphSegment {
  fromLane: number;
  toLane: number;
  color: string;
  half: 'top' | 'bottom' | 'full';
}

export interface GraphRowLayout {
  commit: CommitSummary;
  lane: number;
  color: string;
  segments: GraphSegment[];
  laneCount: number;
}

interface LaneSlot {
  expectedHash: string;
  colorIdx: number;
}

export function computeGraphLayout(commits: CommitSummary[]): {
  rows: GraphRowLayout[];
  maxLanes: number;
  headLane: number;
} {
  const lanes: Array<LaneSlot | null> = [];
  let nextColor = 0;
  let maxLanes = 1;
  let headLane = 0;

  const allocColor = () => {
    const idx = nextColor % GRAPH_COLORS.length;
    nextColor++;
    return idx;
  };

  const findEmptyLane = (): number => {
    const idx = lanes.findIndex((s) => s === null);
    if (idx !== -1) return idx;
    lanes.push(null);
    return lanes.length - 1;
  };

  const rows: GraphRowLayout[] = [];

  for (const commit of commits) {
    const segments: GraphSegment[] = [];

    // Find all incoming lanes expecting this commit
    const matchingIndices: number[] = [];
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i]?.expectedHash === commit.hash) {
        matchingIndices.push(i);
      }
    }

    let commitLane: number;
    let commitColorIdx: number;

    if (matchingIndices.length > 0) {
      commitLane = matchingIndices[0];
      commitColorIdx = lanes[commitLane]!.colorIdx;
    } else {
      commitLane = findEmptyLane();
      commitColorIdx = allocColor();
    }

    if (commit.isHead) {
      headLane = commitLane;
    }

    // Draw top half for all active lanes arriving at this row
    for (let i = 0; i < lanes.length; i++) {
      const slot = lanes[i];
      if (!slot) continue;
      const color = GRAPH_COLORS[slot.colorIdx];
      if (slot.expectedHash === commit.hash) {
        segments.push({
          fromLane: i,
          toLane: commitLane,
          color,
          half: 'top',
        });
      } else {
        segments.push({
          fromLane: i,
          toLane: i,
          color,
          half: 'full',
        });
      }
    }

    // Clear all lanes that converged into this commit
    for (const idx of matchingIndices) {
      lanes[idx] = null;
    }

    // Route parents (bottom half)
    const parents = commit.parents;
    if (parents.length > 0) {
      // Primary parent continues down commitLane (unless another lane already expects it, merge into it cleanly)
      const firstParent = parents[0];
      const existingFirstLane = lanes.findIndex((s) => s?.expectedHash === firstParent);
      if (existingFirstLane !== -1) {
        segments.push({
          fromLane: commitLane,
          toLane: existingFirstLane,
          color: GRAPH_COLORS[commitColorIdx],
          half: 'bottom',
        });
      } else {
        lanes[commitLane] = { expectedHash: firstParent, colorIdx: commitColorIdx };
        segments.push({
          fromLane: commitLane,
          toLane: commitLane,
          color: GRAPH_COLORS[commitColorIdx],
          half: 'bottom',
        });
      }

      // Secondary parents (merge commit)
      for (let p = 1; p < parents.length; p++) {
        const parentHash = parents[p];
        const existingLane = lanes.findIndex((s) => s?.expectedHash === parentHash);
        if (existingLane !== -1) {
          segments.push({
            fromLane: commitLane,
            toLane: existingLane,
            color: GRAPH_COLORS[lanes[existingLane]!.colorIdx],
            half: 'bottom',
          });
        } else {
          const newLane = findEmptyLane();
          const newColorIdx = allocColor();
          lanes[newLane] = { expectedHash: parentHash, colorIdx: newColorIdx };
          segments.push({
            fromLane: commitLane,
            toLane: newLane,
            color: GRAPH_COLORS[newColorIdx],
            half: 'bottom',
          });
        }
      }
    }

    // Trim trailing null lanes
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }

    const rowLaneCount = Math.max(commitLane + 1, lanes.length, 1);
    if (rowLaneCount > maxLanes) maxLanes = rowLaneCount;

    rows.push({
      commit,
      lane: commitLane,
      color: GRAPH_COLORS[commitColorIdx],
      segments,
      laneCount: rowLaneCount,
    });
  }

  return { rows, maxLanes, headLane };
}

export function formatRelativeTime(unixSeconds: number): string {
  if (!unixSeconds) return '';
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSec - unixSeconds);
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 86400 * 2) return '昨天';
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}天前`;
  const d = new Date(unixSeconds * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const thisYear = new Date().getFullYear();
  return y === thisYear ? `${m}-${day}` : `${y}-${m}-${day}`;
}
