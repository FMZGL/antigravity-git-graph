import React, { useEffect, useMemo, useState } from 'react';
import type { ChangedFile } from '../../shared/types';
import {
  buildFileTree,
  collectFolderIds,
  type FileTreeFileNode,
  type FileTreeFolderNode,
  type FileTreeNode,
} from '../utils/fileTree';

interface FileTreeSectionProps {
  title: string;
  files: ChangedFile[];
  resetKey: string;
  onSelectFile: (file: ChangedFile) => void;
}

const ChevronIcon: React.FC<{ expanded: boolean }> = ({ expanded }) => (
  <svg
    className={`tree-chevron ${expanded ? 'expanded' : ''}`}
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M6 3.5L10.5 8L6 12.5"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const FolderIcon: React.FC<{ expanded: boolean }> = ({ expanded }) => (
  <svg
    className="tree-folder-icon"
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
  >
    {expanded ? (
      <path
        d="M1.75 3.5C1.75 2.81 2.31 2.25 3 2.25H6.19C6.55 2.25 6.89 2.41 7.13 2.68L7.97 3.63C8.11 3.79 8.31 3.88 8.53 3.88H13C13.69 3.88 14.25 4.44 14.25 5.13V6.25H2.85L1.75 11.75V3.5ZM2.93 7.25H14.5L13.38 12.6C13.26 13.13 12.79 13.5 12.25 13.5H2.62C1.96 13.5 1.48 12.88 1.62 12.24L2.93 7.25Z"
        fill="currentColor"
        fillOpacity="0.82"
      />
    ) : (
      <path
        d="M1.75 3.5C1.75 2.81 2.31 2.25 3 2.25H6.19C6.55 2.25 6.89 2.41 7.13 2.68L7.97 3.63C8.11 3.79 8.31 3.88 8.53 3.88H13C13.69 3.88 14.25 4.44 14.25 5.13V12.25C14.25 12.94 13.69 13.5 13 13.5H3C2.31 13.5 1.75 12.94 1.75 12.25V3.5Z"
        fill="currentColor"
        fillOpacity="0.72"
      />
    )}
  </svg>
);

const TreeFileRow: React.FC<{
  node: FileTreeFileNode;
  depth: number;
  onSelectFile: (file: ChangedFile) => void;
}> = ({ node, depth, onSelectFile }) => {
  const { file } = node;
  const indentPx = 8 + depth * 14 + (depth > 0 ? 4 : 0);

  return (
    <div
      className="file-row tree-file-row"
      style={{ paddingLeft: indentPx }}
      onClick={() => onSelectFile(file)}
      title={`点击查看 ${file.path} 的 Diff`}
    >
      <span className={`status-badge status-${file.status}`}>{file.status}</span>
      <div className="file-name-wrap">
        <span className="file-basename">{node.name}</span>
        {file.oldPath && <span className="file-dirpath">← {file.oldPath}</span>}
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

const TreeFolderBlock: React.FC<{
  node: FileTreeFolderNode;
  depth: number;
  expandedIds: Set<string>;
  onToggleFolder: (id: string) => void;
  onSelectFile: (file: ChangedFile) => void;
}> = ({ node, depth, expandedIds, onToggleFolder, onSelectFile }) => {
  const isExpanded = expandedIds.has(node.id);
  const indentPx = 8 + depth * 14;

  return (
    <div className="tree-folder-block">
      <div
        className={`tree-folder-row ${isExpanded ? 'expanded' : ''}`}
        style={{ paddingLeft: indentPx }}
        onClick={() => onToggleFolder(node.id)}
        title={`${node.id}（${node.fileCount} 个文件，点击${isExpanded ? '收起' : '展开'}）`}
      >
        <ChevronIcon expanded={isExpanded} />
        <FolderIcon expanded={isExpanded} />
        <span className="tree-folder-name">{node.name}</span>
        <div className="tree-folder-meta">
          <span className="folder-count-badge" title={`${node.fileCount} 个改动文件`}>
            {node.fileCount} 个文件
          </span>
          {node.hasLineStats && (
            <span className="file-stats">
              {node.additions > 0 && <span className="stat-add">+{node.additions}</span>}
              {node.deletions > 0 && <span className="stat-del">-{node.deletions}</span>}
            </span>
          )}
        </div>
      </div>

      {isExpanded && (
        <div className="tree-children">
          {node.children.map((child) => (
            <TreeNodeRenderer
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedIds={expandedIds}
              onToggleFolder={onToggleFolder}
              onSelectFile={onSelectFile}
            />
          ))}
        </div>
      )}
    </div>
  );
};

const TreeNodeRenderer: React.FC<{
  node: FileTreeNode;
  depth: number;
  expandedIds: Set<string>;
  onToggleFolder: (id: string) => void;
  onSelectFile: (file: ChangedFile) => void;
}> = ({ node, depth, expandedIds, onToggleFolder, onSelectFile }) => {
  if (node.kind === 'folder') {
    return (
      <TreeFolderBlock
        node={node}
        depth={depth}
        expandedIds={expandedIds}
        onToggleFolder={onToggleFolder}
        onSelectFile={onSelectFile}
      />
    );
  }
  return <TreeFileRow node={node} depth={depth} onSelectFile={onSelectFile} />;
};

export const FileTreeSection: React.FC<FileTreeSectionProps> = ({
  title,
  files,
  resetKey,
  onSelectFile,
}) => {
  const tree = useMemo(() => buildFileTree(files), [files]);
  const allFolderIds = useMemo(() => collectFolderIds(tree), [tree]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  // Reset to all-collapsed when switching to a different commit;
  // preserve expanded state during silent refreshes with the same resetKey.
  useEffect(() => {
    setExpandedIds(new Set());
  }, [resetKey]);

  const hasFolders = allFolderIds.length > 0;
  const allExpanded = hasFolders && allFolderIds.every((id) => expandedIds.has(id));

  const handleToggleFolder = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleToggleAll = () => {
    if (allExpanded) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(allFolderIds));
    }
  };

  return (
    <div className="file-tree-section">
      <div className="file-section-title">
        <span>{title}</span>
        {hasFolders && (
          <button
            type="button"
            className="tree-toggle-all-btn"
            onClick={handleToggleAll}
            title={allExpanded ? '折叠全部目录' : '展开全部目录'}
          >
            {allExpanded ? '全部折叠' : '全部展开'}
          </button>
        )}
      </div>

      <div className="file-list">
        {tree.map((node) => (
          <TreeNodeRenderer
            key={node.id}
            node={node}
            depth={0}
            expandedIds={expandedIds}
            onToggleFolder={handleToggleFolder}
            onSelectFile={onSelectFile}
          />
        ))}
      </div>
    </div>
  );
};
