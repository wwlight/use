import { loadManifest } from './manifest.js';
/**
 * Render "Usage: use <cmd> [<a>|<b>|...]" plus an aligned choice list and
 * examples. choices: [{ id, label }].
 */
export function formatChoiceUsage(cmd, choices) {
  const keys = choices.map((c) => c.id);
  const pad = Math.max(0, ...keys.map((k) => k.length));
  return [
    `Usage: use ${cmd} [${keys.join('|')}]`,
    '',
    ...choices.map((c) => `  ${c.id.padEnd(pad)}  ${c.label}`),
    '',
    'Examples:',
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
    'Usage: use sync [1|2|backup|restore] [--dry-run]',
    '',
    '  1 / backup   Back up configuration -> repository',
    '  2 / restore  Restore configuration -> local machine',
    '',
    'Examples:',
    '  use sync',
    '  use sync backup',
    '  use sync restore',
    '  use sync restore --dry-run',
    '  use sync -- 1',
    '  use sync -- 2',
  ].join('\n');
}
