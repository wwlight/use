import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runRepoUpdateCommand, repoUrl } from './repo-update.js';

function git(cwd, args, opts = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return (r.stdout || '').trim();
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    // ignore
  }
}

function normalizeEol(text) {
  return String(text).replace(/\r\n/g, '\n');
}

/** Build a remote whose origin is the *local* test repo, mirroring the use repo. */
function makeUseRepo(root) {
  const remote = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  spawnSync('git', ['init', '--bare', '-b', 'main', remote], { encoding: 'utf8' });
  git(work, ['init', '-b', 'main']);
  git(work, ['config', 'user.email', 'test@example.com']);
  git(work, ['config', 'user.name', 'test']);
  fs.writeFileSync(path.join(work, 'app.txt'), 'v1\n');
  fs.mkdirSync(path.join(work, 'manifests'), { recursive: true });
  fs.writeFileSync(path.join(work, 'manifests', 'common.json'), '{}\n');
  git(work, ['add', '.']);
  git(work, ['commit', '-m', 'v1']);
  git(work, ['remote', 'add', 'origin', remote]);
  git(work, ['push', '-u', 'origin', 'main']);
  return { remote, work, url: pathToFileURL(remote).href };
}

describe('repo-update', () => {
  it('repoUrl is declared in common manifest', () => {
    assert.match(repoUrl(), /^https:\/\/github\.com\//);
  });

  it('updates an existing git checkout in place', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-repo-update-'));
    try {
      const { work, url } = makeUseRepo(root);
      const checkout = path.join(root, 'checkout');
      git(root, ['clone', url, checkout]);
      assert.equal(normalizeEol(fs.readFileSync(path.join(checkout, 'app.txt'), 'utf8')), 'v1\n');

      // The manifest repo is github.com, but repo-update reads the origin
      // remote, so a local test checkout resolves against it.
      fs.writeFileSync(path.join(work, 'app.txt'), 'v2\n');
      git(work, ['add', '.']);
      git(work, ['commit', '-m', 'v2']);
      git(work, ['push']);
      const remoteHead = git(work, ['rev-parse', 'HEAD']);

      await runRepoUpdateCommand(checkout);
      assert.equal(normalizeEol(fs.readFileSync(path.join(checkout, 'app.txt'), 'utf8')), 'v2\n');
      assert.equal(git(checkout, ['rev-parse', 'HEAD']), remoteHead);
    } finally {
      cleanup(root);
    }
  });

  it('refuses to reset a checkout with uncommitted tracked changes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-repo-update-dirty-'));
    try {
      const { url } = makeUseRepo(root);
      const checkout = path.join(root, 'checkout');
      git(root, ['clone', url, checkout]);
      fs.writeFileSync(path.join(checkout, 'app.txt'), 'dirty\n');
      await assert.rejects(() => runRepoUpdateCommand(checkout), /uncommitted changes/);
      assert.equal(
        normalizeEol(fs.readFileSync(path.join(checkout, 'app.txt'), 'utf8')),
        'dirty\n',
      );
    } finally {
      cleanup(root);
    }
  });

  it('updates an unmodified zip checkout after origin/main moves', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-repo-update-zip-'));
    try {
      const { work, url } = makeUseRepo(root);
      const checkout = path.join(root, 'zip');
      fs.mkdirSync(path.join(checkout, 'manifests'), { recursive: true });
      fs.writeFileSync(path.join(checkout, 'app.txt'), 'v1\n');
      fs.writeFileSync(path.join(checkout, 'manifests', 'common.json'), '{}\n');
      git(checkout, ['init', '-b', 'main']);
      git(checkout, ['remote', 'add', 'origin', url]);

      fs.writeFileSync(path.join(work, 'app.txt'), 'v2\n');
      git(work, ['add', '.']);
      git(work, ['commit', '-m', 'v2']);
      git(work, ['push']);

      await runRepoUpdateCommand(checkout);
      assert.equal(normalizeEol(fs.readFileSync(path.join(checkout, 'app.txt'), 'utf8')), 'v2\n');
    } finally {
      cleanup(root);
    }
  });

  it('refuses to reset a zip checkout with local edits', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-repo-update-zip-dirty-'));
    try {
      const { url } = makeUseRepo(root);
      const checkout = path.join(root, 'zip');
      fs.mkdirSync(path.join(checkout, 'manifests'), { recursive: true });
      fs.writeFileSync(path.join(checkout, 'app.txt'), 'edited\n');
      fs.writeFileSync(path.join(checkout, 'manifests', 'common.json'), '{}\n');
      git(checkout, ['init', '-b', 'main']);
      git(checkout, ['remote', 'add', 'origin', url]);

      await assert.rejects(() => runRepoUpdateCommand(checkout), /local changes/);
      assert.equal(
        normalizeEol(fs.readFileSync(path.join(checkout, 'app.txt'), 'utf8')),
        'edited\n',
      );
    } finally {
      cleanup(root);
    }
  });

  it('refuses a directory that is not a use checkout', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-repo-update-foreign-'));
    try {
      fs.writeFileSync(path.join(root, 'keep.txt'), 'keep\n');
      await assert.rejects(() => runRepoUpdateCommand(root), /Not a use checkout/);
      assert.equal(fs.existsSync(path.join(root, '.git')), false);
      assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'keep\n');
    } finally {
      cleanup(root);
    }
  });
});
