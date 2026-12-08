---
name: git-graph
description: Open the read-only Git Graph side pane for the current project workspace to inspect branch topology, commit history, uncommitted changes, and file diffs. Use whenever the user asks to view Git Graph, check branch commits, review local diffs visually, or open the Git Graph side panel.
---

# Git Graph Side Pane

When the user wants to visually inspect Git branches, commit history, uncommitted changes, or commit diffs in the Antigravity side pane:

1. Call the MCP tool `open_git_graph` on server `git-graph_git-graph`.
2. **Always pass `repoPath` set to the active conversation's current workspace path** (from `<user_information>` Active Workspaces) so the panel opens directly on the current project directory.
3. Optionally pass `branch` or `search` if the user specifically asked to filter by a branch or keyword.
4. This plugin is strictly **read-only**. If the user attaches a Commit or Diff from the panel and asks to revert, checkout, cherry-pick, or fix code, handle those actions through normal conversation tools after confirming destructive Git operations with the user.
