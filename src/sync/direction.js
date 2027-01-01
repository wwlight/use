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
const ACTION_ALIASES = new Map([...DIRECTION_ALIASES, ['3', 'recover'], ['recover', 'recover']]);

export const SYNC_DIRECTION_MESSAGE = 'Choose a copy direction';
export const SYNC_DIRECTION_RECOVER = 'recover';
export const SYNC_DIRECTION_CHOICES = [
  { value: SYNC_DIRECTION_BACKUP, label: '1) Back up configuration -> repository' },
  { value: SYNC_DIRECTION_RESTORE, label: '2) Restore configuration -> local machine' },
  { value: SYNC_DIRECTION_RECOVER, label: '3) Recover one file from ~/.backup' },
];
export const SYNC_DIRECTION_HINT =
  '1|backup=备份配置到仓库, 2|restore=恢复配置到本机, 3|recover=从 ~/.backup 写回一个文件';
export const SYNC_DIRECTION_EXAMPLE =
  '示例：use sync backup  |  use sync restore  |  use sync recover';

/** Normalize CLI tokens like `1` / `backup` / `2` / `restore` to canonical `1`|`2`. */
export function normalizeSyncDirection(value) {
  if (value == null) return null;
  const key = String(value).trim().toLowerCase();
  return DIRECTION_ALIASES.get(key) ?? null;
}

export function normalizeSyncAction(value) {
  if (value == null) return null;
  const key = String(value).trim().toLowerCase();
  return ACTION_ALIASES.get(key) ?? null;
}

export function isSyncDirection(value) {
  return normalizeSyncDirection(value) !== null;
}

export function isRecoverAction(value) {
  return normalizeSyncAction(value) === SYNC_DIRECTION_RECOVER;
}

export async function promptSyncDirectionMenu() {
  const direction = await runMenuSelect({
    message: SYNC_DIRECTION_MESSAGE,
    choices: SYNC_DIRECTION_CHOICES,
  });
  const value = normalizeSyncAction(direction);
  if (!value) {
    throw new Error(`Invalid selection: ${direction}`);
  }
  return value;
}
