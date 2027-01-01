import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { step, success, warn, error } from '../core/log.js';
import { loadManifest } from '../core/manifest.js';
import { projectRoot } from '../core/paths.js';
import { runBrew } from '../pm/brew/index.js';
import { mirrorPrefixes, stripMirrorPrefix } from '../lib/mirror-url.js';
const WINGET_SCHEMA = 'https://aka.ms/winget-packages.schema.2.0.json';
const WINGET_SOURCE_DETAILS = {
  msstore: {
    Argument: 'https://storeedgefd.dsx.mp.microsoft.com/v9.0',
    Identifier: 'StoreEdgeFD',
    Name: 'msstore',
    Type: 'Microsoft.Rest',
  },
  winget: {
    Argument: 'https://cdn.winget.microsoft.com/cache',
    Identifier: 'Microsoft.Winget.Source_8wekyb3d8bbwe',
    Name: 'winget',
    Type: 'Microsoft.PreIndexed.Package',
  },
};
const BREW_DIRECTIVE = /^\s*(tap|brew|cask|mas|vscode|whalebrew)\s+"([^"]+)"/;
/** Write content to file only when it differs from the current bytes. */
function atomicWriteIfChanged(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    if (fs.readFileSync(filePath, 'utf8') === content) return false;
  } catch {
    // destination missing or unreadable -> always write
  }
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o644 });
  fs.renameSync(temp, filePath);
  return true;
}
function parseBrewfile(content) {
  const records = [];
  let pending = [];
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(BREW_DIRECTIVE);
    if (match) {
      records.push({
        type: match[1],
        name: match[2],
        lines: [...pending, line],
      });
      pending = [];
    } else if (!line.trim() || line.trimStart().startsWith('#')) {
      pending.push(line);
    } else {
      pending = [];
    }
  }
  return records;
}
function cleanField(value, field) {
  const text = String(value ?? '').trim();
  if (/[\t\r\n]/.test(text)) throw new Error(`${field} contains a tab or newline`);
  return text;
}
function liteKeys(manifest) {
  if (!Array.isArray(manifest.brewLiteItems) || manifest.brewLiteItems.length === 0) {
    throw new Error('macos manifest brewLiteItems must not be empty');
  }
  const keys = [];
  const seen = new Set();
  for (const item of manifest.brewLiteItems) {
    const type = cleanField(item?.type, 'brewLiteItems.type');
    const name = cleanField(item?.name, 'brewLiteItems.name');
    if (!type || !name) throw new Error('brewLiteItems entries require type and name');
    const key = `${type}:${name}`;
    if (seen.has(key)) throw new Error(`Duplicate brewLiteItems entry: ${key}`);
    seen.add(key);
    keys.push(key);
  }
  return keys;
}
function requiredTap(name) {
  const parts = name.split('/');
  return parts.length >= 3 ? `${parts[0]}/${parts[1]}` : '';
}
export function renderBrewLite(fullContent, manifest) {
  const records = parseBrewfile(fullContent);
  const byKey = new Map(records.map((record) => [`${record.type}:${record.name}`, record]));
  const selectedKeys = liteKeys(manifest);
  const missing = selectedKeys.filter((key) => !byKey.has(key));
  const selected = new Set(selectedKeys);
  for (const key of selectedKeys) {
    const record = byKey.get(key);
    if (!record) continue;
    const tap = requiredTap(record.name);
    if (tap && byKey.has(`tap:${tap}`)) selected.add(`tap:${tap}`);
  }
  const lines = ['# Generated from Brewfile using manifests/macos.json brewLiteItems.'];
  for (const record of records) {
    if (!selected.has(`${record.type}:${record.name}`)) continue;
    while (lines.length > 1 && lines.at(-1) === '' && record.lines[0] === '') lines.pop();
    lines.push(...record.lines);
  }
  while (lines.at(-1) === '') lines.pop();
  return {
    content: `${lines.join('\n')}\n`,
    missing,
    written: selectedKeys.length - missing.length,
  };
}
function writeBrewLiteBackup(root, manifest) {
  if (!manifest.brewfile || !manifest.brewfileLite) {
    throw new Error('macos manifest is missing brewfile / brewfileLite');
  }
  const fullPath = path.join(root, manifest.brewfile);
  const litePath = path.join(root, manifest.brewfileLite);
  const result = renderBrewLite(fs.readFileSync(fullPath, 'utf8'), manifest);
  atomicWriteIfChanged(litePath, result.content);
  return result;
}
function loadGithubAccelPrefixes(root) {
  const commonPath = path.join(root, 'manifests/common.json');
  const common = JSON.parse(fs.readFileSync(commonPath, 'utf8'));
  const mirrors = Array.isArray(common.githubAccel?.mirrors) ? common.githubAccel.mirrors : [];
  return mirrorPrefixes(mirrors);
}
/** Keep bucket Sources canonical (official GitHub) and drop snapshot fields unused by scoop import. */
export function normalizeScoopBackup(backup, prefixes) {
  const next = structuredClone(backup);
  next.buckets = (next.buckets || []).filter(Boolean).map((bucket) => ({
    Name: bucket.Name,
    Source: bucket.Source == null ? bucket.Source : stripMirrorPrefix(bucket.Source, prefixes),
  }));
  next.apps = (next.apps || []).filter(Boolean).map((app) => {
    const item = { Name: app.Name, Source: app.Source };
    if (app.Source === '<auto-generated>' && app.Version != null) item.Version = app.Version;
    if (app.Info) item.Info = app.Info;
    return item;
  });
  return next;
}
/**
 * Generate a lite backup from a full Scoop export using manifest.scoopLiteApps.
 */
