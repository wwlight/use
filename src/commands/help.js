import { detectPlatform } from '../core/platform.js';

export function printHelp() {
  const platform = detectPlatform();
  const windows = platform === 'windows';
  const pmUsage = windows
    ? 'use pm [-- ghproxy|ghproxy-net|official]'
    : 'use pm [-- ustc|tuna|official]';
  const pmDesc = windows
    ? 'Install Scoop and choose a mirror'
    : 'Install Homebrew and choose a mirror';
  const windowsUsage = windows
    ? `
  use zsh
  use git-extras
  use clink`
    : '';
  const windowsCommands = windows
    ? `
  zsh            Install zsh into Git Bash
  git-extras     Install git-extras
  clink          Install Clink`
    : '';
  const text = `
use — manage a personal development environment

Usage:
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

Commands:
  pm             ${pmDesc}
  init           Install packages, plugins, config, and Git
  backup         Back up installed packages to the repository
  setup          Restore the full package list from the repository
  sync           Sync config; print a plan first. backup writes the repo, restore writes local files
  zsh-plugin     Install or update zsh plugins
  skills         Prune global skills to the lock file
  git-setup      Write global Git config
  generate       Regenerate files derived from the manifests
  repo-update    Reset a clean checkout to origin/main
  register       Install use on PATH and bind it to this checkout
  doctor         Check Node, package manager, CLI mapping, and generated files${windowsCommands}
  help           Show this help
`.trim();
  console.log(text);
}
