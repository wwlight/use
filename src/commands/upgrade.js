import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripDashArgs } from '../core/args.js';
import { buildShellCommandLine, exitStatus } from '../core/exec.js';
import { error, note, skip, step, success, warn } from '../core/log.js';
import { loadManifest, pathVarsForWindows } from '../core/manifest.js';
import { projectRoot, scoopConfigDir } from '../core/paths.js';
import { runWithSpinner } from '../core/spinner.js';
import { captureBrew, runBrew } from '../pm/brew/index.js';
import { wingetBackupPackages } from './backup.js';

/** winget returns this when the installed package is already current. */
export const WINGET_UPDATE_NOT_APPLICABLE = 0x8a15002b;
/** winget list returns this when no installed package matches. */
export const WINGET_LIST_NOT_FOUND = 20;

/** True installed, false missing, null if the list query failed. */
export function wingetListInstalled(status) {
  if (status === 0) return true;
  if (status >>> 0 === WINGET_LIST_NOT_FOUND) return false;
  return null;
}

export function wingetUpgradeSucceeded(status) {
  if (status === 0) return true;
  return status >>> 0 === WINGET_UPDATE_NOT_APPLICABLE;
}

/** Match a package id as its own token in `winget list` output. */
export function wingetListContainsId(output, id) {
  return String(output ?? '')
    .split(/\s+/)
    .includes(id);
}

/** Read the product name from `winget list --details` (`Name [id]`). */
export function wingetDetailsPackageName(output, id) {
  const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(output ?? '').match(new RegExp(`^(.+) \\[${escaped}\\]\\s*$`, 'm'));
  return match ? match[1].trim() : '';
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function commandAvailable(name) {
  const found = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], {
    encoding: 'utf8',
    shell: false,
  });
  return (found.status ?? 1) === 0;
}

function spawnCapture(command, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      windowsHide: true,
      shell: Boolean(opts.shell),
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      resolve({ status: 127, stdout, stderr: String(err.message), error: err });
    });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

async function runScoopCapture(args) {
  if (process.platform !== 'win32') {
    return spawnCapture('scoop', args);
  }
  const wrapper = path.join(scoopConfigDir(), 'scoop.ps1');
  if (fs.existsSync(wrapper)) {
    // Load the helper so `scoop update` stops and restarts managed services.
    const script = `. ${psQuote(wrapper)}; scoop ${args.map(psQuote).join(' ')}; if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }`;
    const pwshArgs = ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-Command', script];
    const result = await spawnCapture('pwsh', pwshArgs);
    if (result.error?.code === 'ENOENT') return spawnCapture('powershell.exe', pwshArgs);
    return result;
  }
  return spawnCapture(buildShellCommandLine('scoop', args), [], { shell: true });
}

function writeCommandOutput(result) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

function commandOutput(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

/** Read installed Scoop apps from `scoop export` JSON. */
export function parseScoopExport(output) {
  const text = String(output ?? '')
    .replace(/^\uFEFF/, '')
    .trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  let data;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const rows = Array.isArray(data?.apps) ? data.apps : data?.apps ? [data.apps] : null;
  if (!rows) return null;
  return rows
    .map((app) => ({
      name: String(app?.Name ?? '').trim(),
      version: String(app?.Version ?? '').trim(),
      held: /Held package/i.test(String(app?.Info ?? '')),
    }))
    .filter((app) => app.name);
}

async function scoopInstalledApps() {
  return parseScoopExport(commandOutput(await runScoopCapture(['export'])));
}

function reportScoopUpdates(before, after) {
  const previous = new Map(before.map((app) => [app.name, app]));
  const updated = [];
  const held = [];
  for (const app of after) {
    if (app.held) {
      held.push(app.name);
      continue;
    }
    const old = previous.get(app.name);
    if (!old || old.version !== app.version) updated.push(app.name);
  }
  for (const name of updated) success(`Updated ${name}`);
  const heldNote = held.length > 0 ? `; ${held.join(', ')} held` : '';
  skip(
    updated.length > 0
      ? `Other Scoop apps are already current${heldNote}`
      : `Scoop apps are already current${heldNote}`,
  );
}

function stripAnsi(text) {
  return String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
}

export function brewCleanupRemoved(output) {
  return /(?:Removing: |Pruning |Autoremoving |This operation has freed )/.test(stripAnsi(output));
}

// shortcut: scoop --cache deletes are silent, cache-only cleanup still prints ○; parse cache dir later if needed
export function scoopCleanupRemoved(output) {
  return /(?:^|\n)Removing /.test(stripAnsi(output));
}

function reportScoopCleanup(result) {
  const output = commandOutput(result);
  for (const line of output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)) {
    if (!/^Everything is shiny now!?$/i.test(line)) note(line);
  }
  if (scoopCleanupRemoved(output)) success('Everything is shiny now!');
  else skip('Everything is shiny now!');
}

