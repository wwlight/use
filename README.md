# 个人配置

改这个仓库时先读 [AGENTS.md](AGENTS.md)。

<!-- BEGIN GENERATED GITHUB ACCEL DOCS -->
使用需要 Node.js 环境。

## 一键安装

### macos · 交互选择

```sh
curl -fsSL https://raw.githubusercontent.com/wwlight/use/main/install.sh | bash
```

```sh
curl -fsSL https://gh-proxy.com/https://raw.githubusercontent.com/wwlight/use/main/install.sh | USE_ACCEL=ghproxy bash
```

```sh
curl -fsSL https://ghproxy.net/https://raw.githubusercontent.com/wwlight/use/main/install.sh | USE_ACCEL=ghproxy-net bash
```

### macos · 尝鲜版

```sh
curl -fsSL https://raw.githubusercontent.com/wwlight/use/main/install.sh | bash -s -- lite
```

```sh
curl -fsSL https://gh-proxy.com/https://raw.githubusercontent.com/wwlight/use/main/install.sh | USE_ACCEL=ghproxy bash -s -- lite
```

```sh
curl -fsSL https://ghproxy.net/https://raw.githubusercontent.com/wwlight/use/main/install.sh | USE_ACCEL=ghproxy-net bash -s -- lite
```

### macos · 完整版

```sh
curl -fsSL https://raw.githubusercontent.com/wwlight/use/main/install.sh | bash -s -- full
```

```sh
curl -fsSL https://gh-proxy.com/https://raw.githubusercontent.com/wwlight/use/main/install.sh | USE_ACCEL=ghproxy bash -s -- full
```

```sh
curl -fsSL https://ghproxy.net/https://raw.githubusercontent.com/wwlight/use/main/install.sh | USE_ACCEL=ghproxy-net bash -s -- full
```

### windows · 执行策略

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

### windows · 交互选择

```powershell
irm https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

```powershell
$env:USE_ACCEL='ghproxy'; irm https://gh-proxy.com/https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

```powershell
$env:USE_ACCEL='ghproxy-net'; irm https://ghproxy.net/https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

### windows · 尝鲜版

```powershell
$env:USE_PROFILE='lite'; irm https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

```powershell
$env:USE_PROFILE='lite'; $env:USE_ACCEL='ghproxy'; irm https://gh-proxy.com/https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

```powershell
$env:USE_PROFILE='lite'; $env:USE_ACCEL='ghproxy-net'; irm https://ghproxy.net/https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

### windows · 完整版

```powershell
$env:USE_PROFILE='full'; irm https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

```powershell
$env:USE_PROFILE='full'; $env:USE_ACCEL='ghproxy'; irm https://gh-proxy.com/https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```

```powershell
$env:USE_PROFILE='full'; $env:USE_ACCEL='ghproxy-net'; irm https://ghproxy.net/https://raw.githubusercontent.com/wwlight/use/main/install.ps1 | iex
```
<!-- END GENERATED GITHUB ACCEL DOCS -->

## 通用命令

安装完成后，任意目录可执行 `use <命令>`。入口默认写到 `~/.local/bin`。在仓库里执行 `use register` 即可注册或改绑到当前检出。管道安装可用 `USE_HOME` 指定克隆目录。

```sh
use register                      # 注册 use 到 PATH，绑到当前检出
use doctor                        # 检查 Node、包管理器、CLI 映射与生成物
use pm                            # 安装包管理器（brew / scoop），交互选镜像
use init                          # 初始化
use init -- lite                  # 尝鲜版
use init -- full                  # 完整版
use backup                        # 备份已装软件到仓库
use upgrade                       # 更新已装软件并清理缓存
use setup                         # 从仓库恢复完整软件清单
use sync                          # 交互选择同步方向
use sync backup                   # 备份配置 → 仓库
use sync restore                  # 恢复配置 → 本地
use sync restore --dry-run        # 只列出将改文件，不写入
use sync recover                  # 从 ~/.backup 选一个文件写回本机
use zsh-plugin                    # 安装/更新 zsh 插件
use zsh-tools                     # 重置 zsh 工具初始化缓存
use skills                        # 删除锁外的全局 skill，再执行 skills update -g
```

### 其他命令

> [!NOTE]
> `use generate` 只更新仓库内派生文件；运行时文件需再执行 `use sync restore`（或 `use pm`）部署到本地

```sh
use generate                      # 交互选择要生成的产物（改 manifest 后执行）
use generate all                  # 生成全部产物
use generate github-accel         # 更新 GitHub 加速配置与 README
use generate brew-mirror          # 更新 Homebrew 镜像目录 mirrors.tsv
use repo-update [dir]             # 工作区干净时把检出重置为 origin/main
```

```sh
vpr test                          # 运行项目检查
vpr fmt                           # 按 .oxfmtrc.json 格式化
vp hooks enable                   # 生成 .vite-hooks/_
```

> [!TIP]
> zip 下载解压后需先解除脚本封锁

```powershell
Get-ChildItem runtime,configs -Recurse -Include *.ps1,*.psm1 | Unblock-File
```

