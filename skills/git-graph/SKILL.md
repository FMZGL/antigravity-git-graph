---
name: git-graph
description: Open the read-only Git Graph side pane bound to the active Antigravity conversation workspace and its currently checked-out branch, to inspect branch commits, uncommitted changes, and file diffs. Use whenever the user asks to view Git Graph, check current branch commits, review local diffs visually, or open the Git Graph side panel.
---

# Git Graph Side Pane

When the user wants to visually inspect Git commit history, uncommitted changes, or commit diffs in the Antigravity side pane:

1. Call the MCP tool `open_git_graph` on server `git-graph_git-graph`.
2. **Always pass `repoPath` set to the active conversation's current workspace path** (from `<user_information>` Active Workspaces) so the panel immediately binds to the current project directory.
3. By default, **omit `branch`** so Git Graph automatically matches and follows the repository's currently checked-out branch (pass `branch: ""` only if the user explicitly asks for all branches, or pass a specific branch name if requested). Optionally pass `search` if the user asks to filter by keyword.
4. This plugin is strictly **read-only**. If the user attaches a Commit or Diff from the panel and asks to revert, checkout, cherry-pick, or fix code, handle those actions through normal conversation tools after confirming destructive Git operations with the user.
