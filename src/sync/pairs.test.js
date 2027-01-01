import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatLocalDisplay,
  readSyncItems,
  readSyncPairLines,
  syncGroupKey,
} from '../sync/pairs.js';
import { clearManifestCache } from '../core/manifest.js';

function assertContiguousPrefix(displays, prefix) {
  const indexes = displays
    .map((p, i) => (p === prefix || p.startsWith(`${prefix}/`) ? i : -1))
    .filter((i) => i >= 0);
  if (indexes.length === 0) return;
  assert.equal(
    indexes[indexes.length - 1] - indexes[0] + 1,
    indexes.length,
    `${prefix} items should be contiguous: ${displays.join(' | ')}`,
  );
}

test('lite profile drops items marked lite:false', () => {
  clearManifestCache();
  const lite = readSyncItems('macos', '2', 'lite');
  const full = readSyncItems('macos', '2', 'full');
  assert.equal(
    lite.some((entry) => entry.repo === 'configs/common/opencode'),
    false,
  );
  assert.equal(
    full.some((entry) => entry.repo === 'configs/common/opencode'),
    true,
  );
});

test('unchecked items stay in the menu and drop out of the default sync', () => {
  clearManifestCache();
  const menu = readSyncItems('macos', '2');
  const defaults = readSyncItems('macos', '2', undefined, { defaultsOnly: true });
  assert.equal(
    menu.find((entry) => entry.repo === 'configs/common/opencode')?.defaultSelected,
    false,
  );
  assert.equal(
    defaults.some((entry) => entry.repo === 'configs/common/opencode'),
    false,
  );
  assert.equal(
    menu.find((entry) => entry.repo === 'configs/common/cursor/rules')?.defaultSelected,
    false,
  );
  assert.equal(
    defaults.some((entry) => entry.repo.startsWith('configs/common/cursor/')),
    false,
  );
  assert.ok(defaults.some((entry) => entry.repo === 'configs/common/agents/skill-lock.json'));
});

test('readSyncPairLines excludes restoreOnly on backup direction', () => {
  clearManifestCache();
  const lines = readSyncPairLines('macos', '1');
  assert.ok(lines.length > 0);
  assert.equal(
    lines.some((line) => line.includes('mirror-cli.zsh')),
    false,
  );
  assert.equal(
    lines.some((line) => line.includes('.bashrc')),
    false,
  );
  assert.equal(
    lines.some((line) => line.includes('.bash_profile')),
    false,
  );
  assert.equal(
    lines.some((line) => line.includes('.zshenv')),
    false,
  );
});
test('runtime pm helpers are not part of config sync', () => {
  clearManifestCache();
  const mac = readSyncPairLines('macos', '2');
  assert.equal(
    mac.some((line) => line.includes('mirror-cli.zsh')),
    false,
  );
  assert.equal(
    mac.some((line) => line.includes('mirrors.tsv')),
    false,
  );
  assert.ok(mac.some((line) => line.includes('.zshrc')));
  assert.ok(mac.some((line) => line.includes('.gitconfig')));
  const win = readSyncPairLines('windows', '2');
  assert.equal(
    win.some((line) => line.includes('runtime/scoop/')),
    false,
  );
  assert.equal(
    win.some((line) => line.includes('{scoopConfigDir}/')),
    false,
  );
  assert.ok(win.some((line) => line.includes('.zshrc')));
  assert.ok(win.some((line) => line.includes('.gitconfig')));
  assert.ok(win.some((line) => line.includes('persist/tealdeer/config.toml')));
  assert.equal(
    win.some((line) => line.includes('apps/tealdeer/current/config.toml')),
    false,
  );
});

test('syncGroupKey buckets home path prefixes', () => {
  assert.equal(syncGroupKey('~/.zshrc'), '0:~');
  assert.equal(syncGroupKey('~/.bashrc'), '0:~');
  assert.equal(syncGroupKey('~/.zsh/functions/utils.zsh'), '1:~/.zsh');
  assert.equal(syncGroupKey('~/.config/scoop/scoop.ps1'), '2:~/.config');
  assert.equal(syncGroupKey('~/Documents/PowerShell/profile.ps1'), '3:~/Documents');
  assert.ok(syncGroupKey('D:/SoftwareApps/Scoop/persist/x').startsWith('9:other:'));
});

test('readSyncItems groups ~/.zsh and ~/.config contiguously on windows', () => {
  clearManifestCache();
  const displays = readSyncItems('windows', '2').map((item) => formatLocalDisplay(item.local));
  assertContiguousPrefix(displays, '~/.zsh');
  assertContiguousPrefix(displays, '~/.config');
  const zshIdx = displays.findIndex((p) => p.startsWith('~/.zsh/') || p === '~/.zsh');
  const configIdx = displays.findIndex((p) => p.startsWith('~/.config/') || p === '~/.config');
  const homeDotIdx = displays.findIndex((p) => p === '~/.zshrc' || p === '~/.bashrc');
  assert.ok(homeDotIdx >= 0);
  assert.ok(zshIdx >= 0);
  assert.ok(configIdx >= 0);
  assert.ok(homeDotIdx < zshIdx);
  assert.ok(zshIdx < configIdx);
});

test('readSyncItems groups ~/.zsh and ~/.config contiguously on macos', () => {
  clearManifestCache();
  const displays = readSyncItems('macos', '2').map((item) => formatLocalDisplay(item.local));
  assertContiguousPrefix(displays, '~/.zsh');
  assertContiguousPrefix(displays, '~/.config');
});

test('sync backupDir and basename pairs are unique', () => {
  clearManifestCache();
  for (const platform of ['macos', 'windows']) {
    const seen = new Map();
    for (const item of readSyncItems(platform, '2')) {
      for (const local of [item.local, ...item.replaces]) {
        const id = `${item.backupDir}/${local.replace(/\\/g, '/').split('/').pop()}`;
        assert.equal(
          seen.has(id),
          false,
          `${platform} ${id} maps to both ${seen.get(id)} and ${local}`,
        );
        seen.set(id, local);
      }
    }
  }
});

test('sync items declare backupDir', () => {
  clearManifestCache();
  for (const platform of ['macos', 'windows']) {
    for (const item of readSyncItems(platform, '2')) {
      assert.ok(item.backupDir, `${platform} ${item.local}`);
      for (const local of item.replaces) {
        assert.equal(typeof local, 'string', `${platform} ${local}`);
      }
    }
  }
});
