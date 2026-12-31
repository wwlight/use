import { spawnSync } from 'node:child_process';
import readline from 'node:readline';
import { skip, step, success, warn } from '../core/log.js';
import { loadManifest } from '../core/manifest.js';
import { markCliInteractive } from '../core/platform.js';
function gitAvailable() {
  return spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
}
function gitConfig(args) {
  const result = spawnSync('git', ['config', '--global', ...args], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`git config --global ${args.join(' ')} failed`);
}
function defaultCredentialHelper() {
  if (process.platform === 'darwin') return 'osxkeychain';
  if (process.platform === 'win32') return 'manager';
  return 'cache';
}
function credentialHelper(git) {
  const configured = String(git.credentialHelper ?? '').trim();
  if (configured && configured !== 'store') return configured;
  return defaultCredentialHelper();
}
function hasGitIdentity() {
  const name = spawnSync('git', ['config', '--global', '--get', 'user.name'], { stdio: 'ignore' });
  const email = spawnSync('git', ['config', '--global', '--get', 'user.email'], {
    stdio: 'ignore',
  });
  return name.status === 0 && email.status === 0;
}
async function readTty(prompt) {
  if (!process.stdin.isTTY) return null;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await new Promise((resolve) => {
      rl.question(prompt, (answer) => resolve(answer));
    });
  } finally {
    rl.close();
  }
}
export async function runGitSetupCommand(_args = [], _options = {}) {
  markCliInteractive();
  step('Configuring Git...');
  if (!gitAvailable()) {
    warn('Git is not installed; skipping Git configuration');
    return 0;
  }
  const git = loadManifest('common').git ?? {};
  gitConfig(['init.defaultBranch', String(git.defaultBranch ?? 'main')]);
  gitConfig(['core.ignorecase', String(git.ignorecase ?? false)]);
  gitConfig(['pull.rebase', String(git.pullRebase ?? true)]);
  gitConfig(['--replace-all', 'safe.directory', String(git.safeDirectory ?? '*')]);
  gitConfig(['credential.helper', credentialHelper(git)]);
  if (hasGitIdentity()) {
    success('Git username and email are already configured');
    return 0;
  }
  const skipConfig = await readTty(
    'Skip Git username and email configuration? (y/n) [default: n]: ',
  );
  if (skipConfig === null) {
    skip('Non-interactive environment; skipping Git username and email configuration');
    return 0;
  }
  if (skipConfig.trim().toLowerCase() === 'y') return 0;
  const username = (await readTty('Enter Git username: '))?.replace(/\r/g, '').trim();
  if (!username) throw new Error('Git username was not provided');
  gitConfig(['user.name', username]);
  const email = (await readTty('Enter Git email: '))?.replace(/\r/g, '').trim();
  if (!email) throw new Error('Git email was not provided');
  gitConfig(['user.email', email]);
  success('Git configuration complete');
  return 0;
}
