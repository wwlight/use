import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { error, note, success, warn } from '../core/log.js';
import { checkoutHasTrackedChanges } from '../core/git.js';
import { expandPath, formatLocalDisplay, homeDir, projectRoot } from '../core/paths.js';
import { brewMirrorConfigFile, findBrewBinary, staleBrewRuntimeFiles } from '../pm/brew/mirror.js';
import { staleScoopRuntimeFiles } from '../pm/scoop/deploy.js';
import { mirrorIdByPrefix, readActiveScoopMirrorPrefix } from '../pm/scoop/mirror.js';
import { checkGithubAccelGenerated } from '../generate/github-accel.js';
import { checkBrewMirrorGenerated } from '../generate/brew-mirror.js';
import { readSkillLock, skillLockLocal } from './skills.js';

function commandPath(name) {
  const result = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
    encoding: 'utf8',
    shell: false,
  });
  return (result.stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
}

function binDir() {
  return process.env.USE_BIN_DIR?.trim()
    ? path.resolve(process.env.USE_BIN_DIR.trim())
    : path.join(homeDir(), '.local', 'bin');
}

function cliTarget() {
  return path.join(binDir(), process.platform === 'win32' ? 'use.cmd' : 'use');
}

function pathHasBinDir() {
  const want = path.resolve(binDir());
  return (process.env.PATH || '')
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .some((entry) => {
      try {
        return path.resolve(entry) === want;
      } catch {
        return false;
      }
    });
}

function cliMapped(root) {
  const target = cliTarget();
  const source = path.join(root, 'bin', 'use.js');
  if (!fs.existsSync(target)) return { ok: false, detail: `${formatLocalDisplay(target)} 不存在` };
  if (process.platform === 'win32') {
    const text = fs.readFileSync(target, 'utf8');
    return text.includes(source)
      ? { ok: true, detail: formatLocalDisplay(target) }
      : { ok: false, detail: `${formatLocalDisplay(target)} 未指向当前检出` };
  }
  try {
    const real = fs.realpathSync(target);
    return real === fs.realpathSync(source)
      ? { ok: true, detail: formatLocalDisplay(target) }
      : { ok: false, detail: `${formatLocalDisplay(target)} -> ${real}` };
  } catch {
    return { ok: false, detail: `${formatLocalDisplay(target)} 无法解析` };
  }
}

function brewMirrorId() {
  const file = brewMirrorConfigFile();
  if (!fs.existsSync(file)) return '';
  const match = fs.readFileSync(file, 'utf8').match(/^export USE_HOMEBREW_MIRROR=(.+)$/m);
  return match ? match[1].trim() : '';
}

export function runDoctorCommand(platform) {
  const root = projectRoot();
  let failed = 0;
  const fail = (message) => {
    error(message);
    failed += 1;
  };

  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) note(`Node ${process.version}`);
  else fail(`Node ${process.version}，需要 >= 18`);

  if (platform) note(`平台 ${platform}`);
  else warn(`平台 ${process.platform}：跳过包管理器与 runtime 检查`);

  note(`仓库 ${formatLocalDisplay(root)}`);

  if (checkoutHasTrackedChanges(root)) warn('仓库有未提交改动；repo-update 会拒绝 hard reset');
  else note('仓库工作区干净');

  if (platform === 'macos') {
    const brew = findBrewBinary();
    if (brew) note(`Homebrew ${brew}`);
    else fail('未找到 Homebrew，可执行 use pm');
    const mirror = brewMirrorId();
    if (mirror) note(`Homebrew 镜像 ${mirror}`);
    else warn('未找到 Homebrew 镜像配置，可执行 use pm');
  } else if (platform === 'windows') {
    const scoop = commandPath('scoop');
    if (scoop) note(`Scoop ${scoop}`);
    else fail('未找到 Scoop，可执行 use pm');
    const prefix = readActiveScoopMirrorPrefix();
    note(`Scoop 镜像 ${mirrorIdByPrefix(prefix) || prefix || 'official'}`);
  }

  const mapped = cliMapped(root);
  if (mapped.ok) note(`use 命令 ${mapped.detail}`);
  else fail(`use 命令未就绪：${mapped.detail}。可执行 use register`);

  if (pathHasBinDir()) note(`PATH 含 ${formatLocalDisplay(binDir())}`);
  else warn(`PATH 未含 ${formatLocalDisplay(binDir())}`);

  if (platform === 'macos' || platform === 'windows') {
    const stale = platform === 'macos' ? staleBrewRuntimeFiles(root) : staleScoopRuntimeFiles(root);
    if (stale.length === 0) note('runtime helper 已是当前仓库版本');
    else warn(`${stale.length} 个 runtime helper 过期，可执行 use pm`);
  }

  try {
    readSkillLock(expandPath(skillLockLocal()));
    note(`skill 锁 ${skillLockLocal()}`);
  } catch (err) {
    warn(err.message);
  }

  try {
    const accel = checkGithubAccelGenerated(root);
    if (accel.ok) note('GitHub 加速生成物是当前的');
    else warn(accel.reason);
  } catch (err) {
    warn(err.message);
  }

  if (platform === 'macos') {
    try {
      const mirrors = checkBrewMirrorGenerated(root);
      if (mirrors.ok) note('Homebrew 镜像目录是当前的');
      else warn(mirrors.reason);
    } catch (err) {
      warn(err.message);
    }
  }

  if (failed > 0) {
    error(`doctor 发现 ${failed} 项必须处理的问题`);
    return 1;
  }
  success('doctor 完成');
  return 0;
}
