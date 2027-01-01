import fs from 'node:fs';
import path from 'node:path';
import { backupFile, backupStamp, copyFileDataOnly, pruneBackups } from '../core/copy.js';
import { pathVarsForWindows } from '../core/manifest.js';
import { expandPath, formatLocalDisplay, homeDir } from '../core/paths.js';
import { note, step, success } from '../core/log.js';
import { runMenuSelect } from '../lib/menu-select.js';
import { isRecoverAction } from './direction.js';
import { readSyncItems } from './pairs.js';

const BAK_SUFFIX = /\.bak\.(?:\d{8}|\d{12})\.\d+$/;
const DIR_BAK_SUFFIX = /\.bak\.(?:\d{8}|\d{12})(?:\.\d+)?$/;

function expandRecoverLocal(local, platform, home) {
  if (platform === 'windows') {
    return expandPath(local, { home, ...pathVarsForWindows() });
  }
  return expandPath(local, { home });
}

function directoryItems(platform, key, home) {
  return readSyncItems(platform, '2')
    .filter((item) => item.directory && item.backupDir === key)
    .map((item) => expandRecoverLocal(item.local, platform, home));
}

export function recoverDestAbs(backupRel, { home = homeDir(), platform }) {
  const norm = String(backupRel ?? '').replace(/\\/g, '/');
  const parts = norm.split('/').filter(Boolean);
  if (parts.length < 2 || parts.includes('..')) return null;
  const key = parts[0];
  if (parts.length === 2) {
    if (!BAK_SUFFIX.test(parts[1])) return null;
    const base = parts[1].replace(BAK_SUFFIX, '');
    const matches = [];
    for (const item of readSyncItems(platform, '2')) {
      const locals = [item.local, ...(item.replaces ?? [])];
      for (const local of locals) {
        const abs = expandRecoverLocal(local, platform, home);
        if (item.backupDir === key && path.basename(abs) === base) {
          matches.push(abs);
        }
      }
    }
    return matches.length === 1 ? matches[0] : null;
  }
  const dirs = directoryItems(platform, key, home);
  if (dirs.length !== 1) return null;
  if (DIR_BAK_SUFFIX.test(parts[1])) {
    return path.join(dirs[0], ...parts.slice(2));
  }
  if (!BAK_SUFFIX.test(parts[parts.length - 1])) return null;
  const rel = [...parts.slice(1, -1), parts[parts.length - 1].replace(BAK_SUFFIX, '')];
  return path.join(dirs[0], ...rel);
}

export function listLocalBackups(backupRoot, opts = {}) {
  const home = opts.home ?? homeDir();
  const platform = opts.platform;
  const items = [];
  const walk = (dir, rel) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.DS_Store') continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs, childRel);
        continue;
      }
      if (!entry.isFile()) continue;
      const dest = recoverDestAbs(childRel, { home, platform });
      if (!dest) continue;
      items.push({ backupRel: childRel, dest });
    }
  };
  walk(backupRoot, '');
  items.sort((a, b) => (a.backupRel === b.backupRel ? 0 : a.backupRel < b.backupRel ? -1 : 1));
  return items;
}

async function backupRecoverDest(dest, backupRoot, backupRel, home, platform) {
  const parts = String(backupRel).replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length === 2) return backupFile(dest, backupRoot, parts[0]);
  const key = parts[0];
  const dirs = directoryItems(platform, key, home);
  if (dirs.length !== 1) return backupFile(dest, backupRoot, key);
  const rel = path.relative(dirs[0], dest).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..')) return backupFile(dest, backupRoot, key);
  const destParent = path.join(backupRoot, key, path.dirname(rel));
  fs.mkdirSync(destParent, { recursive: true });
  const stamp = backupStamp();
  const base = `${path.basename(rel)}.bak.${stamp}`;
  let n = 0;
  while (fs.existsSync(path.join(destParent, `${base}.${n}`))) n += 1;
  const fileName = `${base}.${n}`;
  await copyFileDataOnly(dest, path.join(destParent, fileName));
  pruneBackups(destParent, path.basename(rel), 3);
  const parentRel = path.dirname(rel).replace(/\\/g, '/');
  return parentRel === '.' ? `${key}/${fileName}` : `${key}/${parentRel}/${fileName}`;
}

function resolveBackupFile(backupRoot, backupRel) {
  const root = path.resolve(backupRoot);
  const abs = path.resolve(root, backupRel);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (abs !== root && !abs.startsWith(prefix)) {
    throw new Error('Path is outside ~/.backup');
  }
  return abs;
}

export async function restoreLocalBackup({
  backupRoot,
  home = homeDir(),
  platform,
  backupRel,
  dryRun = false,
}) {
  const source = resolveBackupFile(backupRoot, backupRel);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error(`File not found: ${backupRel}`);
  }
  const dest = recoverDestAbs(backupRel, { home, platform });
  if (!dest) throw new Error(`Cannot map to a local path: ${backupRel}`);
  if (fs.existsSync(dest) && fs.statSync(dest).isDirectory()) {
    throw new Error(`Local path is a directory: ${formatLocalDisplay(dest, home)}`);
  }
  const destDisp = formatLocalDisplay(dest, home);
  if (dryRun) {
    note(`Would restore ${destDisp} from ~/.backup/${backupRel.replace(/\\/g, '/')}`);
    return dest;
  }
  if (fs.existsSync(dest)) {
    const bakName = await backupRecoverDest(dest, backupRoot, backupRel, home, platform);
    if (bakName) note(`Backed up ~/.backup/${bakName}`);
  }
  await copyFileDataOnly(source, dest, { force: true });
  success(`Restored ${destDisp}`);
  return dest;
}

export async function runRecoverCommand({ args, dryRun = false, home = homeDir(), platform }) {
  const backupRoot = path.join(home, '.backup');
  const items = listLocalBackups(backupRoot, { home, platform });
  const pickedArg = args.find((arg) => !isRecoverAction(arg));
  if (items.length === 0 && !pickedArg) {
    throw new Error('No files in ~/.backup');
  }
  let backupRel = pickedArg;
  if (!backupRel) {
    if (!process.stdin.isTTY) {
      throw new Error('Pass a file in non-interactive environments: use sync recover <file>');
    }
    backupRel = await runMenuSelect({
      message: 'Choose one file',
      choices: items.map((item) => ({
        value: item.backupRel,
        label: `${item.backupRel}  ->  ${formatLocalDisplay(item.dest, home)}`,
      })),
    });
  }
  step(dryRun ? 'Preview recover of 1 file' : 'Recovering 1 file locally...');
  await restoreLocalBackup({ backupRoot, home, platform, backupRel, dryRun });
}
