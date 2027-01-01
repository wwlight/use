import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { info, skip, step, success } from '../core/log.js';
import { loadManifest } from '../core/manifest.js';
import { projectRoot } from '../core/paths.js';
import { restoreBrewPackages } from '../pm/brew/index.js';
import { restoreScoopPackages } from '../pm/scoop/import.js';
import { wingetBackupPackages } from './backup.js';
import { wingetDetailsPackageName } from './upgrade.js';

/** winget returns this when install --no-upgrade finds the package already present. */
export const WINGET_PACKAGE_ALREADY_INSTALLED = 0x8a150061;

export function wingetInstallSucceeded(status) {
  if (status === 0) return true;
  return status >>> 0 === WINGET_PACKAGE_ALREADY_INSTALLED;
}

function wingetAvailable() {
  const found = spawnSync('where.exe', ['winget'], { encoding: 'utf8', shell: false });
  return (found.status ?? 1) === 0;
}

function runWinget(args) {
  return spawnSync('winget', args, {
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
}

function wingetInstalled(id, source) {
  const result = runWinget([
    'list',
    '--id',
    id,
    '--exact',
    '--source',
    source,
    '--accept-source-agreements',
    '--disable-interactivity',
  ]);
  return (result.status ?? 1) === 0;
}

function wingetPackageLabel(id, source) {
  const result = runWinget([
    'list',
    '--id',
    id,
    '--exact',
    '--source',
    source,
    '--details',
    '--accept-source-agreements',
    '--disable-interactivity',
  ]);
  return wingetDetailsPackageName(`${result.stdout ?? ''}\n${result.stderr ?? ''}`, id) || id;
}

/** Install recorded winget packages that are not already present. */
export function restoreWingetPackages(root = projectRoot()) {
  const win = loadManifest('windows');
  if (!win.wingetBackup) throw new Error('windows manifest is missing wingetBackup');
  const backupPath = path.join(root, win.wingetBackup);
  if (!fs.existsSync(backupPath)) {
    throw new Error(`winget backup file not found: ${win.wingetBackup}`);
  }
  if (!wingetAvailable()) throw new Error('winget not found');
  const apps = wingetBackupPackages(JSON.parse(fs.readFileSync(backupPath, 'utf8')));
  const failures = [];
  for (const app of apps) {
    if (wingetInstalled(app.id, app.source)) {
      skip(`${wingetPackageLabel(app.id, app.source)} is already installed`);
      continue;
    }
    const result = runWinget([
      'install',
      '--id',
      app.id,
      '--exact',
      '--source',
      app.source,
      '--no-upgrade',
      '--accept-source-agreements',
      '--accept-package-agreements',
      '--disable-interactivity',
    ]);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    const status = result.status ?? 1;
    const label = wingetPackageLabel(app.id, app.source);
    if (wingetInstallSucceeded(status)) success(`Installed ${label}`);
    else failures.push(`${label} (${status})`);
  }
  if (failures.length > 0) throw new Error(`winget install failed: ${failures.join(', ')}`);
}

/** Restore the full package list from the repository. */
export async function runSetupCommand(platform, _args = []) {
  const root = projectRoot();
  step('Restoring packages (full)...');
  if (platform === 'macos') {
    const { brewfile } = loadManifest('macos');
    if (!brewfile) throw new Error('macos manifest is missing brewfile');
    info(`Installing dependencies from ${path.basename(brewfile)}...`);
    restoreBrewPackages(root, 'full');
    success('Dependencies installed');
    return 0;
  }
  info('Restoring dependencies from the Scoop backup...');
  await restoreScoopPackages(root, 'full');
  success('Scoop packages restored');
  info('Restoring winget packages...');
  restoreWingetPackages(root);
  success('winget packages restored');
  return 0;
}
