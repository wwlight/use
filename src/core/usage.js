import { loadManifest } from './manifest.js';
/**
 * Render "用法：use <cmd> [<a>|<b>|...]" plus an aligned choice list and
 * examples. choices: [{ id, label }].
 */
export function formatChoiceUsage(cmd, choices) {
  const keys = choices.map((c) => c.id);
  const pad = Math.max(0, ...keys.map((k) => k.length));
  return [
    `用法：use ${cmd} [${keys.join('|')}]`,
    '',
    ...choices.map((c) => `  ${c.id.padEnd(pad)}  ${c.label}`),
    '',
    '示例：',
    '  ' + `use ${cmd}`,
    ...keys.map((k) => `  use ${cmd} -- ${k}`),
  ].join('\n');
}
export function formatInitUsage(common = loadManifest('common')) {
  const profiles = Object.entries(common.profiles ?? {}).map(([id, cfg]) => ({
    id,
    label: cfg.label || id,
  }));
  return formatChoiceUsage('init', profiles);
}
export function formatPmUsage(macos = loadManifest('macos')) {
  const mirrors = Object.entries(macos.brewMirrors ?? {}).map(([id, cfg]) => ({
    id,
    label: cfg.label || id,
  }));
  return formatChoiceUsage('pm', mirrors);
}
export function formatSyncUsage() {
  return [
    '用法：use sync [1|2|3|backup|restore|recover] [--dry-run]',
    '',
    '  1 / backup    备份配置 -> 仓库',
    '  2 / restore   恢复配置 -> 本机',
    '  3 / recover   从 ~/.backup 选一个文件写回本机',
    '',
    '示例：',
    '  use sync',
    '  use sync backup',
    '  use sync restore',
    '  use sync restore --dry-run',
    '  use sync recover',
    '  use sync -- 1',
    '  use sync -- 2',
  ].join('\n');
}
