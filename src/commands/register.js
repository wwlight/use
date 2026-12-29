import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { success, warn } from '../core/log.js';
import { formatLocalDisplay, homeDir, projectRoot } from '../core/paths.js';

function binDir() {
  const fromEnv = process.env.USE_BIN_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(homeDir(), '.local', 'bin');
}

function writeUnixLink(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.chmodSync(source, 0o755);
  try {
    fs.unlinkSync(target);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.symlinkSync(source, target);
}

function writeWindowsCmd(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const node = process.execPath;
  fs.writeFileSync(target, `@echo off\r\n"${node}" "${source}" %*\r\n`, 'ascii');
}

function ensureWindowsUserPath(dir) {
  const current = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','User')"],
    { encoding: 'utf8' },
  );
  const userPath = (current.stdout || '').trim();
  const parts = userPath
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (
    parts.some(
      (entry) =>
        entry.replace(/[\\/]+$/, '').toLowerCase() === dir.replace(/[\\/]+$/, '').toLowerCase(),
    )
  )
    return;
  const next = userPath ? `${dir};${userPath}` : dir;
  const set = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `[Environment]::SetEnvironmentVariable('Path', ${JSON.stringify(next)}, 'User')`,
    ],
    { encoding: 'utf8' },
  );
  if (set.status !== 0) {
    warn(`Could not add ${dir} to the user PATH; add it manually, then run use`);
    return;
  }
  warn(`Added ${dir} to the user PATH. Open a new terminal before running use.`);
}

export function runRegisterCommand() {
  const root = projectRoot();
  const source = path.join(root, 'bin', 'use.js');
  if (!fs.existsSync(source)) throw new Error(`CLI entry missing: ${source}`);
  const dir = binDir();
  const target = path.join(dir, process.platform === 'win32' ? 'use.cmd' : 'use');
  if (process.platform === 'win32') {
    writeWindowsCmd(source, target);
    ensureWindowsUserPath(dir);
  } else {
    writeUnixLink(source, target);
  }
  success(`Installed use -> ${formatLocalDisplay(target)}`);
  return 0;
}
