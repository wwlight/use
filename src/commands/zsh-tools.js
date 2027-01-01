import fs from 'node:fs';
import { success } from '../core/log.js';
import { expandPath, formatLocalDisplay, homeDir } from '../core/paths.js';

export function toolsInitPath(home = homeDir()) {
  return expandPath('~/.zsh/functions/tools-init.zsh', { home });
}

export function runZshToolsCommand() {
  const file = toolsInitPath();
  fs.rmSync(file, { force: true });
  success(`已重置 ${formatLocalDisplay(file)}`);
  return 0;
}
