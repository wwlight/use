/**
 * `use repo-update` — update an existing checkout of this repository in place.
 *
 * The installers keep the initial fetch (no repo yet -> no CLI to run), but
 * delegate the update/heal path here so the mirror-fallback + reset logic is
 * shared with git.js instead of being re-implemented in install.sh / install.ps1.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { success, warn } from '../core/log.js';
import { loadManifest } from '../core/manifest.js';
import {
  checkoutHasTrackedChanges,
  githubRepoCandidates,
  runGitAsync,
  stripGithubAccelPrefix,
} from '../core/git.js';
import { runWithSpinner } from '../core/spinner.js';
import { projectRoot } from '../core/paths.js';

export function repoUrl() {
  const common = loadManifest('common');
  const url = String(common.repo || '').trim();
  if (!url) throw new Error('common manifest is missing repo');
  return url;
}

function isUseCheckout(targetDir) {
  return fs.existsSync(path.join(targetDir, 'manifests', 'common.json'));
}

/** Convert a zip checkout (no .git) into a git repo tracking the canonical origin. */
function convertToGitRepo(targetDir) {
  if (fs.existsSync(path.join(targetDir, '.git'))) return true;
  const init = spawnSync('git', ['-C', targetDir, 'init'], { stdio: 'ignore' });
  if (init.status !== 0) return false;
  const remote = spawnSync('git', ['-C', targetDir, 'remote', 'add', 'origin', repoUrl()], {
    stdio: 'ignore',
  });
  if (remote.status !== 0) return false;
  return true;
}

/** Fetch origin/main via accel mirrors then official. Leave origin on the bare URL. */
async function fetchOriginMain(targetDir) {
  const origin = spawnSync('git', ['-C', targetDir, 'remote', 'get-url', 'origin'], {
    encoding: 'utf8',
  }).stdout.trim();
  const base = stripGithubAccelPrefix(origin || repoUrl());
  let lastMessage = '';
  for (const url of githubRepoCandidates(base)) {
    spawnSync('git', ['-C', targetDir, 'remote', 'set-url', 'origin', url], { stdio: 'ignore' });
    const result = await runWithSpinner(`Syncing ${safeHost(url)} ...`, async () => {
      return runGitAsync(targetDir, ['fetch', '--prune', 'origin', 'main']);
    });
    if (!result.ok) {
      lastMessage = result.message;
      continue;
    }
    if (url !== base)
      spawnSync('git', ['-C', targetDir, 'remote', 'set-url', 'origin', base], { stdio: 'ignore' });
    return true;
  }
  warn(lastMessage ? `Sync failed: ${lastMessage}` : 'Sync failed');
  return false;
}

function safeHost(url) {
  try {
    return new URL(url).host || 'remote';
  } catch {
    return 'remote';
  }
}

function checkoutHasCommits(dir) {
  return (
    spawnSync('git', ['-C', dir, 'rev-parse', '--verify', 'HEAD'], { stdio: 'ignore' }).status === 0
  );
}

/** Zip heals have no commits; a matching origin/main tree means the files were not edited. */
function zipCheckoutMatchesOriginHistory(dir) {
  const indexFile = path.join(dir, '.git', 'use-repo-update-index');
  const env = { ...process.env, GIT_INDEX_FILE: indexFile };
  try {
    const add = spawnSync('git', ['-C', dir, 'add', '-A'], { env, stdio: 'ignore' });
    if (add.status !== 0) throw new Error('Could not read zip checkout files');
    const tree = spawnSync('git', ['-C', dir, 'write-tree'], { env, encoding: 'utf8' });
    if (tree.status !== 0) throw new Error('Could not fingerprint zip checkout');
    const want = String(tree.stdout || '').trim();
    const list = spawnSync('git', ['-C', dir, 'rev-list', 'origin/main'], { encoding: 'utf8' });
    if (list.status !== 0) throw new Error('Could not read origin/main history');
    for (const commit of String(list.stdout || '').split(/\r?\n/)) {
      if (!commit) continue;
      const got = spawnSync('git', ['-C', dir, 'rev-parse', `${commit}^{tree}`], {
        encoding: 'utf8',
      });
      if (got.status === 0 && String(got.stdout || '').trim() === want) return true;
    }
    return false;
  } finally {
    fs.rmSync(indexFile, { force: true });
  }
}

/**
 * Update the checkout at `targetDir` (default: project root) to origin/main.
 * Returns 0 on success. Non-git (zip) checkouts are healed into git first.
 */
export async function runRepoUpdateCommand(targetDir = projectRoot()) {
  const abs = path.resolve(targetDir || projectRoot());
  if (!fs.existsSync(abs)) throw new Error(`Checkout not found: ${abs}`);
  if (!isUseCheckout(abs)) {
    throw new Error(`Not a use checkout: ${abs}`);
  }
  if (!convertToGitRepo(abs)) {
    throw new Error(`Failed to convert ${abs} to a git checkout`);
  }
  if (checkoutHasTrackedChanges(abs)) {
    throw new Error('Checkout has uncommitted changes; commit or stash them before repo-update');
  }
  if (!(await fetchOriginMain(abs))) {
    throw new Error('Failed to fetch remote repository');
  }
  if (!checkoutHasCommits(abs) && !zipCheckoutMatchesOriginHistory(abs)) {
    throw new Error('Zip checkout has local changes; copy them aside before repo-update');
  }
  const reset = await runGitAsync(abs, ['reset', '--hard', 'origin/main']);
  if (!reset.ok) {
    throw new Error(`Failed to reset local repository: ${reset.message || ''}`);
  }
  success('Repository synced with origin/main');
  return 0;
}
