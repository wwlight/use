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
  const windowsUsage = windows
    ? `
  use zsh
  use git-extras
  use clink`
    : '';
  const windowsCommands = windows
    ? `
  zsh                  向 Git Bash 安装 zsh
  git-extras           安装 git-extras
  clink                安装 Clink`
    : '';
  const text = `
use — 管理个人开发环境

用法：
  ${pmUsage}
  use init [-- lite|full]
  use backup
  use setup
  use sync [backup|restore] [--dry-run]
  use zsh-plugin [--update|--no-update]
  use zsh-tools
  use skills
  use git-setup
  use generate [all|github-accel|brew-mirror]
  use repo-update [dir]
  use register
  use doctor${windowsUsage}
  use help

命令：
  pm                   ${pmDesc}
  init                 安装软件、插件、配置和 Git
  backup               备份已装软件到仓库
  setup                从仓库恢复完整软件清单
  sync                 同步配置；先打印计划。backup 写入仓库，restore 写回本机
  zsh-plugin           安装或更新 zsh 插件
  zsh-tools            重置 zsh 工具初始化缓存
  skills               按锁文件清理全局 skill
  git-setup            写入全局 Git 配置
  generate             重新生成清单派生文件
  repo-update          将干净检出重置为 origin/main
  register             把 use 注册到 PATH，并绑到当前检出
  doctor               检查 Node、包管理器、CLI 映射与生成物${windowsCommands}
  help                 显示此帮助

选项：
  --dry-run            只打印同步计划
  --update             更新已安装的 zsh 插件
  --no-update          只安装缺失的 zsh 插件
  -h, --help           显示帮助
`.trim();
  console.log(text);
}
