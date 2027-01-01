import { canceled, error, step, warn } from '../core/log.js';
import { markCliInteractive } from '../core/platform.js';
import { hasFlag, isHelpFlag, stripDashArgs } from '../core/args.js';
import { formatSyncUsage } from '../core/usage.js';
import {
  SYNC_DIRECTION_EXAMPLE,
  SYNC_DIRECTION_RECOVER,
  SYNC_DIRECTION_HINT,
  isRecoverAction,
  isSyncDirection,
  normalizeSyncAction,
  promptSyncDirectionMenu,
} from '../sync/direction.js';
import { runConfigSync } from '../sync/engine.js';
import { runRecoverCommand } from '../sync/recover.js';
import { readSyncItems } from '../sync/pairs.js';
import { runSyncSelectPrompt } from '../sync/select.js';
import { staleBrewRuntimeFiles } from '../pm/brew/mirror.js';
import { staleScoopRuntimeFiles } from '../pm/scoop/deploy.js';
function warnStaleRuntime(platform) {
  const stale = platform === 'macos' ? staleBrewRuntimeFiles() : staleScoopRuntimeFiles();
  if (stale.length === 0) return;
  warn(`${stale.length} runtime helper(s) changed in the repo; re-run "use pm" to redeploy`);
}
function syncArgs(args) {
  const meaningful = stripDashArgs(args);
  return {
    dryRun: hasFlag(meaningful, '--dry-run', '-n'),
    rest: meaningful.filter((arg) => arg !== '--dry-run' && arg !== '-n'),
  };
}
function parseSyncDirection(args) {
  const meaningful = syncArgs(args).rest;
  if (meaningful.length === 0) return null;
  if (isHelpFlag(meaningful)) {
    return '__HELP__';
  }
  for (const arg of meaningful) {
    const direction = normalizeSyncAction(arg);
    if (direction) return direction;
  }
  return '__INVALID__';
}
async function promptSyncDirection(args) {
  const parsed = parseSyncDirection(args);
  if (parsed === '__HELP__') {
    console.log(formatSyncUsage());
    process.exit(0);
  }
  if (parsed === '__INVALID__') {
    error('Invalid sync direction; use 1, 2, 3, backup, restore, or recover');
    console.error(SYNC_DIRECTION_EXAMPLE);
    process.exit(1);
  }
  if (parsed === SYNC_DIRECTION_RECOVER || (parsed && isSyncDirection(parsed))) return parsed;
  try {
    const direction = await promptSyncDirectionMenu();
    if (direction !== SYNC_DIRECTION_RECOVER && !isSyncDirection(direction)) {
      error(`Invalid selection: ${direction}`);
      process.exit(1);
    }
    return direction;
  } catch (err) {
    const code = err?.code;
    if (code === 'CANCELLED') {
      if (!err?.printed) canceled();
      process.exit(130);
    }
    error(`Pass a direction in non-interactive environments: ${SYNC_DIRECTION_HINT}`);
    console.error(SYNC_DIRECTION_EXAMPLE);
    process.exit(1);
  }
}
async function runRecover(args, dryRun, platform) {
  try {
    await runRecoverCommand({ args: syncArgs(args).rest, dryRun, platform });
    return 0;
  } catch (err) {
    if (err?.code === 'CANCELLED') {
      if (!err.printed) canceled();
      return 130;
    }
    error(err.message);
    return 1;
  }
}
export async function runSyncCommand(platform, args) {
  markCliInteractive();
  const { dryRun, rest } = syncArgs(args);
  if (isHelpFlag(rest) && rest.some(isRecoverAction)) {
    console.log(formatSyncUsage());
    return 0;
  }
  if (rest.some(isRecoverAction)) return runRecover(args, dryRun, platform);
  if (process.env.SYNC_SELECT_ALL === '1') {
    const direction = parseSyncDirection(args) || '2';
    if (!isSyncDirection(direction)) {
      error('Invalid sync direction; use 1, 2, 3, backup, restore, or recover');
      return 1;
    }
    const items = readSyncItems(platform, direction, undefined, { defaultsOnly: true });
    step(
      dryRun
        ? direction === '1'
          ? `Preview backup of ${items.length} items`
          : `Preview restore of ${items.length} items`
        : direction === '1'
          ? `Backing up ${items.length} items to the repository...`
          : `Restoring ${items.length} items locally...`,
    );
    await runConfigSync({ platform, direction, fromDispatch: true, dryRun, items });
    if (!dryRun) warnStaleRuntime(platform);
    return 0;
  }
  const direction = await promptSyncDirection(args);
  if (direction === SYNC_DIRECTION_RECOVER) return runRecover(args, dryRun, platform);
  const catalog = readSyncItems(platform, direction);
  let items = catalog.filter((item) => item.defaultSelected);
  if (process.stdin.isTTY && catalog.length > 0) {
    try {
      const lines = await runSyncSelectPrompt({
        direction,
        rawLines: catalog.map((item) => item.rawLine),
      });
      if (lines.length === 0) {
        error('No configuration items to sync');
        return 1;
      }
      const picked = new Set(lines);
      items = catalog.filter((item) => picked.has(item.rawLine));
    } catch (err) {
      if (err?.code === 'CANCELLED') {
        if (!err.printed) canceled();
        return 130;
      }
      error(err?.message || 'File selection failed');
      return 1;
    }
  }
  const message = dryRun
    ? direction === '1'
      ? `Preview backup of ${items.length} items`
      : `Preview restore of ${items.length} items`
    : direction === '1'
      ? `Backing up ${items.length} items to the repository...`
      : `Restoring ${items.length} items locally...`;
  step(message);
  try {
    await runConfigSync({ platform, direction, fromDispatch: true, items, dryRun });
    if (!dryRun) warnStaleRuntime(platform);
    return 0;
  } catch (err) {
    error(err.message);
    return 1;
  }
}
