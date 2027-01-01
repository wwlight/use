import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ensureDir } from './paths.js';
// /NP: hide robocopy progress (\r) so it does not clobber sync log lines.
const ROBOCOPY_FLAGS = [
  '/COPY:DAT',
  '/R:1',
  '/W:1',
  '/NFL',
  '/NDL',
  '/NJH',
  '/NJS',
  '/NC',
  '/NS',
  '/NP',
];
/** Cache the `where robocopy` probe: it used to spawn once per file copy. */
let robocopyAvailable = null;
function isRobocopyAvailable() {
  if (robocopyAvailable === null) {
    const robocopy = spawnSync('where.exe', ['robocopy.exe'], { encoding: 'utf8' });
    robocopyAvailable = robocopy.status === 0;
  }
  return robocopyAvailable;
}
function robocopyCopy(sourceDir, targetDir, sourceName) {
  return spawnSync('robocopy.exe', [sourceDir, targetDir, sourceName, ...ROBOCOPY_FLAGS], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}
/** Byte-identical: size gate first, then a single buffer compare. */
function filesEqual(source, destination) {
  try {
    const srcStat = fs.statSync(source);
    const dstStat = fs.statSync(destination);
    if (!dstStat.isFile() || srcStat.size !== dstStat.size) return false;
  } catch {
    return false;
  }
  return fs.readFileSync(source).equals(fs.readFileSync(destination));
}
export async function copyFileDataOnly(source, destination, opts = {}) {
  if (!fs.existsSync(source)) {
    throw new Error(`Source file not found: ${source}`);
  }
  ensureDir(path.dirname(destination));
  if (opts.encoding === 'utf8Bom') {
    const content = fs.readFileSync(source, 'utf8');
    const next = `\uFEFF${content.replace(/^\uFEFF/, '')}`;
    if (!opts.force && fs.existsSync(destination) && fs.readFileSync(destination, 'utf8') === next)
      return;
    fs.writeFileSync(destination, next, 'utf8');
    return;
  }
  if (!opts.force && filesEqual(source, destination)) return;
  if (process.platform === 'win32' && isRobocopyAvailable()) {
    const sourceDir = path.dirname(source);
    const sourceName = path.basename(source);
    const destDir = path.dirname(destination);
    const destName = path.basename(destination);
    if (sourceName === destName) {
      const result = robocopyCopy(sourceDir, destDir, sourceName);
      if ((result.status ?? 0) >= 8) {
        throw new Error(`robocopy failed copying ${source} -> ${destination}`);
      }
      return;
    }
    const tempDir = path.join(destDir, `.use-copy-${process.pid}`);
    ensureDir(tempDir);
    try {
      const result = robocopyCopy(sourceDir, tempDir, sourceName);
      if ((result.status ?? 0) >= 8) {
        throw new Error(`robocopy failed copying ${source} -> ${destination}`);
      }
      fs.renameSync(path.join(tempDir, sourceName), destination);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    return;
  }
  fs.copyFileSync(source, destination);
}
const DIRECTORY_SKIP = new Set(['node_modules', '.git', '.DS_Store']);
function directorySkip(name, exclude) {
  return DIRECTORY_SKIP.has(name) || exclude.has(name);
}
/**
 * Mirror `source` onto `destination`.
 * Skipped names are left untouched on the destination, including extras that exist only there.
 */
export async function syncDirectory(source, destination, opts = {}) {
  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error(`Source directory not found: ${source}`);
  }
  const exclude = new Set(opts.exclude ?? []);
  ensureDir(destination);
  await copyDirectoryEntries(source, destination, exclude);
  pruneDirectoryEntries(source, destination, exclude);
}
function unlinkIfSymlink(target) {
  try {
    if (fs.lstatSync(target).isSymbolicLink()) {
      fs.unlinkSync(target);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
async function copyDirectoryEntries(source, destination, exclude) {
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (directorySkip(entry.name, exclude) || entry.isSymbolicLink()) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    unlinkIfSymlink(to);
    if (entry.isDirectory()) {
      if (fs.existsSync(to) && !fs.statSync(to).isDirectory()) fs.rmSync(to, { force: true });
      ensureDir(to);
      await copyDirectoryEntries(from, to, exclude);
      continue;
    }
    if (!entry.isFile()) continue;
    if (fs.existsSync(to) && fs.statSync(to).isDirectory())
      fs.rmSync(to, { recursive: true, force: true });
    await copyFileDataOnly(from, to);
  }
}
function pruneDirectoryEntries(source, destination, exclude) {
  if (!fs.existsSync(destination)) return;
  for (const entry of fs.readdirSync(destination, { withFileTypes: true })) {
    if (directorySkip(entry.name, exclude)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isSymbolicLink() || !fs.existsSync(from)) {
      fs.rmSync(to, { recursive: true, force: true });
      continue;
    }
    if (entry.isDirectory() && fs.statSync(from).isDirectory())
      pruneDirectoryEntries(from, to, exclude);
  }
}
function backupKey(target, featureKey) {
  if (featureKey) return featureKey;
  const base = path.basename(target);
  return base.replace(/^\./, '') || base;
}
const FILE_BAK_NAME = /^(.+)\.bak\.(\d{8}|\d{12})\.(\d+)$/;
const DIR_BAK_NAME = /^(.+)\.bak\.(\d{8}|\d{12})(?:\.(\d+))?$/;
export function backupDate(now = new Date()) {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
}
export function backupStamp(now = new Date()) {
  return `${backupDate(now)}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
}
function nextBackupDest(target, backupDir, featureKey) {
  ensureDir(backupDir);
  const key = backupKey(target, featureKey);
  const destParent = path.join(backupDir, key);
  ensureDir(destParent);
  const stamp = backupStamp();
  const base = `${path.basename(target)}.bak.${stamp}`;
  let n = 0;
  while (fs.existsSync(path.join(destParent, `${base}.${n}`))) n += 1;
  const fileName = `${base}.${n}`;
  return { dest: path.join(destParent, fileName), relName: `${key}/${fileName}` };
}
export function pruneBackups(parent, baseName, keep, directory = false) {
  if (!fs.existsSync(parent)) return;
  const entries = [];
  for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
    const match = (directory ? DIR_BAK_NAME : FILE_BAK_NAME).exec(entry.name);
    if (!match || match[1] !== baseName) continue;
    if (directory ? !entry.isDirectory() : !entry.isFile()) continue;
    entries.push({
      name: entry.name,
      stamp: match[2],
      n: match[3] === undefined ? Number.POSITIVE_INFINITY : Number(match[3]),
    });
  }
  entries.sort((a, b) => {
    if (directory) {
      const aDate = a.stamp.slice(0, 8);
      const bDate = b.stamp.slice(0, 8);
      if (aDate !== bDate) return aDate < bDate ? -1 : 1;
      if (a.n !== b.n) return a.n - b.n;
    } else if (a.stamp !== b.stamp) {
      return a.stamp < b.stamp ? -1 : 1;
    }
    return a.n - b.n;
  });
  for (const entry of entries.slice(0, Math.max(0, entries.length - keep))) {
    fs.rmSync(path.join(parent, entry.name), { recursive: true, force: true });
  }
}
export async function backupDirectory(targetDir, backupDir, exclude = [], featureKey) {
  if (!fs.existsSync(targetDir)) return null;
  ensureDir(backupDir);
  const key = backupKey(targetDir, featureKey);
  const destParent = path.join(backupDir, key);
  ensureDir(destParent);
  const fileName = `${path.basename(targetDir)}.bak.${backupDate()}`;
  const dest = path.join(destParent, fileName);
  const tmp = `${dest}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    await syncDirectory(targetDir, tmp, { exclude });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  pruneBackups(destParent, path.basename(targetDir), 1, true);
  return `${key}/${fileName}`;
}
export async function backupFile(targetFile, backupDir, featureKey) {
  if (!fs.existsSync(targetFile)) return null;
  const { dest, relName } = nextBackupDest(targetFile, backupDir, featureKey);
  await copyFileDataOnly(targetFile, dest);
  pruneBackups(path.dirname(dest), path.basename(targetFile), 3);
  return relName;
}
