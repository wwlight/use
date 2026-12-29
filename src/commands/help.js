import { detectPlatform } from '../core/platform.js';

export function printHelp() {
  const platform = detectPlatform();
  const windows = platform === 'windows';
  const pmUsage = windows
    ? 'use pm [-- ghproxy|ghproxy-net|official]'
    : 'use pm [-- ustc|tuna|official]';
  const pmDesc = windows ? '安装 Scoop，交互选镜像' : '安装 Homebrew，交互选镜像';
  const windowsUsage = windows
    ? `
  use zsh
  use git-extras
  use clink`
    : '';
  const windowsCommands = windows
    ? `
  zsh            安装 Git Bash 的 zsh
  git-extras     安装 git-extras
  clink          安装 Clink`
    : '';
  const text = `
use — 管理个人开发环境

用法：
  ${pmUsage}
  use init [-- lite|full]
  use backup
  use setup
  use sync [backup|restore] [--dry-run]
  use zsh-plugin
  use skills
  use git-setup
  use generate [all|github-accel|brew-mirror]
  use repo-update [dir]
  use register
  use doctor${windowsUsage}
  use help

命令：
  pm             ${pmDesc}
  init           初始化：软件、插件、配置、Git
  backup         备份已装软件到仓库
  setup          从仓库恢复完整软件清单
  sync           同步配置；先列出计划。backup 写入仓库，restore 写回本机
  zsh-plugin     安装或更新 zsh 插件
  skills         按锁文件整理全局 skills
  git-setup      写入 Git 全局配置
  generate       按 manifests 重新生成派生文件
  repo-update    工作区干净时把检出重置为 origin/main
  register       把 use 注册到 PATH，并绑到当前检出
  doctor         检查 Node、包管理器、CLI 映射与生成物${windowsCommands}
  help           显示帮助
`.trim();
  console.log(text);
}
