import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

// Windows PowerShell 5.1 footguns (helpers under runtime/scoop/bootstrap + deployed PS).
const ps51Sources = [
  'install.ps1',
  'runtime/scoop/bootstrap/apply.ps1',
  'runtime/scoop/bootstrap/urls.ps1',
  'runtime/scoop/bootstrap/install.ps1',
  'runtime/scoop/bootstrap/git-convert.ps1',
  'runtime/scoop/bootstrap/entry.ps1',
  'runtime/scoop/bootstrap/utils.ps1',
  'runtime/scoop/mirror/hook.ps1',
  'runtime/scoop/mirror/shared.ps1',
  'runtime/scoop/mirror/bucket-repo.ps1',
  'runtime/scoop/services/cli.ps1',
  'runtime/scoop/scoop.ps1',
];
for (const rel of ps51Sources) {
  const src = read(rel);
  assert.ok(!/^[ \t]*\|/m.test(src), `${rel}: leading '|' breaks PS 5.1`);
  assert.ok(!/^[ \t]*(-and|-or)\b/m.test(src), `${rel}: leading -and/-or breaks PS 5.1`);
  assert.ok(!/\?\?/.test(src), `${rel}: ?? is PowerShell 7+`);
  assert.ok(!/\?\.\w/.test(src), `${rel}: ?. is PowerShell 7+`);
  assert.ok(!/(?<!\|)&&(?!&)/.test(src), `${rel}: && statement separator is PowerShell 7+`);
  assert.ok(!/(?<!\|)\|\|(?!\|)/.test(src), `${rel}: || statement separator is PowerShell 7+`);
  assert.ok(!/-AsHashtable\b/.test(src), `${rel}: ConvertFrom-Json -AsHashtable is PowerShell 6+`);
  assert.ok(!/-Parallel\b/.test(src), `${rel}: ForEach -Parallel is PowerShell 7+`);
}

const filter = resolve(root, 'runtime/scoop/mirror/cli.js');
const tracked = Buffer.from("function Start-Download {\n  'upstream'\n}\n", 'utf8');
const hookBody = [
  '',
  '# >>> scoop-mirror',
  "$__scoopCfg = if ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME 'scoop' } else { Join-Path $env:USERPROFILE '.config\\scoop' }",
  ". (Join-Path $__scoopCfg 'mirror\\hook.ps1')",
  '# <<< scoop-mirror',
  '',
].join('\n');
const hooked = Buffer.concat([tracked, Buffer.from(hookBody, 'utf8')]);
function runFilter(mode, input) {
  const result = spawnSync(process.execPath, [filter, mode], { input, encoding: 'buffer' });
  assert.equal(result.status, 0, result.stderr?.toString('utf8') || `${mode} failed`);
  return Buffer.from(result.stdout);
}
assert.deepEqual(runFilter('smudge', tracked), hooked);
assert.deepEqual(runFilter('clean', hooked), tracked);
assert.deepEqual(runFilter('clean', tracked), tracked);
assert.deepEqual(runFilter('smudge', hooked), hooked);

const { hasCurrentHookMarkers } = await import(pathToFileURL(filter).href);
assert.equal(hasCurrentHookMarkers(Buffer.from(hookBody, 'utf8')), true);
assert.equal(
  hasCurrentHookMarkers(
    Buffer.from(
      '\n# >>> scoop-mirror\n. "$env:SCOOP\\config\\scoop-mirror\\hook.ps1"\n# <<< scoop-mirror\n',
      'utf8',
    ),
  ),
  false,
);

console.log('runtime/scoop/contract.test.mjs: ok');
