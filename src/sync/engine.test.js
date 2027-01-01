import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projectRoot } from '../core/paths.js';
import {
  backupDate,
  backupDirectory,
  backupFile,
  copyFileDataOnly,
  pruneBackups,
  syncDirectory,
} from '../core/copy.js';
import { runConfigSync } from './engine.js';
import { listLocalBackups, recoverDestAbs, restoreLocalBackup } from './recover.js';

test('copyFileDataOnly copies bytes and supports utf8Bom', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-copy-'));
  try {
    const src = path.join(root, 'a.txt');
    const dest = path.join(root, 'out', 'a.txt');
    const bomDest = path.join(root, 'out', 'bom.txt');
    fs.writeFileSync(src, 'hello\n');

    await copyFileDataOnly(src, dest);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'hello\n');

    await copyFileDataOnly(src, bomDest, { encoding: 'utf8Bom' });
    const bom = fs.readFileSync(bomDest);
    assert.equal(bom[0], 0xef);
    assert.equal(bom[1], 0xbb);
    assert.equal(bom[2], 0xbf);
    assert.equal(fs.readFileSync(bomDest, 'utf8').replace(/^\uFEFF/, ''), 'hello\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('copyFileDataOnly skips identical content but force re-copies', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-copy-skip-'));
  try {
    const src = path.join(root, 'a.txt');
    const dest = path.join(root, 'out', 'a.txt');
    fs.writeFileSync(src, 'hello\n');
    await copyFileDataOnly(src, dest);
    const firstMtime = fs.statSync(dest).mtimeMs;
    fs.utimesSync(dest, new Date(), new Date(firstMtime - 5000));
    const bumpedMtime = fs.statSync(dest).mtimeMs;
    await copyFileDataOnly(src, dest);
    assert.ok(
      Math.abs(fs.statSync(dest).mtimeMs - bumpedMtime) < 1,
      'identical copy must not touch mtime',
    );
    await copyFileDataOnly(src, dest, { force: true });
    assert.ok(fs.statSync(dest).mtimeMs > bumpedMtime, 'force re-copies');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('copyFileDataOnly utf8Bom skips identical BOM content', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-copy-bom-'));
  try {
    const src = path.join(root, 'a.txt');
    const dest = path.join(root, 'out', 'bom.txt');
    fs.writeFileSync(src, 'hello\n');
    await copyFileDataOnly(src, dest, { encoding: 'utf8Bom' });
    const firstMtime = fs.statSync(dest).mtimeMs;
    await copyFileDataOnly(src, dest, { encoding: 'utf8Bom' });
    assert.ok(
      Math.abs(fs.statSync(dest).mtimeMs - firstMtime) < 1,
      'identical BOM copy must not touch mtime',
    );
    assert.equal(fs.readFileSync(dest, 'utf8'), '\uFEFFhello\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backupFile versions existing locals', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-bak-'));
  try {
    const target = path.join(root, 'settings.json');
    const backupDir = path.join(root, 'backup');
    fs.writeFileSync(target, '{"a":1}\n');
    const first = await backupFile(target, backupDir, 'settings');
    const second = await backupFile(target, backupDir, 'settings');
    assert.ok(first);
    assert.ok(second);
    assert.notEqual(first, second);
    assert.equal(fs.readFileSync(path.join(backupDir, first), 'utf8'), '{"a":1}\n');
    const nested = path.join(root, '.config', 'ghostty', 'config');
    fs.mkdirSync(path.dirname(nested), { recursive: true });
    fs.writeFileSync(nested, 'font-size = 15\n');
    const nestedBak = await backupFile(nested, backupDir, 'ghostty');
    assert.match(nestedBak, /^ghostty\/config\.bak\.\d{12}\.\d+$/);
    assert.equal(fs.readFileSync(path.join(backupDir, nestedBak), 'utf8'), 'font-size = 15\n');
    assert.equal(await backupFile(path.join(root, 'missing'), backupDir, 'ghostty'), null);
    for (let i = 0; i < 3; i++) await backupFile(target, backupDir, 'settings');
    const kept = fs.readdirSync(path.join(backupDir, 'settings'));
    assert.equal(kept.length, 3);
    const stampDir = path.join(root, 'stamp-prune');
    fs.mkdirSync(stampDir);
    for (const name of [
      'config.toml.bak.202701011127.0',
      'config.toml.bak.202701011127.1',
      'config.toml.bak.202701011127.2',
      'config.toml.bak.202701011128.0',
      'config.toml.bak.202701011128.1',
    ]) {
      fs.writeFileSync(path.join(stampDir, name), `${name}\n`);
    }
    pruneBackups(stampDir, 'config.toml', 3);
    assert.deepEqual(fs.readdirSync(stampDir).sort(), [
      'config.toml.bak.202701011127.2',
      'config.toml.bak.202701011128.0',
      'config.toml.bak.202701011128.1',
    ]);
    const dirTarget = path.join(root, 'opencode');
    fs.mkdirSync(dirTarget);
    fs.writeFileSync(path.join(dirTarget, 'a.txt'), 'a\n');
    await backupDirectory(dirTarget, backupDir, [], 'opencode');
    await backupDirectory(dirTarget, backupDir, [], 'opencode');
    const dirs = fs.readdirSync(path.join(backupDir, 'opencode'));
    assert.equal(dirs.length, 1);
    assert.match(dirs[0], /^opencode\.bak\.\d{8}$/);
    const legacy = path.join(backupDir, 'opencode', `opencode.bak.${backupDate()}.0`);
    fs.mkdirSync(legacy);
    fs.writeFileSync(path.join(legacy, 'a.txt'), 'legacy\n');
    await backupDirectory(dirTarget, backupDir, [], 'opencode');
    const afterLegacy = fs.readdirSync(path.join(backupDir, 'opencode'));
    assert.deepEqual(afterLegacy, [`opencode.bak.${backupDate()}`]);
    assert.equal(
      fs.readFileSync(path.join(backupDir, 'opencode', afterLegacy[0], 'a.txt'), 'utf8'),
      'a\n',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('restoreLocalBackup writes one backup file to its original path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-from-bak-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  try {
    const home = path.join(root, 'home');
    const backupDir = path.join(home, '.backup');
    const dest = path.join(home, '.config', 'ghostty', 'config');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, 'old\n');
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const bakName = await backupFile(dest, backupDir, 'ghostty');
    fs.writeFileSync(dest, 'new\n');
    assert.match(bakName, /^ghostty\/config\.bak\.\d{12}\.\d+$/);
    assert.equal(recoverDestAbs('../outside.bak.20270101.0', { home, platform: 'macos' }), null);
    const listed = listLocalBackups(backupDir, { home, platform: 'macos' });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].backupRel, bakName);
    await restoreLocalBackup({
      backupRoot: backupDir,
      home,
      platform: 'macos',
      backupRel: bakName,
    });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'old\n');
    const after = listLocalBackups(backupDir, { home, platform: 'macos' });
    assert.equal(after.length, 2);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('restoreLocalBackup writes one file from a directory backup', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-from-dir-bak-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  try {
    const home = path.join(root, 'home');
    const backupDir = path.join(home, '.backup');
    const localDir = path.join(home, '.config', 'opencode');
    const dest = path.join(localDir, 'agents', 'review.md');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, 'old\n');
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const bakName = await backupDirectory(localDir, backupDir, [], 'opencode');
    assert.match(bakName, /^opencode\/opencode\.bak\.\d{8}$/);
    fs.writeFileSync(dest, 'new\n');
    const innerRel = `${bakName}/agents/review.md`;
    const listed = listLocalBackups(backupDir, { home, platform: 'macos' });
    assert.equal(
      listed.some((item) => item.backupRel === innerRel),
      true,
    );
    assert.equal(recoverDestAbs(innerRel, { home, platform: 'macos' }), dest);
    await restoreLocalBackup({
      backupRoot: backupDir,
      home,
      platform: 'macos',
      backupRel: innerRel,
    });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'old\n');
    const after = listLocalBackups(backupDir, { home, platform: 'macos' });
    assert.equal(
      after.some((item) => item.backupRel.startsWith('opencode/agents/review.md.bak.')),
      true,
    );
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runConfigSync backup and restore directions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-engine-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `run-${process.pid}`, 'configs', 'testrc');
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(home, { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;

    const localFile = path.join(home, '.testrc');
    fs.writeFileSync(localFile, 'from-local\n');

    await runConfigSync({
      platform: 'macos',
      direction: '1',
      fromDispatch: true,
      items: [{ local: '~/.testrc', repo: repoRel }],
    });
    assert.equal(fs.readFileSync(repoFile, 'utf8'), 'from-local\n');

    fs.writeFileSync(repoFile, 'from-repo\n');
    fs.writeFileSync(localFile, 'will-be-backed-up\n');
    await runConfigSync({
      platform: 'macos',
      direction: '2',
      fromDispatch: true,
      items: [{ local: '~/.testrc', repo: repoRel, backupDir: 'testrc' }],
    });
    assert.equal(fs.readFileSync(localFile, 'utf8'), 'from-repo\n');
    const backups = fs.readdirSync(path.join(home, '.backup', 'testrc'));
    assert.ok(backups.some((name) => name.startsWith('.testrc.bak.')));
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});

test('runConfigSync mirrors an opencode-style directory and keeps excluded local files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-dir-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `dir-${process.pid}`, 'opencode');
  const repoDir = path.join(projectRoot(), repoRel);
  const exclude = ['service.json', 'node_modules'];
  try {
    const home = path.join(root, 'home');
    const localDir = path.join(home, '.config', 'opencode');
    fs.mkdirSync(path.join(localDir, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(localDir, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(localDir, 'opencode.jsonc'), 'local\n');
    fs.writeFileSync(path.join(localDir, 'agents', 'review.md'), 'review\n');
    fs.writeFileSync(path.join(localDir, 'agents', 'gone.md'), 'gone\n');
    fs.writeFileSync(path.join(localDir, 'service.json'), 'secret\n');
    fs.writeFileSync(path.join(localDir, 'node_modules', 'pkg', 'index.js'), 'x\n');
    process.env.HOME = home;
    process.env.USERPROFILE = home;

    await runConfigSync({
      platform: 'macos',
      direction: '1',
      fromDispatch: true,
      items: [
        {
          local: '~/.config/opencode',
          repo: repoRel,
          backupDir: 'opencode',
          directory: true,
          exclude,
        },
      ],
    });
    assert.equal(fs.readFileSync(path.join(repoDir, 'opencode.jsonc'), 'utf8'), 'local\n');
    assert.equal(fs.readFileSync(path.join(repoDir, 'agents', 'review.md'), 'utf8'), 'review\n');
    assert.equal(fs.existsSync(path.join(repoDir, 'service.json')), false);
    assert.equal(fs.existsSync(path.join(repoDir, 'node_modules')), false);

    fs.writeFileSync(path.join(repoDir, 'opencode.jsonc'), 'repo\n');
    fs.rmSync(path.join(repoDir, 'agents', 'gone.md'), { force: true });
    fs.writeFileSync(path.join(repoDir, 'agents', 'ui.md'), 'ui\n');
    await runConfigSync({
      platform: 'macos',
      direction: '2',
      fromDispatch: true,
      items: [
        {
          local: '~/.config/opencode',
          repo: repoRel,
          backupDir: 'opencode',
          directory: true,
          exclude,
        },
      ],
    });
    assert.equal(fs.readFileSync(path.join(localDir, 'opencode.jsonc'), 'utf8'), 'repo\n');
    assert.equal(fs.readFileSync(path.join(localDir, 'agents', 'ui.md'), 'utf8'), 'ui\n');
    assert.equal(fs.existsSync(path.join(localDir, 'agents', 'gone.md')), false);
    assert.equal(fs.readFileSync(path.join(localDir, 'service.json'), 'utf8'), 'secret\n');
    assert.equal(
      fs.readFileSync(path.join(localDir, 'node_modules', 'pkg', 'index.js'), 'utf8'),
      'x\n',
    );
    const backups = fs.readdirSync(path.join(home, '.backup', 'opencode'));
    assert.ok(backups.some((name) => name.startsWith('opencode.bak.')));
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(repoDir), { recursive: true, force: true });
  }
});

test('syncDirectory replaces a destination symlink instead of following it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-link-'));
  const source = path.join(root, 'src', 'agents');
  const outside = path.join(root, 'outside');
  const dest = path.join(root, 'dest');
  const link = path.join(dest, 'agents');
  try {
    fs.mkdirSync(source, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(source, 'a.md'), 'a\n');
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep\n');
    fs.symlinkSync(outside, link);
    await syncDirectory(path.join(root, 'src'), dest);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(path.join(link, 'a.md'), 'utf8'), 'a\n');
    assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep\n');
    assert.equal(fs.existsSync(path.join(outside, 'a.md')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dry-run restore leaves local files unchanged', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-dry-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `dry-${process.pid}`, 'configs', 'testrc');
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(path.dirname(repoFile), { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const localFile = path.join(home, '.testrc');
    fs.writeFileSync(localFile, 'local\n');
    fs.writeFileSync(repoFile, 'repo\n');
    await runConfigSync({
      platform: 'macos',
      direction: '2',
      fromDispatch: true,
      dryRun: true,
      items: [{ local: '~/.testrc', repo: repoRel }],
    });
    assert.equal(fs.readFileSync(localFile, 'utf8'), 'local\n');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});

test('file restore stops when its backup fails', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-file-bak-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `filebak-${process.pid}`, 'configs', 'testrc');
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(path.dirname(repoFile), { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const localFile = path.join(home, '.testrc');
    fs.writeFileSync(localFile, 'local\n');
    fs.writeFileSync(repoFile, 'repo\n');
    fs.writeFileSync(path.join(home, '.backup'), 'not-a-dir\n');
    await assert.rejects(() =>
      runConfigSync({
        platform: 'macos',
        direction: '2',
        fromDispatch: true,
        items: [{ local: '~/.testrc', repo: repoRel, backupDir: 'testrc' }],
      }),
    );
    assert.equal(fs.readFileSync(localFile, 'utf8'), 'local\n');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});

test('directory restore stops when its backup fails', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-bak-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `bak-${process.pid}`, 'opencode');
  const repoDir = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    const localDir = path.join(home, '.config', 'opencode');
    fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(path.join(localDir, 'opencode.jsonc'), 'local\n');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'opencode.jsonc'), 'from-repo\n');
    fs.writeFileSync(path.join(home, '.backup'), 'not-a-dir\n');
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    await assert.rejects(() =>
      runConfigSync({
        platform: 'macos',
        direction: '2',
        fromDispatch: true,
        items: [
          {
            local: '~/.config/opencode',
            repo: repoRel,
            backupDir: 'opencode',
            directory: true,
            exclude: [],
          },
        ],
      }),
    );
    assert.equal(fs.readFileSync(path.join(localDir, 'opencode.jsonc'), 'utf8'), 'local\n');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(repoDir), { recursive: true, force: true });
  }
});

