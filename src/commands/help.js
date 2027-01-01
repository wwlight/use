import { detectPlatform } from '../core/platform.js';
import { loadManifest } from '../core/manifest.js';

function pmChoiceIds(windows) {
  if (windows) {
    const ids = (loadManifest('common').githubAccel?.mirrors ?? []).map((item) => item.id);
    return [...ids, 'official'].join('|');
  }
  return Object.keys(loadManifest('macos').brewMirrors ?? {}).join('|');
}

export function printHelp() {
  const platform = detectPlatform();
  const windows = platform === 'windows';
  const pmUsage = `use pm [-- ${pmChoiceIds(windows)}]`;
  const pmDesc = windows ? '安装 Scoop 并选择镜像' : '安装 Homebrew 并选择镜像';
  const windowsCommands = windows
    ? `  zsh                  向 Git Bash 安装 zsh
  git-extras           安装 git-extras
  clink                安装 Clink
`
    : '';
  const upgradeUsage = windows ? '  use upgrade [-- scoop|winget]\n' : '';
  const text = `
use — 管理个人开发环境

用法：
  ${pmUsage}
  use init [-- lite|full]
${upgradeUsage}  use sync [backup|restore|recover] [--dry-run]
  use zsh-plugin [--update|--no-update]
  use generate [all|github-accel|brew-mirror]
  use repo-update [dir]
  use help

命令：
  register             把 use 注册到 PATH，并绑到当前检出
  help                 显示此帮助
  doctor               检查 Node、包管理器、CLI 映射与生成物
  pm                   ${pmDesc}
  init                 安装软件、插件和配置
  backup               备份已装软件到仓库
  upgrade              更新已装软件并清理缓存
  setup                从仓库恢复完整软件清单
  sync                 同步配置
${windowsCommands}  zsh-plugin           安装或更新 zsh 插件
  zsh-tools            重置 zsh 工具初始化缓存
  skills               按锁文件清理全局 skill
  generate             重新生成清单派生文件
  repo-update          将干净检出重置为 origin/main

选项：
  --dry-run            只打印同步计划
  --update             更新已安装的 zsh 插件
  --no-update          只安装缺失的 zsh 插件
  -h, --help           显示帮助
`.trim();
  console.log(text);
}
