import fs from 'node:fs';
import path from 'node:path';
import { step, success, note } from '../core/log.js';
import { pathVarsForWindows } from '../core/manifest.js';
import {
  expandPath,
  formatLocalDisplay,
  formatRepoDisplay,
  homeDir,
  projectRoot,
} from '../core/paths.js';
import { backupDirectory, backupFile, copyFileDataOnly, syncDirectory } from '../core/copy.js';
import { readSyncItems } from './pairs.js';
function expandItemLocal(local, platform) {
  if (platform === 'windows') {
    const vars = pathVarsForWindows();
    return expandPath(local, {
      home: homeDir(),
      scoopDir: vars.scoopDir,
      softwareAppsDir: vars.softwareAppsDir,
      scoopConfigDir: vars.scoopConfigDir,
      pwshConfigDir: vars.pwshConfigDir,
    });
  }
  return expandPath(local, { home: homeDir() });
}
function existsAs(target, directory) {
  if (!fs.existsSync(target)) return false;
  return directory ? fs.statSync(target).isDirectory() : true;
}
function filesDiffer(source, destination, encoding) {
  if (!fs.existsSync(destination)) return true;
  if (encoding === 'utf8Bom') {
    const next = `\uFEFF${fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, '')}`;
    return fs.readFileSync(destination, 'utf8') !== next;
  }
  try {
    return !fs.readFileSync(source).equals(fs.readFileSync(destination));
  } catch {
    return true;
  }
}
function planItem(item, opts, root, home) {
  const localAbs = expandItemLocal(item.local, opts.platform);
  const repoAbs = path.join(root, item.repo);
  const localDisp = formatLocalDisplay(localAbs, home);
  const repoDisp = formatRepoDisplay(item.repo);
  if (opts.direction === '1') {
    if (!existsAs(localAbs, item.directory)) {
      return { action: 'keep', line: `Kept ${repoDisp} unchanged (no local copy)` };
    }
    if (!item.directory && existsAs(repoAbs, false) && !filesDiffer(localAbs, repoAbs)) {
      return { action: 'keep', line: `Kept ${repoDisp} unchanged (identical)` };
    }
    return { action: 'backup', line: `Would back up ${repoDisp}` };
  }
  if (!existsAs(repoAbs, item.directory)) {
    if (existsAs(localAbs, item.directory)) {
      return { action: 'backfill', line: `Would back up ${localDisp} (repository copy missing)` };
    }
    return { action: 'keep', line: `Kept ${localDisp} unchanged (no local or repository copy)` };
  }
  if (
    !item.directory &&
    existsAs(localAbs, false) &&
    !filesDiffer(repoAbs, localAbs, item.encoding)
  ) {
    return { action: 'keep', line: `Kept ${localDisp} unchanged (identical)` };
  }
  const backup = item.backup && existsAs(localAbs, item.directory) ? '; backup first' : '';
  return { action: 'restore', line: `Would restore ${localDisp}${backup}` };
}
export async function runConfigSync(opts) {
  // No menu: keep the default checks. Callers that showed a menu pass `items`.
  const items =
    opts.items ??
    readSyncItems(opts.platform, opts.direction, opts.profile, { defaultsOnly: true });
  if (items.length === 0) {
    throw new Error('No configuration items to sync');
  }
  const root = projectRoot();
  const home = homeDir();
  const backupRoot = expandPath('~/.backup', { home });
  if (!opts.fromDispatch) {
    step(
      opts.direction === '1'
        ? `Backing up ${items.length} files to the repository...`
        : `Restoring ${items.length} files locally...`,
    );
  }
  const plans = items.map((item) => planItem(item, opts, root, home));
  for (const plan of plans) note(plan.line);
  if (opts.dryRun) {
    success('Dry run; no files written');
    return;
  }
  let index = 0;
  for (const item of items) {
    index += 1;
    const counter = `[${index}/${items.length}]`.padEnd(`[${items.length}/${items.length}]`.length);
    const localAbs = expandItemLocal(item.local, opts.platform);
    const repoAbs = path.join(root, item.repo);
    const localDisp = formatLocalDisplay(localAbs, home);
    if (opts.direction === '1') {
      const localMissing = item.directory
        ? !fs.existsSync(localAbs) || !fs.statSync(localAbs).isDirectory()
        : !fs.existsSync(localAbs);
      if (localMissing) {
        // Nothing local to back up: keep the repository entry and count the item as done.
        success(`${counter} Kept ${formatRepoDisplay(item.repo)} unchanged (no local copy)`);
        continue;
      }
      if (item.directory) await syncDirectory(localAbs, repoAbs, { exclude: item.exclude });
      else await copyFileDataOnly(localAbs, repoAbs);
      note(`${counter} Backed up ${formatRepoDisplay(item.repo)}`);
      continue;
    }
    const repoMissing = item.directory
      ? !fs.existsSync(repoAbs) || !fs.statSync(repoAbs).isDirectory()
      : !fs.existsSync(repoAbs);
    if (repoMissing) {
      // Repository entry absent (machine-local files never backed up yet): back the
      // local copy up instead of failing the whole restore.
      const localExists = item.directory
        ? fs.existsSync(localAbs) && fs.statSync(localAbs).isDirectory()
        : fs.existsSync(localAbs);
      if (localExists) {
        if (item.directory) await syncDirectory(localAbs, repoAbs, { exclude: item.exclude });
        else await copyFileDataOnly(localAbs, repoAbs);
        success(`${counter} Backed up ${localDisp} (repository copy missing)`);
      } else {
        success(`${counter} Kept ${localDisp} unchanged (no local or repository copy)`);
      }
      continue;
    }
    let bakName = null;
    if (item.backup && item.directory) {
      bakName = await backupDirectory(localAbs, backupRoot, item.exclude);
      if (bakName) note(`${counter} Backed up ~/.backup/${bakName}`);
    } else if (item.backup) {
      bakName = await backupFile(localAbs, backupRoot);
      if (bakName) note(`${counter} Backed up ~/.backup/${bakName}`);
    }
    if (item.directory) await syncDirectory(repoAbs, localAbs, { exclude: item.exclude });
    else await copyFileDataOnly(repoAbs, localAbs, { encoding: item.encoding });
    success(`${counter} Restored ${localDisp}`);
  }
  const n = items.length;
  success(
    opts.direction === '1'
      ? `Backed up ${n} files to the repository`
      : `Restored ${n} files locally`,
  );
}
