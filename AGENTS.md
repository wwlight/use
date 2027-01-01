# use

本仓库用于管理个人开发环境。命令与目录说明见 `README.md`。本文档仅记录实现约定。

## 步骤

1. 确定改动面：`manifests/`、`src/`、`runtime/`、`install.sh` / `install.ps1`、`configs/`、`assets/`。
2. 若该改动面有对应分支文档，先阅读该文档。
3. 若改动了生成物来源，先执行对应 generate 或 backup，再执行 `vpr test`。
4. 若改动了本机 helper，或改动了需同步到本机的生成配置，在汇报中写明 `use pm` 或 `use sync restore`。

完成：`vpr test` 通过；生成物已按来源重新生成；需再部署或再同步的命令已写入汇报。

## 地图

- CLI 入口为 `bin/use.js`，加载 `src/cli.js`。`use register` 把 `use` 注册到 `~/.local/bin`（Windows 同时写入 `use.cmd` 与无后缀 `use`，供 zsh 查找），并绑到当前检出。安装脚本在仓库落地后调用同一命令。`node src/cli.js <cmd>` 与 `use <cmd>` 相同。命令名单以 `package.json` 与 `README.md` 为准。
- 单一数据源为 `manifests/common.json`、`manifests/macos.json`、`manifests/windows.json`。
- `src/` 存放可移植 JS。`runtime/` 存放本机原生载荷。`runtime/scoop/bootstrap/` 仅由仓库内 `use pm` 调用。
- `src/core/runtime-lib.js` 列出的 `src/lib/` 文件会部署到 Homebrew 与 Scoop 的本机 lib。
- 根目录 `AGENTS.md` 为本仓库约定。`configs/common/agents/AGENTS.md` 同步至 `~/.config/opencode/AGENTS.md`，属于全局会话规则。
- `configs/` 中列入 `sync.toRepo` 的文件为本机路径备份。全局 skill 锁的本机文件为 `~/.agents/.skill-lock.json`；仓库副本通过 `use sync backup` 更新。
- `src/cli.js` 会去除参数中的 `--`，解析同时接受带或不带 `--` 的形式。

## 分支

- **Bootstrap.** 修改 `install.sh` 或 `install.ps1` 时，阅读 `.serena/memories/install-bootstrap-constraints.md`。仓库落地前脚本须自包含。新增 profile id 时，同时修改引导脚本、`manifests/common.json` 的 `profiles`、以及平台 manifest 的 `profileArtifacts`。
- **install.ps1 失败路径.** 阅读 `.serena/memories/script-error-handling.md`。在 `irm | iex` 下失败时结束脚本并保持当前会话。
- **SVG.** 修改 `assets/*.svg` 时，阅读 `.serena/svg-specs.md`。
- **抽象.** 抽取公共模块或新增 helper 层时，阅读 `.serena/memories/avoid-over-abstraction.md`。对齐现有文件；注释只写核心行为。

`.serena/memories/` 与代码冲突时，以代码和测试为准。

## 生成与部署

带 `BEGIN/END GENERATED` 的块、`configs/macos/brew/mirrors.tsv`、`Brewfile.lite`、`backup.lite.json`、`configs/windows/winget/backup.json` 由命令写出。修改这些文件时，使用对应命令重新生成。

- 修改 GitHub 加速或 README 安装段：`use generate github-accel`
- 修改 Homebrew 镜像目录：`use generate brew-mirror`
- 刷新已装软件清单：`use backup`

`use generate` 仅更新仓库。`configs/common/github-accel.zsh` 同步到本机使用 `use sync restore`。Homebrew / Scoop helper 与 `mirrors.tsv` 部署使用 `use pm`；`use sync` 发现 runtime 过期时会提示重新执行 `use pm`。

`use backup` 会导出当前机器已装软件，并生成 lite 清单。Windows 还会按 `configs/windows/winget/backup.json` 里已记录的包刷新该文件。修改 `brewLiteItems` 或 `scoopLiteApps` 后，在对应平台执行 `use backup`。

## Sync

清单位于各 manifest 的 `sync.toRepo`。每项用 `backupDir` 指定 `~/.backup` 下的功能目录。`restoreOnly` 仅恢复到本机；`lite: false` 在 lite restore 时跳过；`defaultSelected: false` 默认不勾选。restore 覆盖本地文件前写入 `~/.backup/<功能目录>/`，备份失败则停止。同一文件只保留最近 3 份，目录备份只保留 1 份，目录备份名带日期。`replaces` 列出 restore 后要备份并删除的旧本机路径。`use sync --dry-run` 只打印计划。`use sync recover` 从 `~/.backup` 选一个文件写回对应本机路径，一次只恢复一个。目录备份会列出其中的文件。

无 TTY 时传入参数执行，例如 `use sync backup`、`use init -- lite`、`use pm -- ustc`、`use generate all`。全选默认同步项使用 `SYNC_SELECT_ALL=1`。

`use repo-update` 在跟踪文件有未提交改动时拒绝 `reset --hard`。

## 环境

日常命令使用 `use`。仓库检查与格式化使用 `vpr test` 与 `vpr fmt`。
