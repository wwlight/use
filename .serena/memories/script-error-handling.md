# 错误处理约定

改退出策略或做 review 时，先确认调用约定：是否在 `irm | iex` 下、是否由 `-File` 执行、原生命令是否只反映在退出码里。再改实现。

## Review

1. 先还原现有写法的原因：管道、`$()`、`irm | iex`、软失败。
2. 对齐 `error()` / `exit` 时，同时对齐调用约定。
3. 改完后核对：失败时用户看到什么、当前会话是否还在、父流程会否报成功。

## 当前实现

### `install.ps1`

`irm | iex` 在当前 PowerShell 会话中执行。

- `Write-ErrorAndExit` 打印后 `throw 'USE_FATAL'`。
- 顶层 catch 进入 `Complete-UseFatal`：存在 `$PSCommandPath` 时 `exit 1`，否则只结束脚本并保留退出码。
- 用户取消走 `USE_CANCELED`，同样区分 `-File` 与 iex。
- `Invoke-UseCli` 检查 `$LASTEXITCODE`；`130` 视为取消，非 0 视为失败。

保持上述分支。引导路径在 iex 下结束脚本并保持当前会话。

### `runtime/scoop/bootstrap/utils.ps1`

`Write-ErrorAndExit` 使用 `exit 1`。这些脚本由 `vpr pm` 以 `-File` 调用，与 `install.ps1` 的 iex 约定分开。

Scoop 安装失败、安装后仍找不到 `scoop` 时，走硬失败。见 `runtime/scoop/bootstrap/entry.ps1`。

### `src/core/copy.js` 与 `src/sync/engine.js`

- `copyFileDataOnly` 在源缺失或复制失败时抛错。
- restore 覆盖前的单文件 backup 失败时 warn 并继续。
- 同步复制失败按硬失败处理。

### `src/lib/tty-term.js`

交互探测走 controlling TTY：Unix 用 `/dev/tty`，Windows 在允许时用 `CONIN$` / `CONOUT$`。Cursor / VS Code ConPTY 下不走 `CONIN$`。管道安装时 stdin 可能不是 TTY，菜单仍可通过上述设备打开。

### `src/sync/direction.js` 与 `src/commands/sync.js`

方向选择在 Node 菜单中完成。无 TTY 时要求传入 `backup` / `restore`。取消退出码为 `130`。

### `src/core/git.js` 与 `src/commands/windows-extras.js`

- `git clone` / `fetch` 通过 `runGitAsync` 看结果，失败抛错。
- `vpr clink`：Scoop 安装失败硬失败；注册脚本或启用 autorun 失败时 warn。
- `vpr git-extras`：安装命令失败时 warn；最后用 `git extras --help` 校验，失败则抛错。

### `src/core/log.js`

进度与结果写到 stderr。`handleFatalError` 默认只打印消息；`USE_DEBUG=1` 时打印堆栈。

## Review 时拒绝的改法

1. 统一成同一种 `error()` / `Write-ErrorAndExit`，但不核对 iex 与 `-File`。
2. 去掉 `install.ps1` 的 throw/catch，改为无条件 `exit`。
3. 用 try/catch 包裹原生命令，却不检查退出码。
4. 为对齐 Unix `set -e`，在 iex 引导脚本里直接 `exit`。
