import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { projectRoot } from './paths.js';

function runInterrupted(childSource) {
  const execUrl = JSON.stringify(pathToFileURL(path.join(projectRoot(), 'src/core/exec.js')).href);
  const script = `
    import { runCommand } from ${execUrl};
    runCommand(process.execPath, ['-e', ${JSON.stringify(childSource)}]);
    console.log('continued');
  `;
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
}

test('runCommand stops when the child exits 130', () => {
  const result = runInterrupted('process.exit(130)');
  assert.equal(result.status, 130);
  assert.equal(result.stdout.includes('continued'), false);
});

test(
  'runCommand stops when the child dies on SIGINT',
  { skip: process.platform === 'win32' },
  () => {
    const result = runInterrupted('process.kill(process.pid, "SIGINT")');
    assert.equal(result.status, 130);
    assert.equal(result.stdout.includes('continued'), false);
  },
);

test('runCommand returns after a timeout instead of treating it as SIGTERM', () => {
  const execUrl = JSON.stringify(pathToFileURL(path.join(projectRoot(), 'src/core/exec.js')).href);
  const script = `
    import { runCommand } from ${execUrl};
    const result = runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 50 });
    if (result.error?.code !== 'ETIMEDOUT') process.exit(2);
    console.log('continued');
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout.includes('continued'), true);
});
