import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { projectRoot } from './core/paths.js';

const root = projectRoot();
const bin = path.join(root, 'bin/use.js');

function run(args, cwd = os.tmpdir()) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

describe('use cli', () => {
  it('prints help from any cwd', () => {
    const result = run(['help']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /use — manage a personal development environment/);
    assert.match(result.stdout, /use sync/);
    assert.match(result.stdout, /--dry-run/);
    assert.match(result.stdout, /use doctor/);
    assert.doesNotMatch(result.stdout, /Usage：/);
    if (process.platform === 'darwin') {
      assert.match(result.stdout, /ustc\|tuna\|official/);
      assert.doesNotMatch(result.stdout, /use clink/);
      assert.doesNotMatch(result.stdout, /Windows/);
    }
    if (process.platform === 'win32') {
      assert.match(result.stdout, /ghproxy\|ghproxy-net\|official/);
      assert.match(result.stdout, /use clink/);
    }
  });

  it('rejects unknown commands', () => {
    const result = run(['not-a-command']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown command: not-a-command/);
  });

  it('install scripts register the PATH entry', () => {
    const sh = fs.readFileSync(path.join(root, 'install.sh'), 'utf8');
    const ps = fs.readFileSync(path.join(root, 'install.ps1'), 'utf8');
    assert.match(sh, /run_cli register/);
    assert.match(sh, /LOCAL_CHECKOUT=1/);
    assert.match(sh, /USE_HOME/);
    assert.match(ps, /CliArgs @\('register'\)/);
    assert.match(ps, /\$LocalCheckout = \$true/);
    assert.match(ps, /USE_HOME/);
  });

  it('register maps use into USE_BIN_DIR', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'use-register-'));
    const result = spawnSync(process.execPath, [bin, 'register'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      env: { ...process.env, USE_BIN_DIR: dir },
    });
    assert.equal(result.status, 0, result.stderr);
    const target = path.join(dir, process.platform === 'win32' ? 'use.cmd' : 'use');
    assert.equal(fs.existsSync(target), true);
    if (process.platform !== 'win32') {
      assert.equal(fs.realpathSync(target), fs.realpathSync(bin));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('doctor reports environment checks', () => {
    const result = run(['doctor']);
    assert.match(result.stderr, /Node /);
    assert.match(result.stderr, /Repository /);
    assert.match(result.stderr, /doctor complete|doctor found/);
    assert.ok(result.status === 0 || result.status === 1);
  });
});
