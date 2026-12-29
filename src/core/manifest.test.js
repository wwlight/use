import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hasMirror,
  hasProfile,
  loadManifest,
  mirrorInstallMode,
  profileLabel,
  resolveProfileArtifact,
  zshPluginsDir,
} from './manifest.js';
import { formatInitUsage, formatPmUsage } from './usage.js';
describe('manifest', () => {
  const common = loadManifest('common');
  const macos = loadManifest('macos');
  const windows = loadManifest('windows');
  it('resolves profiles', () => {
    assert.equal(hasProfile('lite', common), true);
    assert.equal(hasProfile('full', common), true);
    assert.equal(hasProfile('nope', common), false);
    assert.equal(profileLabel('lite', common), 'Lite');
    assert.equal(profileLabel('full', common), 'Full');
    const initUsage = formatInitUsage(common);
    assert.match(initUsage, /use init \[lite\|full\]/);
    assert.match(initUsage, /use init -- lite/);
    assert.match(initUsage, /use init -- full/);
  });
  it('resolves profile artifacts', () => {
    assert.equal(resolveProfileArtifact('macos', 'lite'), macos.brewfileLite);
    assert.equal(resolveProfileArtifact('macos', 'full'), macos.brewfile);
    assert.equal(resolveProfileArtifact('windows', 'lite'), windows.scoopBackupLite);
    assert.equal(resolveProfileArtifact('windows', 'full'), windows.scoopBackup);
    assert.throws(() => resolveProfileArtifact('macos', 'nope'), /profileArtifacts/);
  });
  it('resolves brew mirrors', () => {
    assert.equal(hasMirror('official', macos), true);
    assert.equal(hasMirror('ustc', macos), true);
    assert.equal(hasMirror('tuna', macos), true);
    assert.equal(hasMirror('nope', macos), false);
    const pmUsage = formatPmUsage(macos);
    assert.match(pmUsage, /use pm \[ustc\|tuna\|official\]/);
    assert.match(pmUsage, /use pm -- ustc/);
    assert.match(pmUsage, /use pm -- tuna/);
    assert.match(pmUsage, /use pm -- official/);
    assert.match(pmUsage, /USTC mirror/);
    assert.equal(macos.brewMirrorCatalog, 'configs/macos/brew/mirrors.tsv');
    assert.ok(Array.isArray(macos.brewLiteItems) && macos.brewLiteItems.length > 0);
    assert.deepEqual(
      mirrorInstallMode(macos.brewMirrors.tuna, macos.brewMirrors.official.installScript),
      { mode: 'git', url: macos.brewMirrors.tuna.installGitRepo },
    );
    assert.deepEqual(
      mirrorInstallMode(macos.brewMirrors.ustc, macos.brewMirrors.official.installScript),
      { mode: 'script', url: macos.brewMirrors.ustc.installScript },
    );
    assert.deepEqual(
      mirrorInstallMode(macos.brewMirrors.official, macos.brewMirrors.official.installScript),
      { mode: 'script', url: macos.brewMirrors.official.installScript },
    );
    assert.deepEqual(mirrorInstallMode({}, macos.brewMirrors.official.installScript), {
      mode: 'script',
      url: macos.brewMirrors.official.installScript,
    });
  });
  it('resolves zsh plugins dir', () => {
    assert.equal(zshPluginsDir(common), '~/.zsh/plugins');
    assert.ok(common.directories.includes(common.zshPluginsDir));
  });
});
