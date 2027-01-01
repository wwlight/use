import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { projectRoot } from '../../core/paths.js';

test(
  'official mirror rewrites a non-official Homebrew origin and then leaves it',
  { skip: process.platform === 'win32' },
  () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'use-brew-origin-'));
    const bin = path.join(temp, 'bin');
    const repo = path.join(temp, 'brew-repo');
    fs.mkdirSync(bin);
    fs.mkdirSync(repo);
    assert.equal(spawnSync('git', ['init', '-b', 'main', repo], { encoding: 'utf8' }).status, 0);
    assert.equal(
      spawnSync(
        'git',
        ['-C', repo, 'remote', 'add', 'origin', 'https://mirrors.ustc.edu.cn/brew.git'],
        {
          encoding: 'utf8',
        },
      ).status,
      0,
    );
    const fakeBrew = path.join(bin, 'brew');
    fs.writeFileSync(
      fakeBrew,
      '#!/bin/sh\n[ "$1" = --repository ] && printf "%s\\n" "$FAKE_BREW_REPO"\n',
    );
    fs.chmodSync(fakeBrew, 0o755);

    const mirrorUrl = pathToFileURL(path.join(projectRoot(), 'src/pm/brew/mirror.js')).href;
    const script = `
      import { brewMirrorEnv } from ${JSON.stringify(mirrorUrl)};
      brewMirrorEnv('official');
      brewMirrorEnv('official');
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        XDG_CONFIG_HOME: path.join(temp, '.config'),
        FAKE_BREW_REPO: repo,
      },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const origin = spawnSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
    });
    assert.equal(origin.stdout.trim(), 'https://github.com/Homebrew/brew');
    fs.rmSync(temp, { recursive: true, force: true });
  },
);
