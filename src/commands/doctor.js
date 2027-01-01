import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { error, success, warn } from '../core/log.js';
import { checkoutHasTrackedChanges } from '../core/git.js';
import { expandPath, formatLocalDisplay, homeDir, projectRoot } from '../core/paths.js';
import { brewMirrorConfigFile, findBrewBinary, staleBrewRuntimeFiles } from '../pm/brew/mirror.js';
import { staleScoopRuntimeFiles } from '../pm/scoop/deploy.js';
import { mirrorIdByPrefix, readActiveScoopMirrorPrefix } from '../pm/scoop/mirror.js';
import { checkGithubAccelGenerated } from '../generate/github-accel.js';
import { checkBrewMirrorGenerated } from '../generate/brew-mirror.js';
import { loadManifest } from '../core/manifest.js';
import { readSkillLock, skillLockLocal } from './skills.js';
import { wingetBackupPackages } from './backup.js';
import { readSyncItems } from '../sync/pairs.js';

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
    if (!text.includes(source)) {
      return { ok: false, detail: `${formatLocalDisplay(target)} 未指向当前检出` };
    }
    const shTarget = path.join(binDir(), 'use');
    if (!fs.existsSync(shTarget)) {
      return { ok: false, detail: `${formatLocalDisplay(shTarget)} 不存在` };
    }
    const shText = fs.readFileSync(shTarget, 'utf8');
    const entry = source.replace(/\\/g, '/');
    return shText.includes(entry) || shText.includes(source)
      ? { ok: true, detail: formatLocalDisplay(target) }
      : { ok: false, detail: `${formatLocalDisplay(shTarget)} 未指向当前检出` };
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

export function staleRestoreLocals(items, root) {
  const stale = [];
  for (const item of items) {
    if (item.directory || item.defaultSelected === false) continue;
    const localAbs = expandPath(item.local);
    const repoAbs = path.join(root, item.repo);
    if (!fs.existsSync(repoAbs)) continue;
    try {
      if (!fs.existsSync(localAbs) || !fs.readFileSync(repoAbs).equals(fs.readFileSync(localAbs))) {
        stale.push(formatLocalDisplay(localAbs));
      }
    } catch {
      stale.push(formatLocalDisplay(localAbs));
    }
  }
  return stale;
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
  const ok = (message) => success(message);

  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) ok(`Node ${process.version}`);
  else fail(`Node ${process.version}，需要 >= 18`);

  if (platform) ok(`系统 ${platform}`);
  else warn(`系统 ${process.platform}：跳过包管理器与运行时检查`);

  ok(`仓库 ${formatLocalDisplay(root)}`);

  try {
    if (checkoutHasTrackedChanges(root)) warn('检出有未提交改动；repo-update 将拒绝 hard reset');
    else ok('检出干净');
  } catch (err) {
    fail(err.message);
  }

  if (platform === 'macos') {
    const brew = findBrewBinary();
    if (brew) ok(`Homebrew ${brew}`);
    else fail('未找到 Homebrew；请执行 use pm');
    const mirror = brewMirrorId();
    if (mirror) ok(`Homebrew 镜像 ${mirror}`);
    else warn('未找到 Homebrew 镜像配置；请执行 use pm');
  } else if (platform === 'windows') {
    const scoop = commandPath('scoop');
    if (scoop) {
      ok(`Scoop ${scoop}`);
      const prefix = readActiveScoopMirrorPrefix();
      ok(`Scoop 镜像 ${mirrorIdByPrefix(prefix) || prefix || 'official'}`);
    } else fail('未找到 Scoop；请执行 use pm');
    const winget = commandPath('winget');
    if (winget) ok(`winget ${winget}`);
    else fail('未找到 winget');
    try {
      const win = loadManifest('windows');
      if (!win.wingetBackup) throw new Error('windows manifest is missing wingetBackup');
      const backupPath = path.join(root, win.wingetBackup);
      if (!fs.existsSync(backupPath)) {
        throw new Error(`winget backup file not found: ${win.wingetBackup}`);
      }
      const apps = wingetBackupPackages(JSON.parse(fs.readFileSync(backupPath, 'utf8')));
      ok(`winget 清单 ${apps.length} 个软件`);
    } catch (err) {
      fail(err.message);
    }
  }

  const mapped = cliMapped(root);
  if (mapped.ok) ok(`use 命令 ${mapped.detail}`);
  else fail(`use 命令未就绪：${mapped.detail}。请执行 use register`);

  if (pathHasBinDir()) ok(`PATH 包含 ${formatLocalDisplay(binDir())}`);
  else warn(`PATH 不包含 ${formatLocalDisplay(binDir())}`);

  if (platform === 'macos' || platform === 'windows') {
    const stale = platform === 'macos' ? staleBrewRuntimeFiles(root) : staleScoopRuntimeFiles(root);
    if (stale.length === 0) ok('运行时 helper 与当前仓库一致');
    else warn(`${stale.length} 个运行时 helper 已过期；请执行 use pm`);

    const staleConfigs = staleRestoreLocals(
      readSyncItems(platform, '2', undefined, { defaultsOnly: true }),
      root,
    );
    if (staleConfigs.length === 0) ok('同步配置与仓库一致');
    else fail(`${staleConfigs.length} 个配置与仓库不一致；请执行 use sync restore`);
  }

  try {
    readSkillLock(expandPath(skillLockLocal()));
    ok(`Skill 锁 ${skillLockLocal()}`);
  } catch (err) {
    warn(err.message);
  }

  try {
    const accel = checkGithubAccelGenerated(root);
    if (accel.ok) ok('GitHub 加速文件已是最新');
    else warn(accel.reason);
  } catch (err) {
    warn(err.message);
  }

  if (platform === 'macos') {
    try {
      const mirrors = checkBrewMirrorGenerated(root);
      if (mirrors.ok) ok('Homebrew 镜像目录已是最新');
      else warn(mirrors.reason);
    } catch (err) {
      warn(err.message);
    }
  }

  if (failed > 0) {
    error(`doctor 发现 ${failed} 个必须修复的问题`);
    return 1;
  }
  success('doctor 完成');
  return 0;
}