## 目录结构

`src/`：Node 可移植业务（CLI / sync / brew pm 编排）。
`runtime/`：部署到本机、或必须原生壳执行的 brew/scoop 运行时（Scoop 安装与 download hook 在此）。

```text
.
├── install.sh / install.ps1      # 一键安装（拉仓库 → Node CLI → 注册 use）
├── bin/use.js                    # PATH 入口；安装后映射到当前检出
├── package.json                  # use / npm → src/cli.js
├── manifests/                    # SSOT：镜像、Brewfile/Scoop 备份路径、sync 清单
│   ├── common.json
│   ├── macos.json
│   └── windows.json
├── configs/                      # 用户配置（use sync 源）
│   ├── common/                   # 跨平台公共配置
│   ├── macos/                    # macOS + brew 备份 / mirrors.tsv
│   └── windows/                  # Windows + scoop 备份 / shell 扩展
├── runtime/                      # 原生壳 / 本机载荷（非可移植业务）
│   ├── brew/
│   │   ├── mirror-cli.zsh        # → ~/.config/homebrew/mirror-cli.zsh
│   │   ├── mirror-menu.js        # → ~/.config/homebrew/lib/mirror-menu.js
│   │   └── mirror.test.mjs
│   └── scoop/                    # → ~/.config/scoop/（本机载荷；bootstrap/ 仅仓库内）
│       ├── scoop.ps1             # 与 scoop.zsh 成对：mirror / services / winsw
│       ├── contract.test.mjs     # PS 5.1 语法与 scoop-mirror filter
│       ├── mirror/               # cli / hook / shared
│       ├── services/             # cli.ps1 + manifest
│       └── bootstrap/            # 安装阶段（不进 src、不部署）
├── src/                          # Node CLI（可移植业务逻辑，仅 JS）
│   ├── cli.js
│   ├── commands/                 # init / backup / upgrade / setup / sync / generate / zsh-plugin / zsh-tools / skills / windows-extras
│   ├── core/                     # manifest / paths / platform / args / usage / log / git / spinner / dirs / exec / copy / runtime-lib / runtime-deploy
│   ├── generate/                 # brew-mirror / github-accel
│   ├── lib/                      # ↑↓ 菜单等共享库：CLI 静态 import，同时作为载荷部署到 brew/scoop lib（部署清单见 core/runtime-lib.js）
│   ├── pm/
│   │   ├── brew/                 # macOS：编排（JS）
│   │   └── scoop/                # Windows：编排（JS；调用 runtime/scoop/bootstrap）
│   └── sync/                     # 配置同步引擎
└── assets/                       # README 流程图
```

## macos

```sh
use pm                            # 安装 brew，交互选镜像
use pm -- ustc                    # 中科大镜像
use pm -- tuna                    # 清华镜像
use pm -- official                # 官方源
use init                          # 初始化
use init -- lite                  # 尝鲜版（Brewfile.lite）
use init -- full                  # 完整版（Brewfile）
use backup                        # 导出 Brewfile，并生成 Brewfile.lite
use upgrade                       # brew update、upgrade，然后 cleanup
use setup                         # 从 Brewfile 恢复完整软件清单
```

初始化后可用独立命令切换镜像（读取本地 `~/.config/homebrew/mirrors.tsv`）：

```sh
brew mirror                       # 交互 ↑↓ 选择（Esc/Ctrl+C 取消；回车选中当前 * 则直接退出）
brew mirror status                # 显示当前镜像
brew mirror ustc                  # 中科大镜像
brew mirror tuna                  # 清华镜像
brew mirror official              # 恢复官方源
```

```text
configs/macos/
├── .bash_profile                 # 登录 bash 进入 zsh（只恢复）
├── .gitconfig                    # Git 全局配置
├── .zshenv                       # 关闭 Terminal.app 的 ~/.zsh_sessions（只恢复）
├── .zshrc                        # zsh 平台配置
├── brew/
│   ├── Brewfile                  # Homebrew 应用备份
│   ├── Brewfile.lite             # 尝鲜版（由 Brewfile + brewLiteItems 生成）
│   └── mirrors.tsv               # 镜像目录（由 manifests/macos.json 生成）
├── ghostty_config                # Ghostty 终端配置
├── tealdeer.toml                 # tldr 配置
└── utils.zsh                     # zsh 自定义函数
```

本机 brew 镜像运行时（由 `use pm` 部署）：

```text
~/.config/homebrew/
├── mirrors.tsv                   # 本地镜像目录
├── mirror.zsh                    # 当前镜像环境变量
├── mirror-cli.zsh                # brew mirror 子命令 + brew() wrapper
└── lib/
    ├── mirror-menu.js            # 交互选镜像入口
    ├── menu-select.js            # ↑↓ 菜单（共用）
    ├── string-width.js
    └── tty-term.js
```

## windows