test('restore backfills a missing repository file from the local copy', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-backfill-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `backfill-${process.pid}`, 'configs', 'localrc');
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(home, { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const localFile = path.join(home, '.localrc');
    fs.writeFileSync(localFile, 'machine-local\n');

    await runConfigSync({
      platform: 'macos',
      direction: '2',
      fromDispatch: true,
      items: [{ local: '~/.localrc', repo: repoRel }],
    });

    assert.equal(fs.readFileSync(repoFile, 'utf8'), 'machine-local\n');
    assert.equal(fs.readFileSync(localFile, 'utf8'), 'machine-local\n');
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});

test('restore succeeds when both the repository and local copies are missing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-absent-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join('.tmp-vpr-sync-test', `absent-${process.pid}`, 'configs', 'missingrc');
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(home, { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    const localFile = path.join(home, '.missingrc');

    await runConfigSync({
      platform: 'macos',
      direction: '2',
      fromDispatch: true,
      items: [{ local: '~/.missingrc', repo: repoRel }],
    });

    assert.equal(fs.existsSync(localFile), false);
    assert.equal(fs.existsSync(repoFile), false);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});

test('backup succeeds when the local source is missing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-nobackup-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join(
    '.tmp-vpr-sync-test',
    `nobackup-${process.pid}`,
    'configs',
    'missingrc',
  );
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(home, { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;

    await runConfigSync({
      platform: 'macos',
      direction: '1',
      fromDispatch: true,
      items: [{ local: '~/.missingrc', repo: repoRel }],
    });

    assert.equal(fs.existsSync(repoFile), false);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});

test('restore backs up and removes replaced local files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-sync-replaces-'));
  const prevHome = process.env.HOME;
  const prevUserProfile = process.env.USERPROFILE;
  const repoRel = path.join(
    '.tmp-vpr-sync-test',
    `replaces-${process.pid}`,
    'configs',
    'starship.toml',
  );
  const repoFile = path.join(projectRoot(), repoRel);
  try {
    const home = path.join(root, 'home');
    const oldFile = path.join(home, '.config', 'starship', 'starship.toml');
    const newFile = path.join(home, '.config', 'starship', 'config.toml');
    fs.mkdirSync(path.dirname(oldFile), { recursive: true });
    fs.mkdirSync(path.dirname(repoFile), { recursive: true });
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    fs.writeFileSync(oldFile, 'old\n');
    fs.writeFileSync(repoFile, 'new\n');

    await runConfigSync({
      platform: 'macos',
      direction: '2',
      fromDispatch: true,
      items: [
        {
          local: '~/.config/starship/config.toml',
          repo: repoRel,
          backupDir: 'starship',
          replaces: ['~/.config/starship/starship.toml'],
        },
      ],
    });

    assert.equal(fs.readFileSync(newFile, 'utf8'), 'new\n');
    assert.equal(fs.existsSync(oldFile), false);
    const backups = fs.readdirSync(path.join(home, '.backup', 'starship'));
    assert.ok(backups.some((name) => name.startsWith('starship.toml.bak.')));
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.dirname(path.dirname(repoFile)), { recursive: true, force: true });
  }
});
