import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { formatLocalDisplay, projectRoot } from './core/paths.js';
import { staleRestoreLocals } from './commands/doctor.js';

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
    assert.match(result.stdout, /use — 管理个人开发环境/);
    assert.match(result.stdout, /use sync/);
    assert.match(result.stdout, /upgrade/);
    assert.match(result.stdout, /recover/);
    assert.match(result.stdout, /--dry-run/);
    assert.match(result.stdout, /选项：/);
    assert.match(result.stdout, /--no-update/);
    assert.match(result.stdout, /doctor/);
    assert.match(result.stdout, /zsh-tools/);
    assert.match(result.stdout, /用法：/);
    assert.doesNotMatch(result.stdout, /Usage:/);
    if (process.platform === 'darwin') {
      assert.match(result.stdout, /ustc\|tuna\|official/);
      assert.doesNotMatch(result.stdout, /clink/);
      assert.doesNotMatch(result.stdout, /Windows/);
    }
    if (process.platform === 'win32') {
      assert.match(result.stdout, /ghproxy\|ghproxy-net\|ghfast\|official/);
      assert.match(result.stdout, /use upgrade \[-- scoop\|winget\]/);
      assert.match(result.stdout, /clink/);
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
    const readUserPath = () =>
      spawnSync(
        'powershell.exe',
        ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','User')"],
        { encoding: 'utf8' },
      ).stdout;
    const beforePath = process.platform === 'win32' ? readUserPath() : '';
    const result = spawnSync(process.execPath, [bin, 'register'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      env: { ...process.env, USE_BIN_DIR: dir },
    });
    assert.equal(result.status, 0, result.stderr);
    if (process.platform === 'win32') assert.equal(readUserPath(), beforePath);
    const target = path.join(dir, process.platform === 'win32' ? 'use.cmd' : 'use');
    assert.equal(fs.existsSync(target), true);
    if (process.platform === 'win32') {
      const shTarget = path.join(dir, 'use');
      assert.equal(fs.existsSync(shTarget), true);
      assert.match(fs.readFileSync(shTarget, 'utf8'), /bin\/use\.js/);
    } else {
      assert.equal(fs.realpathSync(target), fs.realpathSync(bin));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it(
    'zsh-tools resets the cached tools-init.zsh',
    { skip: process.platform !== 'darwin' && process.platform !== 'win32' },
    () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'use-zsh-tools-'));
      const file = path.join(home, '.zsh', 'functions', 'tools-init.zsh');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'cached\n');
      const result = spawnSync(process.execPath, [bin, 'zsh-tools'], {
        cwd: os.tmpdir(),
        encoding: 'utf8',
        env: { ...process.env, HOME: home, USERPROFILE: home },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(fs.existsSync(file), false);
      fs.rmSync(home, { recursive: true, force: true });
    },
  );

  it('staleRestoreLocals reports missing or changed restore files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'use-doctor-stale-'));
    const repo = path.join(dir, 'zshrc');
    const local = path.join(dir, '.zshrc');
    fs.writeFileSync(repo, 'repo\n');
    fs.writeFileSync(local, 'local\n');
    const stale = staleRestoreLocals(
      [
        { local, repo: 'zshrc', directory: false, defaultSelected: true },
        { local: path.join(dir, 'skip'), repo: 'zshrc', directory: true, defaultSelected: true },
      ],
      dir,
    );
    assert.deepEqual(stale, [formatLocalDisplay(local)]);
    fs.writeFileSync(local, 'repo\n');
    assert.deepEqual(
      staleRestoreLocals([{ local, repo: 'zshrc', directory: false, defaultSelected: true }], dir),
      [],
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('doctor reports environment checks', () => {
    const result = run(['doctor']);
    assert.match(result.stderr, /Node /);
    assert.match(result.stderr, /仓库 /);
    assert.match(result.stderr, /doctor 完成|doctor 发现/);
    if (process.platform === 'win32') assert.match(result.stderr, /winget /);
    assert.ok(result.status === 0 || result.status === 1);
  });
});