function writeScoopLiteBackup(root, manifest) {
  const fullRel = manifest.scoopBackup;
  const liteRel = manifest.scoopBackupLite;
  const liteNames = manifest.scoopLiteApps;
  if (!fullRel || !liteRel || !Array.isArray(liteNames) || liteNames.length === 0) {
    throw new Error('windows manifest is missing scoopBackup / scoopBackupLite / scoopLiteApps');
  }
  const fullPath = path.join(root, fullRel);
  const litePath = path.join(root, liteRel);
  const prefixes = loadGithubAccelPrefixes(root);
  const full = normalizeScoopBackup(JSON.parse(fs.readFileSync(fullPath, 'utf8')), prefixes);
  atomicWriteIfChanged(fullPath, `${JSON.stringify(full, null, 4)}\n`);
  const byName = new Map((full.apps || []).map((app) => [app.Name, app]));
  const apps = [];
  const missing = [];
  for (const name of liteNames) {
    const app = byName.get(name);
    if (app) apps.push(app);
    else missing.push(name);
  }
  const bucketNames = new Set(apps.map((app) => app.Source));
  const buckets = (full.buckets || []).filter((b) => bucketNames.has(b.Name));
  atomicWriteIfChanged(litePath, `${JSON.stringify({ buckets, apps }, null, 4)}\n`);
  return { ok: true, missing, written: apps.length };
}
/** Read recorded winget package IDs from the backup JSON. */
export function wingetBackupPackages(backup) {
  const apps = [];
  const seen = new Set();
  for (const source of backup?.Sources || []) {
    const sourceName = cleanField(source?.SourceDetails?.Name, 'Sources.SourceDetails.Name');
    for (const pkg of source.Packages || []) {
      const id = cleanField(pkg?.PackageIdentifier, 'PackageIdentifier');
      if (!id) throw new Error('winget backup packages require PackageIdentifier');
      if (!sourceName) throw new Error(`winget backup package ${id} is missing source name`);
      if (seen.has(id)) throw new Error(`Duplicate winget backup package: ${id}`);
      seen.add(id);
      apps.push({ id, source: sourceName, details: source.SourceDetails });
    }
  }
  if (apps.length === 0) throw new Error('winget backup must list at least one package');
  return apps;
}
function wingetSourceDetails(sourceName, exported, previous) {
  for (const source of exported?.Sources || []) {
    if (source?.SourceDetails?.Name === sourceName) return source.SourceDetails;
  }
  for (const source of previous?.Sources || []) {
    if (source?.SourceDetails?.Name === sourceName) return source.SourceDetails;
  }
  return WINGET_SOURCE_DETAILS[sourceName] || null;
}
/** Keep recorded winget packages; undetected IDs stay in the backup JSON. */
export function renderWingetBackup(exported, previous, installedIds = new Set()) {
  const apps = wingetBackupPackages(previous);
  const exportedById = new Map();
  for (const source of exported?.Sources || []) {
    for (const pkg of source.Packages || []) {
      const id = String(pkg?.PackageIdentifier || '').trim();
      if (id) exportedById.set(id, source?.SourceDetails?.Name || '');
    }
  }
  const grouped = new Map();
  const missing = [];
  for (const app of apps) {
    const exportedSource = exportedById.get(app.id);
    const detected = Boolean(exportedSource) || installedIds.has(app.id);
    if (!detected) missing.push(app);
    const sourceName = exportedSource || app.source;
    if (!grouped.has(sourceName)) grouped.set(sourceName, []);
    grouped.get(sourceName).push({ PackageIdentifier: app.id });
  }
  const sources = [];
  for (const [sourceName, packages] of grouped) {
    const details = wingetSourceDetails(sourceName, exported, previous);
    if (!details) throw new Error(`Unknown winget source: ${sourceName}`);
    sources.push({ Packages: packages, SourceDetails: details });
  }
  if (sources.length === 0) throw new Error('winget backup must list at least one package');
  return {
    content: `${JSON.stringify({ $schema: exported?.$schema || previous?.$schema || WINGET_SCHEMA, Sources: sources }, null, 4)}\n`,
    missing,
    written: apps.length,
  };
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
function writeWingetBackup(root, manifest) {
  if (!manifest.wingetBackup) throw new Error('windows manifest is missing wingetBackup');
  const backupPath = path.join(root, manifest.wingetBackup);
  if (!fs.existsSync(backupPath))
    throw new Error(`winget backup file not found: ${manifest.wingetBackup}`);
  const previous = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  const apps = wingetBackupPackages(previous);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'use-winget-export-'));
  const exportPath = path.join(tmpDir, 'export.json');
  try {
    const exported = runWinget([
      'export',
      '-o',
      exportPath,
      '--accept-source-agreements',
      '--disable-interactivity',
    ]);
    if ((exported.status ?? 1) !== 0) {
      throw new Error(exported.stderr || exported.stdout || 'winget export failed');
    }
    const data = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
    const exportedIds = new Set();
    for (const source of data.Sources || []) {
      for (const pkg of source.Packages || []) {
        if (pkg?.PackageIdentifier) exportedIds.add(pkg.PackageIdentifier);
      }
    }
    const installedIds = new Set();
    for (const app of apps) {
      if (exportedIds.has(app.id) || wingetInstalled(app.id, app.source)) installedIds.add(app.id);
    }
    const result = renderWingetBackup(data, previous, installedIds);
    atomicWriteIfChanged(backupPath, result.content);
    return result;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
export async function runBackupCommand(platform) {
  const root = projectRoot();
  step('Backing up installed packages...');
  if (platform === 'macos') {
    const manifest = loadManifest('macos');
    const dumpStatus = runBrew(
      [
        'bundle',
        'dump',
        '--no-vscode',
        '--no-npm',
        '--no-cargo',
        '--force',
        `--file=./${manifest.brewfile}`,
      ],
      root,
    );
    if (dumpStatus !== 0) return dumpStatus;
    try {
      const { missing, written } = writeBrewLiteBackup(root, manifest);
      success(`Generated lite Brewfile (${written} items): ${manifest.brewfileLite}`);
      if (missing.length > 0) {
        warn(`Not installed from the lite manifest; skipped: ${missing.join(', ')}`);
      }
      return 0;
    } catch (err) {
      error(`Failed to generate lite Brewfile: ${err.message}`);
      return 1;
    }
  }
  const manifest = loadManifest('windows');
  const fullRel = manifest.scoopBackup || 'configs/windows/scoop/backup.json';
  const exportStatus =
    spawnSync(`scoop export > ./${fullRel}`, {
      stdio: 'inherit',
      shell: true,
      cwd: root,
    }).status ?? 1;
  if (exportStatus !== 0) return exportStatus;
  try {
    const { missing, written } = writeScoopLiteBackup(root, manifest);
    success(`Generated lite backup (${written} apps): ${manifest.scoopBackupLite}`);
    if (missing.length > 0) {
      warn(`Not installed from the lite manifest; skipped: ${missing.join(', ')}`);
    }
  } catch (err) {
    error(`Failed to generate lite backup: ${err.message}`);
    return 1;
  }
  try {
    const { missing, written } = writeWingetBackup(root, manifest);
    success(`Generated winget backup (${written} apps): ${manifest.wingetBackup}`);
    if (missing.length > 0) {
      warn(
        `Not detected on this machine; kept in the winget backup: ${missing.map((app) => app.id).join(', ')}`,
      );
    }
    return 0;
  } catch (err) {
    error(`Failed to generate winget backup: ${err.message}`);
    return 1;
  }
}