<!-- BEGIN GENERATED GITHUB ACCEL WINDOWS PM -->
```sh
use pm                            # 安装 scoop，交互选加速镜像
use pm -- ghproxy                 # gh-proxy.com 加速镜像
use pm -- ghproxy-net             # ghproxy.net 加速镜像
use pm -- official                # 官方源
use init                          # 初始化（会启用已选加速）
use init -- lite                  # 尝鲜版（不含 winget）
use init -- full                  # 完整版
```
<!-- END GENERATED GITHUB ACCEL WINDOWS PM -->

```sh
use backup                        # 导出 Scoop 清单，并刷新 winget/backup.json
use upgrade                       # 更新 Scoop 与 winget 清单中的软件，然后清理缓存
use upgrade -- scoop              # 只更新 Scoop 并清理缓存
use upgrade -- winget             # 只更新 winget 清单中的软件，然后清理缓存
use setup                         # 从 Scoop 与 winget 清单恢复软件
```

> [!NOTE]
> `use pm` / `use init` 会配置 GitHub URL 镜像与 aria2 多线程下载。`use init -- full` / `use setup` 会按 `winget/backup.json` 恢复已记录软件；`use init -- lite` 跳过 winget。

### windows 专属命令

```sh
use zsh                           # 安装 zsh 到 git
use git-extras                    # 安装 git-extras
use clink                         # 安装 clink 插件（cmd 扩展）
```

```text
configs/windows/
├── .gitconfig                    # Git 全局配置
├── .zshrc                        # zsh 平台配置
├── aliases.zsh                   # windows 专属别名
├── pwsh5_profile.ps1             # Windows PowerShell 5 profile
├── pwsh7_profile.ps1             # PowerShell 7 profile
├── scoop/
│   ├── backup.json               # Scoop 应用备份
│   ├── backup.lite.json          # 尝鲜版最小依赖
│   └── scoop.zsh                 # zsh：scoop mirror / services
├── winget/
│   └── backup.json               # winget 应用备份
├── starship.lua                  # cmd 下 clink + starship
├── tealdeer.toml                 # tldr 配置
└── utils.zsh                     # 自定义函数
```

### scoop mirror

<!-- BEGIN GENERATED GITHUB ACCEL SCOOP MIRROR -->
一键同步切换 Scoop 仓库、GitHub bucket 远端及下载镜像。

```sh
scoop mirror                      # 交互选择（↑↓ Select  Enter Confirm  Esc/Ctrl+C Cancel；回车选中当前 * 则直接退出）
scoop mirror status               # 显示当前镜像与下载规则
scoop mirror ghproxy              # 直接切换到 gh-proxy.com
scoop mirror ghproxy-net          # 直接切换到 ghproxy.net
scoop mirror official             # 恢复官方源
```
<!-- END GENERATED GITHUB ACCEL SCOOP MIRROR -->

### scoop services

需先 `scoop install winsw-pre`，并配置 `runtime/scoop/services/manifest.json`。

```sh
scoop services help
scoop services ls                 # 列出已管理服务
scoop services install nginx      # 注册并启动
scoop services uninstall nginx    # 注销服务
scoop services start nginx        # 启动
scoop services stop nginx         # 停止
scoop services restart nginx      # 重启
scoop uninstall nginx             # 自动注销服务后卸载
scoop update nginx                # 有新版本时先停服务，结束后按快照恢复
```

> [!NOTE]
> `manifest.json` 里给应用加上 `"restartOnUpdate": false`，更新时不停、也不自动拉起。不写则先停再恢复。

### clink

```sh
clink info
clink autorun install -- --quiet  # 启用自动运行
clink autorun uninstall           # 禁用自动运行
clink inject                      # 临时运行
scoop hold clink                  # 禁止更新
```

## common 配置

```text
configs/common/
├── .bashrc                       # 交互 bash 进入 zsh（只恢复）
├── .zshrc_core                   # macos / windows 公共核心 zsh
├── _eza                          # eza zsh 补全（Windows：use sync restore；mac：brew 自带）
├── aliases.zsh                   # 公共别名
├── github-accel.zsh              # GitHub 加速函数（生成，只恢复）
├── mihomo.yaml                   # Mihomo 配置
├── mihomo-local-direct.yaml      # Clash Party 覆写（只记录，不同步）
├── opencode/                     # OpenCode 手写配置，同步清单里是这一条目录
│   ├── opencode.jsonc            # AGENTS.md 不在这个目录里同步
│   ├── agents/
│   ├── commands/
│   ├── plugins/
│   └── skills/
├── agents/
│   ├── AGENTS.md                 # ~/.config/opencode/AGENTS.md
│   └── skill-lock.json           # ~/.agents 全局 skill 锁
├── cursor/                       # Cursor 本机配置，同步清单里不默认勾选
│   ├── rules/                    # ~/.cursor/rules
│   └── mcp.json                  # ~/.cursor/mcp.json
└── starship.toml                 # starship 配置
```

## 脚本逻辑

![install-flow](assets/install-flow.svg)

![init-flow](assets/init-flow.svg)

![sync-flow](assets/sync-flow.svg)

![vpr-dispatch](assets/dispatch-flow.svg)
