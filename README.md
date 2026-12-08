# Antigravity Git Graph

[English](./README.md) | [简体中文](./README.zh-CN.md)

A lightweight, **read-only** Git branch DAG graph & Commit Diff reviewer built natively as an **MCP App** plugin for the **Google Antigravity** side pane (`aux_pane`).

Inspired by `vscode-git-graph` and `dsh-dev-git-graph`, designed specifically for AI-assisted development workflows: inspect what changed across branches and commits visually, then attach any commit or file diff to your next Antigravity message with one click—without risky one-click Git mutations.

---

## Features

- **Conversation-Synced Auto-Binding**: Automatically tracks the active Antigravity conversation's workspace and currently checked-out branch via plugin lifecycle hooks (`SessionStart` / `PreInvocation`) and agent context—no manual repo path entry or directory scanning required.
- **Live Silent Refresh**: Lightweight background polling (~3s + window focus) detects branch switches, new commits, and uncommitted edits made during your conversation and refreshes the graph and open uncommitted diffs automatically.
- **Colorful Commit DAG Graph**: Smooth SVG branch lanes, merge/branch curves, `HEAD`, local/remote branch & tag pills, branch filtering, keyword search (message / hash / author / ref), and incremental pagination.
- **Pinned Uncommitted Changes**: Displays staged, unstaged, and untracked files right at the top of the graph—click any file (including brand-new untracked files) to inspect its diff immediately.
- **Resizable Split Layout**: Drag the divider between the Commit Graph (top) and Commit Details + Changed Files list (bottom), with `A/M/D/R` status badges and `+add / -del` line stats.
- **Built-in Unified & Split Diff Viewer**: Crisp red/green line-numbered diffs with instant **Unified ↔ Split** toggling and safe truncation for huge/binary files.
- **Native AI Context Attachment**: Click **Attach to next message** on any commit, uncommitted list, or file diff to attach it as context via MCP App `updateModelContext`—never sends unsolicited chat messages.
- **Strict Read-Only & Offline**: Runs only read-only `git` commands (`log`, `status`, `show`, `diff`, `branch`) via `execFile` (no shell injection), bundles into a single self-contained HTML file, and adapts automatically to Antigravity's Light & Dark themes.

---

## Prerequisites

- **Google Antigravity** (with MCP Apps / Plugin support)
- **Node.js** `>= 20`
- **Git** available in `PATH`

---

## Installation

Clone directly into Antigravity's local plugins directory and build:

### macOS / Linux

```bash
git clone https://github.com/FMZGL/antigravity-git-graph.git ~/.gemini/config/plugins/git-graph
cd ~/.gemini/config/plugins/git-graph
npm install
npm run build
```

### Windows (PowerShell)

```powershell
git clone https://github.com/FMZGL/antigravity-git-graph.git "$env:USERPROFILE\.gemini\config\plugins\git-graph"
cd "$env:USERPROFILE\.gemini\config\plugins\git-graph"
npm install
npm run build
```

Antigravity automatically discovers plugins under `~/.gemini/config/plugins/<name>/` with a `plugin.json`—no manual registration required.

---

## Usage

1. **Side Pane Menu**: Click **`+`** in the Antigravity right side pane and select **Git Graph**—it automatically opens on the current conversation's repository and checked-out branch.
2. **From Chat**: Ask Antigravity *"Open Git Graph"*—the bundled `git-graph` skill passes your active project directory directly to the panel.
3. **Inspect & Attach**:
   - Use the branch dropdown to switch between the **current branch** (default, auto-following branch switches), **All Branches**, or any other local/remote branch.
   - Click **Uncommitted Changes** or any commit row to inspect full metadata and changed files.
   - Click any file to open the **Unified / Split** diff viewer.
   - Click **📎 Attach** to attach the selected commit or file diff to your next chat message.

---

## Architecture

```text
git-graph/
├── plugin.json              # Antigravity plugin manifest
├── mcp_config.json          # Stdio MCP server configuration
├── hooks.json               # Lifecycle hooks syncing active conversation workspace
├── hooks/
│   └── sync-workspace.mjs   # Lightweight cross-platform workspace sync script
├── assets/logo.svg          # Plugin icon
├── skills/git-graph/
│   └── SKILL.md             # Agent skill for opening Git Graph on current workspace
├── src/
│   ├── shared/types.ts      # Shared TypeScript contracts
│   ├── server/
│   │   ├── index.ts         # MCP server (ui:// resource + open_git_graph + app-only read tools)
│   │   ├── git.ts           # Read-only Git command runner, fingerprint & unified diff parser
│   │   └── state.ts         # Active conversation workspace store (${PLUGIN_DATA})
│   └── ui/
│       ├── App.tsx          # MCP App SDK bridge, split layout & context attachment
│       ├── components/      # Toolbar, CommitGraph (SVG DAG), CommitDetail, DiffViewer
│       └── utils/           # Deterministic branch lane layout algorithm
└── dist/                    # Generated by `npm run build` (single-file HTML + Node bundle)
```

---

## Development

```bash
npm run typecheck   # TypeScript type checking
npm run build:ui    # Build single-file HTML into dist/ui/index.html
npm run build:server # Bundle MCP server into dist/server/index.js
npm run build       # Build both
```

For fast UI iteration without restarting the MCP server, you can point `GIT_GRAPH_APP_HTML` to your built `index.html` and reopen the side pane tab.

---

## License

[MIT](./LICENSE)
