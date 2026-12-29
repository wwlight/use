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
  if (!fs.existsSync(target))
    return { ok: false, detail: `${formatLocalDisplay(target)} is missing` };
  if (process.platform === 'win32') {
    const text = fs.readFileSync(target, 'utf8');
    if (!text.includes(source)) {
      return { ok: false, detail: `${formatLocalDisplay(target)} does not point at this checkout` };
    }
    const shTarget = path.join(binDir(), 'use');
    if (!fs.existsSync(shTarget)) {
      return { ok: false, detail: `${formatLocalDisplay(shTarget)} is missing` };
    }
    const shText = fs.readFileSync(shTarget, 'utf8');
    const entry = source.replace(/\\/g, '/');
    return shText.includes(entry) || shText.includes(source)
      ? { ok: true, detail: formatLocalDisplay(target) }
      : { ok: false, detail: `${formatLocalDisplay(shTarget)} does not point at this checkout` };
  }
  try {
    const real = fs.realpathSync(target);
    return real === fs.realpathSync(source)
      ? { ok: true, detail: formatLocalDisplay(target) }
      : { ok: false, detail: `${formatLocalDisplay(target)} -> ${real}` };
  } catch {
    return { ok: false, detail: `${formatLocalDisplay(target)} could not be resolved` };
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
  const ok = (message) => success(message);

  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) ok(`Node ${process.version}`);
  else fail(`Node ${process.version}; need >= 18`);

  if (platform) ok(`Platform ${platform}`);
  else warn(`Platform ${process.platform}: skipping package manager and runtime checks`);

  ok(`Repository ${formatLocalDisplay(root)}`);

  try {
    if (checkoutHasTrackedChanges(root))
      warn('Checkout has uncommitted changes; repo-update will refuse a hard reset');
    else ok('Checkout is clean');
  } catch (err) {
    fail(err.message);
  }

  if (platform === 'macos') {
    const brew = findBrewBinary();
    if (brew) ok(`Homebrew ${brew}`);
    else fail('Homebrew not found; run use pm');
    const mirror = brewMirrorId();
    if (mirror) ok(`Homebrew mirror ${mirror}`);
    else warn('Homebrew mirror config not found; run use pm');
  } else if (platform === 'windows') {
    const scoop = commandPath('scoop');
    if (scoop) {
      ok(`Scoop ${scoop}`);
      const prefix = readActiveScoopMirrorPrefix();
      ok(`Scoop mirror ${mirrorIdByPrefix(prefix) || prefix || 'official'}`);
    } else fail('Scoop not found; run use pm');
  }

  const mapped = cliMapped(root);
  if (mapped.ok) ok(`use command ${mapped.detail}`);
  else fail(`use command is not ready: ${mapped.detail}. Run use register`);

  if (pathHasBinDir()) ok(`PATH includes ${formatLocalDisplay(binDir())}`);
  else warn(`PATH does not include ${formatLocalDisplay(binDir())}`);

  if (platform === 'macos' || platform === 'windows') {
    const stale = platform === 'macos' ? staleBrewRuntimeFiles(root) : staleScoopRuntimeFiles(root);
    if (stale.length === 0) ok('Runtime helpers match this repository');
    else warn(`${stale.length} runtime helper(s) are stale; run use pm`);
  }

  try {
    readSkillLock(expandPath(skillLockLocal()));
    ok(`Skill lock ${skillLockLocal()}`);
  } catch (err) {
    warn(err.message);
  }

  try {
    const accel = checkGithubAccelGenerated(root);
    if (accel.ok) ok('GitHub acceleration files are current');
    else warn(accel.reason);
  } catch (err) {
    warn(err.message);
  }

  if (platform === 'macos') {
    try {
      const mirrors = checkBrewMirrorGenerated(root);
      if (mirrors.ok) ok('Homebrew mirror catalog is current');
      else warn(mirrors.reason);
    } catch (err) {
      warn(err.message);
    }
  }

  if (failed > 0) {
    error(`doctor found ${failed} problem(s) that must be fixed`);
    return 1;
  }
  success('doctor complete');
  return 0;
}
