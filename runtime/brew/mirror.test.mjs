import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const helper = path.join(root, 'runtime/brew/mirror-cli.zsh');
const catalog = path.join(root, 'configs/macos/brew/mirrors.tsv');

function catalogMirror(id) {
  const line = fs
    .readFileSync(catalog, 'utf8')
    .split(/\r?\n/)
    .find((row) => row.startsWith(`${id}\t`));
  assert.ok(line, `mirrors.tsv missing ${id}`);
  const [, , apiDomain, , brewGitRemote] = line.split('\t');
  return { apiDomain, brewGitRemote };
}

const bashProbe = spawnSync('bash', ['-c', 'exit 0'], { encoding: 'utf8' });
if (bashProbe.error || bashProbe.status !== 0) {
  console.log('brew/mirror.test.mjs: ok (skip e2e — bash unavailable)');
  process.exit(0);
}

const ustc = catalogMirror('ustc');
const tuna = catalogMirror('tuna');
const official = catalogMirror('official');

// End-to-end wrapper behavior in a temp HOME.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'use-brew-mirror-'));
const bin = path.join(temp, 'bin');
const homebrewDir = path.join(temp, '.config/homebrew');
fs.mkdirSync(bin);
fs.mkdirSync(homebrewDir, { recursive: true });
// Normalize CRLF so bash/zsh header checks work on Windows checkouts.
fs.writeFileSync(
  path.join(homebrewDir, 'mirrors.tsv'),
  fs.readFileSync(catalog, 'utf8').replace(/\r\n/g, '\n'),
);
fs.copyFileSync(helper, path.join(homebrewDir, 'mirror-cli.zsh'));
const fakeBrew = path.join(bin, 'brew');
const brewRepo = path.join(temp, 'brew-repo');
fs.mkdirSync(brewRepo);
assert.equal(spawnSync('git', ['init', '-b', 'main', brewRepo], { encoding: 'utf8' }).status, 0);
assert.equal(
  spawnSync('git', ['-C', brewRepo, 'remote', 'add', 'origin', ustc.brewGitRemote], {
    encoding: 'utf8',
  }).status,
  0,
);
fs.writeFileSync(
  fakeBrew,
  '#!/bin/sh\n[ "$1" = shellenv ] && printf "export PATH=/fake/homebrew/bin:$PATH\\n"\n[ "$1" = --repository ] && printf "%s\\n" "$FAKE_BREW_REPO"\n',
);
fs.chmodSync(fakeBrew, 0o755);
fs.writeFileSync(path.join(temp, '.zprofile'), 'export KEEP_THIS_SETTING=yes\n');

const script = `
set -eu
source "$HELPER"
export HOMEBREW_API_DOMAIN=old-api
export HOMEBREW_BOTTLE_DOMAIN=old-bottle
export HOMEBREW_BREW_GIT_REMOTE=old-git

brew mirror ustc >/dev/null
test "$USE_HOMEBREW_MIRROR" = ustc
test "$HOMEBREW_API_DOMAIN" = "$USTC_API"

brew mirror tuna >/dev/null
test "$USE_HOMEBREW_MIRROR" = tuna
test "$HOMEBREW_BREW_GIT_REMOTE" = "$TUNA_GIT"

unset USE_HOMEBREW_MIRROR
rm -f "$XDG_CONFIG_HOME/homebrew/mirror.zsh"
brew mirror official >/dev/null
test "$USE_HOMEBREW_MIRROR" = official
test -z "\${HOMEBREW_API_DOMAIN+x}"
test -z "\${HOMEBREW_BREW_GIT_REMOTE+x}"
test "$(git -C "$FAKE_BREW_REPO" remote get-url origin)" = "$OFFICIAL_GIT"
brew mirror official >/dev/null
test "$(git -C "$FAKE_BREW_REPO" remote get-url origin)" = "$OFFICIAL_GIT"
brew mirror status | grep -q "Active Homebrew mirror: official"

brew shellenv | grep -q '/fake/homebrew/bin'

if [[ ! -x /opt/homebrew/bin/brew && ! -x /usr/local/bin/brew ]]; then
  OLD_PATH="$PATH"
  export PATH=/usr/bin:/bin
  unset -f brew 2>/dev/null || true
  source "$HELPER"
  ! _brew_mirror_find_brew >/dev/null 2>&1
  ec=0
  brew update >/dev/null 2>&1 || ec=$?
  test "$ec" -eq 127
  export PATH="$OLD_PATH"
fi

mkdir -p "$HOME/.zsh/functions"
printf '# legacy\\n' > "$HOME/.zsh/functions/brew-mirror.zsh"
printf '# legacy-home\\n' > "$XDG_CONFIG_HOME/homebrew/manage.zsh"
printf '# legacy-prev\\n' > "$XDG_CONFIG_HOME/homebrew/brew-mirror.zsh"
source "$HELPER"
test ! -e "$HOME/.zsh/functions/brew-mirror.zsh"
test ! -e "$XDG_CONFIG_HOME/homebrew/manage.zsh"
test ! -e "$XDG_CONFIG_HOME/homebrew/brew-mirror.zsh"
`;
const result = spawnSync('bash', ['-c', script], {
  encoding: 'utf8',
  env: {
    ...process.env,
    HELPER: helper,
    HOME: temp,
    PATH: `${bin}:${process.env.PATH}`,
    XDG_CONFIG_HOME: path.join(temp, '.config'),
    USTC_API: ustc.apiDomain,
    TUNA_GIT: tuna.brewGitRemote,
    OFFICIAL_GIT: official.brewGitRemote,
    FAKE_BREW_REPO: brewRepo,
  },
});
assert.equal(result.status, 0, result.stderr || result.stdout);

const profile = fs.readFileSync(path.join(temp, '.zprofile'), 'utf8');
assert.match(profile, /export KEEP_THIS_SETTING=yes/);
assert.equal((profile.match(/# >>> use-homebrew/g) || []).length, 1);
assert.match(profile, /mirror-cli\.zsh/);
assert.match(profile, /eval "\$\([^)]+\/brew shellenv\)"/);
assert.ok(!profile.includes('manage.zsh'));

const persisted = fs.readFileSync(path.join(temp, '.config/homebrew/mirror.zsh'), 'utf8');
assert.match(persisted, /export USE_HOMEBREW_MIRROR=official/);
assert.match(persisted, /unset HOMEBREW_API_DOMAIN/);
assert.match(persisted, /unset HOMEBREW_BREW_GIT_REMOTE/);

fs.writeFileSync(
  path.join(temp, '.zprofile'),
  '# >>> use-homebrew\nexport KEEP_THIS_SETTING=yes\n',
);
const refuse = spawnSync('bash', ['-c', 'source "$HELPER"; brew mirror tuna'], {
  encoding: 'utf8',
  env: {
    ...process.env,
    HELPER: helper,
    HOME: temp,
    PATH: `${bin}:${process.env.PATH}`,
    XDG_CONFIG_HOME: path.join(temp, '.config'),
  },
});
assert.notEqual(refuse.status, 0);
assert.match(String(refuse.stderr || ''), /incomplete/);

fs.rmSync(temp, { recursive: true, force: true });
console.log('brew/mirror.test.mjs: ok');
