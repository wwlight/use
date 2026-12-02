import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  quoteCmdArg,
  readSkillLock,
  runSkillsCommand,
  skillLockLocal,
  windowsCmdLine,
} from './skills.js';

const command = { cmd: 'skills', baseArgs: [] };

function writeLock(file, skills) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 3, skills }));
}

test('skill lock path comes from the common manifest', () => {
  assert.equal(skillLockLocal(), '~/.agents/.skill-lock.json');
});

test('readSkillLock rejects a missing, invalid, or empty lock', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-skills-lock-'));
  const lock = path.join(root, '.skill-lock.json');
  try {
    assert.throws(() => readSkillLock(lock), /not found/);
    fs.writeFileSync(lock, '{');
    assert.throws(() => readSkillLock(lock), /not valid JSON/);
    fs.writeFileSync(lock, '{"skills":{}}');
    assert.throws(() => readSkillLock(lock), /no skills/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('quoteCmdArg keeps shell metacharacters inside quotes', () => {
  assert.equal(quoteCmdArg('a&b%c'), '"a&b%%c"');
});

test('windowsCmdLine wraps the full command so cmd /c keeps inner quotes', () => {
  assert.equal(
    windowsCmdLine('npx.cmd', ['--yes', 'skills', '--version']),
    '""npx.cmd" "--yes" "skills" "--version""',
  );
});

test('runSkillsCommand prunes unlocked directories and updates from the lock', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-skills-run-'));
  const skillsDir = path.join(root, 'skills');
  const lock = path.join(root, '.skill-lock.json');
  try {
    writeLock(lock, {
      archify: { source: 'tt-a1i/archify' },
      teach: { source: 'mattpocock/skills' },
      'grill-me': { source: 'mattpocock/skills' },
    });
    fs.mkdirSync(path.join(skillsDir, 'archify'), { recursive: true });
    fs.mkdirSync(path.join(skillsDir, 'stale'), { recursive: true });
    fs.mkdirSync(path.join(skillsDir, '.cache'), { recursive: true });
    const calls = [];
    const code = await runSkillsCommand([], {
      lockPath: lock,
      skillsDir,
      command,
      probe: async () => true,
      run: (cmd, args) => {
        calls.push([cmd, args]);
        return true;
      },
    });
    assert.equal(code, 0);
    assert.equal(fs.existsSync(path.join(skillsDir, 'stale')), false);
    assert.equal(fs.existsSync(path.join(skillsDir, '.cache')), true);
    assert.deepEqual(calls, [['skills', ['update', '-g', '-y']]]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runSkillsCommand does not prune until update can start', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpr-skills-fail-'));
  const skillsDir = path.join(root, 'skills');
  const lock = path.join(root, '.skill-lock.json');
  const extra = path.join(skillsDir, 'extra');
  try {
    fs.mkdirSync(extra, { recursive: true });
    fs.writeFileSync(lock, '{"skills":{}}');
    assert.equal(
      await runSkillsCommand([], {
        lockPath: lock,
        skillsDir,
        command,
        probe: async () => true,
        run: () => true,
      }),
      1,
    );
    assert.equal(fs.existsSync(extra), true);

    writeLock(lock, { one: { source: 'a/one' } });
    let called = false;
    assert.equal(
      await runSkillsCommand([], {
        lockPath: lock,
        skillsDir,
        command,
        probe: async () => false,
        run: () => {
          called = true;
          return true;
        },
      }),
      1,
    );
    assert.equal(called, false);
    assert.equal(fs.existsSync(extra), true);

    const code = await runSkillsCommand([], {
      lockPath: lock,
      skillsDir,
      command,
      probe: async () => true,
      run: () => false,
    });
    assert.equal(code, 1);
    assert.equal(fs.existsSync(extra), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