function wingetIdArgs(id, source) {
  return ['--id', id, '--exact', '--source', source];
}

function runWingetUpgrade(id, source) {
  return spawnCapture('winget', [
    'upgrade',
    ...wingetIdArgs(id, source),
    '--accept-source-agreements',
    '--accept-package-agreements',
    '--disable-interactivity',
  ]);
}

async function wingetPackageInfo(id, source) {
  const result = await spawnCapture('winget', [
    'list',
    ...wingetIdArgs(id, source),
    '--details',
    '--accept-source-agreements',
    '--disable-interactivity',
  ]);
  const output = commandOutput(result);
  return {
    installed: wingetListInstalled(result.status ?? 1),
    label: wingetDetailsPackageName(output, id) || id,
  };
}

/** Whether winget still reports an upgrade; null if the list query failed. */
async function wingetStillOutdated(id, source) {
  const result = await spawnCapture('winget', [
    'list',
    ...wingetIdArgs(id, source),
    '--upgrade-available',
    '--accept-source-agreements',
    '--disable-interactivity',
  ]);
  if ((result.status ?? 1) !== 0) return null;
  return wingetListContainsId(commandOutput(result), id);
}

function clearWingetTemp() {
  const dir = path.join(os.tmpdir(), 'WinGet');
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

function recordFailure(failures, label, status) {
  failures.push(label);
  error(`${label} failed (${status})`);
}

/** Resolve Windows upgrade targets; default is Scoop and winget. */
export function resolveUpgradeTargets(platform, args = []) {
  const clean = stripDashArgs(args).map((arg) => (arg.startsWith('--') ? arg.slice(2) : arg));
  if (platform === 'macos') {
    if (clean.length > 0) throw new Error(`Unknown argument: ${clean[0]}`);
    return { scoop: false, winget: false };
  }
  if (clean.length === 0) return { scoop: true, winget: true };
  if (clean.length > 1) throw new Error(`Unknown argument: ${clean[1]}`);
  if (clean[0] === 'scoop') return { scoop: true, winget: false };
  if (clean[0] === 'winget') return { scoop: false, winget: true };
  throw new Error(`Unknown argument: ${clean[0]} (supported: scoop, winget)`);
}

async function upgradeWindows(failures, targets) {
  const win = loadManifest('windows');
  const { scoopDir } = pathVarsForWindows(win);
  process.env.SCOOP = process.env.SCOOP || scoopDir;

  if (targets.scoop) {
    if (!commandAvailable('scoop')) {
      recordFailure(failures, 'scoop', 127);
    } else {
      const scoopResult = await runWithSpinner(
        'Updating Scoop apps...',
        async () => {
          const before = await scoopInstalledApps();
          const scoopApps = await runScoopCapture(['update', '--all']);
          const after = (scoopApps.status ?? 1) === 0 ? await scoopInstalledApps() : null;
          return { before, scoopApps, after };
        },
        { step: true },
      );
      if ((scoopResult.scoopApps.status ?? 1) !== 0) {
        writeCommandOutput(scoopResult.scoopApps);
        recordFailure(failures, 'scoop update --all', scoopResult.scoopApps.status ?? 1);
      } else if (!scoopResult.before || !scoopResult.after) {
        failures.push('scoop update --all');
        error('scoop update --all could not be verified');
      } else {
        reportScoopUpdates(scoopResult.before, scoopResult.after);
      }
    }
  }

  if (targets.winget) {
    if (!commandAvailable('winget')) {
      recordFailure(failures, 'winget', 127);
    } else {
      if (!win.wingetBackup) throw new Error('windows manifest is missing wingetBackup');
      const backupPath = path.join(projectRoot(), win.wingetBackup);
      if (!fs.existsSync(backupPath)) {
        throw new Error(`winget backup file not found: ${win.wingetBackup}`);
      }
      const apps = wingetBackupPackages(JSON.parse(fs.readFileSync(backupPath, 'utf8')));
      const wingetResult = await runWithSpinner(
        'Updating Winget apps...',
        async () => {
          const updated = [];
          const problems = [];
          let wingetCurrent = 0;
          const unverified = (label) =>
            problems.push({ label, message: `${label} upgrade could not be verified` });
          for (const app of apps) {
            const info = await wingetPackageInfo(app.id, app.source);
            const label = info.label;
            if (info.installed === false) {
              problems.push({
                label,
                message: `${label} is not installed; run use setup or use init -- full`,
              });
              continue;
            }
            if (info.installed === null) {
              unverified(label);
              continue;
            }
            const outdated = await wingetStillOutdated(app.id, app.source);
            if (outdated === false) {
              wingetCurrent += 1;
              continue;
            }
            if (outdated === null) {
              unverified(label);
              continue;
            }
            const result = await runWingetUpgrade(app.id, app.source);
            const status = result.status ?? 1;
            if (status !== 0 && wingetUpgradeSucceeded(status)) {
              wingetCurrent += 1;
              continue;
            }
            if (status !== 0) {
              problems.push({ label, status, result });
              continue;
            }
            const stillOutdated = await wingetStillOutdated(app.id, app.source);
            if (stillOutdated === false) updated.push(label);
            else if (stillOutdated === true) {
              problems.push({ label, message: `${label} is still outdated` });
            } else unverified(label);
          }
          return { updated, problems, wingetCurrent };
        },
        { step: true },
      );
      for (const label of wingetResult.updated) success(`Updated ${label}`);
      for (const problem of wingetResult.problems) {
        if (problem.result) {
          writeCommandOutput(problem.result);
          recordFailure(failures, problem.label, problem.status);
        } else {
          failures.push(problem.label);
          error(problem.message);
        }
      }
      if (wingetResult.wingetCurrent > 0) {
        skip(
          wingetResult.updated.length > 0
            ? 'Other Winget apps are already current'
            : 'Winget apps are already current',
        );
      }
    }
  }

  if (targets.scoop || targets.winget) {
    const cleanupResult = await runWithSpinner(
      'Cleaning caches...',
      async () => {
        const scoopCleanup =
          targets.scoop && commandAvailable('scoop')
            ? await runScoopCapture(['cleanup', '--all', '--cache'])
            : null;
        let wingetCacheError = null;
        if (targets.winget && commandAvailable('winget')) {
          try {
            clearWingetTemp();
          } catch (err) {
            wingetCacheError = err;
          }
        }
        return { scoopCleanup, wingetCacheError };
      },
      { step: true },
    );
    if (cleanupResult.scoopCleanup) {
      if ((cleanupResult.scoopCleanup.status ?? 1) !== 0) {
        writeCommandOutput(cleanupResult.scoopCleanup);
        recordFailure(failures, 'scoop cleanup', cleanupResult.scoopCleanup.status ?? 1);
      } else {
        reportScoopCleanup(cleanupResult.scoopCleanup);
      }
    }
    if (cleanupResult.wingetCacheError) {
      recordFailure(failures, 'winget cache', cleanupResult.wingetCacheError.message);
    }
  }
}

function upgradeMacos(failures) {
  step('Updating Homebrew...');
  const update = runBrew(['update']);
  if (update !== 0) recordFailure(failures, 'brew update', update);

  step('Upgrading Homebrew packages...');
  const outdated = captureBrew(['outdated', '--quiet']);
  if (exitStatus(outdated) !== 0) {
    recordFailure(failures, 'brew outdated', exitStatus(outdated));
    const upgrade = runBrew(['upgrade']);
    if (upgrade !== 0) recordFailure(failures, 'brew upgrade', upgrade);
  } else if (!String(outdated.stdout || '').trim()) {
    skip('Homebrew packages are already current');
  } else {
    const upgrade = runBrew(['upgrade']);
    if (upgrade !== 0) recordFailure(failures, 'brew upgrade', upgrade);
  }

  step('Cleaning Homebrew cache...');
  const cleanup = captureBrew(['cleanup']);
  writeCommandOutput(cleanup);
  const cleanupStatus = exitStatus(cleanup);
  if (cleanupStatus !== 0) recordFailure(failures, 'brew cleanup', cleanupStatus);
  else if (brewCleanupRemoved(commandOutput(cleanup))) success('Homebrew cache cleaned');
  else skip('Homebrew cache is already clean');
}

export async function runUpgradeCommand(platform, args = []) {
  const targets = resolveUpgradeTargets(platform, args);
  const failures = [];
  if (platform === 'macos') upgradeMacos(failures);
  else await upgradeWindows(failures, targets);
  process.stderr.write('\n');
  if (failures.length > 0) {
    warn(`Upgrade finished with failures: ${failures.join(', ')}`);
    return 1;
  }
  success('Upgrade complete');
  return 0;
}
