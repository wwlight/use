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
const DIRECTORY_SKIP = new Set(['node_modules', '.git', '.DS_Store']);
function directorySkip(name, exclude) {
  return DIRECTORY_SKIP.has(name) || exclude.has(name);
}
function directoriesDiffer(source, destination, excludeList = []) {
  if (!fs.existsSync(destination) || !fs.statSync(destination).isDirectory()) return true;
  const exclude = new Set(excludeList);
  const walk = (left, right) => {
    const leftNames = new Set();
    for (const entry of fs.readdirSync(left, { withFileTypes: true })) {
      if (directorySkip(entry.name, exclude) || entry.isSymbolicLink()) continue;
      leftNames.add(entry.name);
      const from = path.join(left, entry.name);
      const to = path.join(right, entry.name);
      if (entry.isDirectory()) {
        if (!fs.existsSync(to) || !fs.statSync(to).isDirectory()) return true;
        if (walk(from, to)) return true;
        continue;
      }
      if (!entry.isFile()) continue;
      if (filesDiffer(from, to)) return true;
    }
    if (!fs.existsSync(right)) return true;
    for (const entry of fs.readdirSync(right, { withFileTypes: true })) {
      if (directorySkip(entry.name, exclude)) continue;
      if (!leftNames.has(entry.name)) return true;
    }
    return false;
  };
  return walk(source, destination);
}
function itemDiffers(source, destination, item) {
  if (item.directory) return directoriesDiffer(source, destination, item.exclude);
  return filesDiffer(source, destination, item.encoding);
}
function existingReplaceFiles(item, platform) {
  const current = expandItemLocal(item.local, platform);
  return (item.replaces ?? [])
    .map((entry) => expandItemLocal(entry, platform))
    .filter((abs) => {
      if (abs === current) return false;
      try {
        return fs.statSync(abs).isFile();
      } catch {
        return false;
      }
    });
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
    if (existsAs(repoAbs, item.directory) && !itemDiffers(localAbs, repoAbs, item)) {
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
  if (existsAs(localAbs, item.directory) && !itemDiffers(repoAbs, localAbs, item)) {
    return { action: 'keep', line: `Kept ${localDisp} unchanged (identical)` };
  }
  const backup = existsAs(localAbs, item.directory) ? '; backup first' : '';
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
      opts.dryRun
        ? opts.direction === '1'
          ? `Preview backup of ${items.length} items`
          : `Preview restore of ${items.length} items`
        : opts.direction === '1'
          ? `Backing up ${items.length} items to the repository...`
          : `Restoring ${items.length} items locally...`,
    );
  }
  const plans = items.map((item) => planItem(item, opts, root, home));
  const staleLists = items.map((item) =>
    opts.direction === '2' ? existingReplaceFiles(item, opts.platform) : [],
  );
  const changed = plans.filter((plan, i) => plan.action !== 'keep' || staleLists[i].length > 0);
  if (opts.showPlan !== false) {
    for (let i = 0; i < items.length; i++) {
      if (plans[i].action !== 'keep') note(plans[i].line);
      for (const abs of staleLists[i]) {
        note(`Would remove ${formatLocalDisplay(abs, home)}; backup first`);
      }
    }
    const unchanged = plans.length - changed.length;
    note(`${unchanged} unchanged, ${changed.length} to change`);
  }
  if (opts.dryRun) {
    success('Dry run; no files written');
    return;
  }
  let wrote = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const plan = plans[i];
    const stale = staleLists[i];
    if (plan.action === 'keep' && stale.length === 0) continue;
    const localAbs = expandItemLocal(item.local, opts.platform);
    const repoAbs = path.join(root, item.repo);
    const localDisp = formatLocalDisplay(localAbs, home);
    if (opts.direction === '1') {
      if (item.directory) await syncDirectory(localAbs, repoAbs, { exclude: item.exclude });
      else await copyFileDataOnly(localAbs, repoAbs);
      success(`Backed up ${formatRepoDisplay(item.repo)}`);
      wrote += 1;
      continue;
    }
    if (plan.action === 'backfill') {
      if (item.directory) await syncDirectory(localAbs, repoAbs, { exclude: item.exclude });
      else await copyFileDataOnly(localAbs, repoAbs);
      success(`Backed up ${localDisp} (repository copy missing)`);
      wrote += 1;
    } else if (plan.action === 'restore') {
      if (existsAs(localAbs, item.directory)) {
        const bakName = item.directory
          ? await backupDirectory(localAbs, backupRoot, item.exclude, item.backupDir)
          : await backupFile(localAbs, backupRoot, item.backupDir);
        if (bakName) note(`Backed up ~/.backup/${bakName}`);
      }
      if (item.directory) await syncDirectory(repoAbs, localAbs, { exclude: item.exclude });
      else await copyFileDataOnly(repoAbs, localAbs, { encoding: item.encoding });
      success(`Restored ${localDisp}`);
      wrote += 1;
    }
    for (const abs of stale) {
      const bakName = await backupFile(abs, backupRoot, item.backupDir);
      if (!bakName) continue;
      note(`Backed up ~/.backup/${bakName}`);
      fs.unlinkSync(abs);
      success(`Removed ${formatLocalDisplay(abs, home)}`);
    }
  }
  success(
    opts.direction === '1'
      ? `Backed up ${wrote} item(s) to the repository`
      : `Restored ${wrote} item(s) locally`,
  );
}
