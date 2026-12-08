# Antigravity Git Graph

[English](./README.md) | [简体中文](./README.zh-CN.md)

一款专为 **Google Antigravity** 右侧边栏（`aux_pane`）原生打造的**轻量级只读 Git 分支拓扑图与 Diff 审查插件**（基于 MCP App 协议）。

灵感源自 `vscode-git-graph` 与 `dsh-dev-git-graph`，专为 AI 协作编程场景优化：一眼看清当前项目分支做了哪些提交、每次提交改了哪几行代码，并支持把选中的 Commit 或文件 Diff **一键附到下一条对话上下文**交给 AI 分析或回退，插件本身纯只读零误操作风险。

---

## 核心特性

- **深度跟随当前 Antigravity 对话**：通过插件生命周期钩子（`SessionStart` / `PreInvocation`）与对话路径协同，打开面板即自动绑定当前对话所在的 Git 仓库并默认对应当前检出分支，无需手动输入仓库路径或配置扫描目录。
- **静默实时同步**：后台轻量检测（约 3 秒及面板聚焦时）当前工作区、分支、HEAD 与未提交改动变化；对话中 AI 改代码、提交或切换分支时，分支图与已展开的未提交详情/Diff 无感自动刷新。
- **彩色 DAG 分支拓扑图**：SVG 彩色泳道与平滑合并曲线、清晰展示 `HEAD` / 本地分支 / 远程分支 / Tag 胶囊、支持按分支筛选、按提交信息 / Hash / 作者关键词检索与分页加载。
- **顶部置顶「未提交改动」**：单独归类展示已暂存（Staged）、未暂存（Unstaged）与未跟踪新文件（Untracked），点开即可直接看红绿 Diff。
- **上下可拖拽分屏**：上半区看分支图与提交列表，点选任意 Commit 后下半区展开完整提交说明、父提交跳转链接和改动文件清单（含 `A/M/D/R` 状态徽标与 `+新增 / -删除` 统计）。
- **内置 Unified / Split 红绿 Diff 查看器**：带行号的高清红绿对比，默认适配窄侧边栏的 **Unified（上下合并）**，一键切换 **Split（左右分栏）**，自动处理中文文件名与大文件安全截断。
- **克制的 AI 对话联动**：提供 **`📎 附到下一条消息`** 按钮（调用 MCP App `updateModelContext`），把选中的 Commit 摘要或文件 Diff 挂为上下文标签，绝不私自替你发送消息。
- **纯只读 · 零外网 · 主题自适应**：底层仅通过 `execFile` 执行只读 `git` 命令（无命令注入风险），前端打包为单个自包含 HTML，自动跟随 Antigravity 亮/暗主题切换。

---

## 环境要求

- **Google Antigravity**（支持 MCP Apps 与本地插件）
- **Node.js** `>= 20`
- 系统 `PATH` 中已安装 **Git**

---

## 安装方式

将仓库克隆到 Antigravity 的本地插件目录并执行一次构建即可：

### Windows（PowerShell）

```powershell
git clone https://github.com/FMZGL/antigravity-git-graph.git "$env:USERPROFILE\.gemini\config\plugins\git-graph"
cd "$env:USERPROFILE\.gemini\config\plugins\git-graph"
npm install
npm run build
```

### macOS / Linux

```bash
git clone https://github.com/FMZGL/antigravity-git-graph.git ~/.gemini/config/plugins/git-graph
cd ~/.gemini/config/plugins/git-graph
npm install
npm run build
```

Antigravity 会自动发现 `~/.gemini/config/plugins/<name>/` 下包含 `plugin.json` 的插件，无需额外手动注册。

---

## 使用方法

1. **从侧边栏打开**：点击 Antigravity 右侧边栏的 **`+`** 按钮，选择 **Git Graph**，即自动定位当前对话的仓库与检出分支。
2. **在对话中唤起**：直接在任意项目对话里说*“打开 Git Graph”*，插件自带的 `git-graph` Skill 会自动把当前工作区路径传入并打开侧边栏面板。
3. **查看与联动**：
   - 顶部默认跟随并展示**当前检出分支**，也可通过分支下拉框随时切换「全部分支」或其他本地/远程分支。
   - 点击顶部 **未提交改动** 或任意 **Commit 行**，在下半区查看完整提交信息与改动文件列表。
   - 点击任意改动文件，进入红绿 Diff 界面，右上角可随时切换 **Unified / Split**。
   - 点击 **`📎 附到下一条消息`**，即可将当前 Commit 或文件 Diff 挂入下一条对话上下文。

---

## 目录结构

```text
git-graph/
├── plugin.json              # Antigravity 插件清单
├── mcp_config.json          # Stdio MCP 服务端启动配置
├── hooks.json               # 生命周期钩子（自动同步当前对话工作区）
├── hooks/
│   └── sync-workspace.mjs   # 跨平台轻量工作区同步脚本
├── assets/logo.svg          # 插件图标
├── skills/git-graph/
│   └── SKILL.md             # 对话触发 Skill（自动传入当前工作区路径）
├── src/
│   ├── shared/types.ts      # 前后端共享 TypeScript 类型定义
│   ├── server/
│   │   ├── index.ts         # MCP 服务端（ui:// 资源 + open_git_graph + app-only 只读工具）
│   │   ├── git.ts           # 只读 Git 命令封装、状态指纹与 Unified Diff 解析器
│   │   └── state.ts         # 当前对话工作区上下文读写（存于 ${PLUGIN_DATA}）
│   └── ui/
│       ├── App.tsx          # MCP App SDK 通信桥、分屏布局与上下文挂载
│       ├── components/      # Toolbar、CommitGraph、CommitDetail、DiffViewer
│       └── utils/           # 分支泳道 DAG 布局算法
└── dist/                    # 由 `npm run build` 生成（单文件 HTML + Node 服务端）
```

---

## 本地开发命令

```bash
npm run typecheck    # TypeScript 类型检查
npm run build:ui     # 构建单文件 HTML 到 dist/ui/index.html
npm run build:server # 编译 MCP 服务端到 dist/server/index.js
npm run build        # 一键构建前后端
```

---

## 开源协议

[MIT License](./LICENSE)
