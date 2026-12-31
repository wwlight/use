/**
 * Shared sync-direction text and interactive entry point.
 */
import { runMenuSelect } from '../lib/menu-select.js';

/** Canonical directions used throughout the sync pipeline. */
export const SYNC_DIRECTION_BACKUP = '1';
export const SYNC_DIRECTION_RESTORE = '2';

const DIRECTION_ALIASES = new Map([
  ['1', SYNC_DIRECTION_BACKUP],
  ['backup', SYNC_DIRECTION_BACKUP],
  ['2', SYNC_DIRECTION_RESTORE],
  ['restore', SYNC_DIRECTION_RESTORE],
]);

export const SYNC_DIRECTION_MESSAGE = 'Choose a copy direction';
export const SYNC_DIRECTION_CHOICES = [
  { value: SYNC_DIRECTION_BACKUP, label: '1) Back up configuration -> repository' },
  { value: SYNC_DIRECTION_RESTORE, label: '2) Restore configuration -> local machine' },
];
export const SYNC_DIRECTION_HINT = '1|backup=备份配置到仓库, 2|restore=恢复配置到本机';
export const SYNC_DIRECTION_EXAMPLE = '示例：use sync backup  |  use sync restore  |  use sync 2';

/** Normalize CLI tokens like `1` / `backup` / `2` / `restore` to canonical `1`|`2`. */
export function normalizeSyncDirection(value) {
  if (value == null) return null;
  const key = String(value).trim().toLowerCase();
  return DIRECTION_ALIASES.get(key) ?? null;
}

export function isSyncDirection(value) {
  return normalizeSyncDirection(value) !== null;
}

export async function promptSyncDirectionMenu() {
  const direction = await runMenuSelect({
    message: SYNC_DIRECTION_MESSAGE,
    choices: SYNC_DIRECTION_CHOICES,
  });
  const value = normalizeSyncDirection(direction);
  if (!value) {
    throw new Error(`Invalid selection: ${direction}`);
  }
  return value;
}
