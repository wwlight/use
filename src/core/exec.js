import { spawnSync } from 'node:child_process';
import { stripDashArgs } from './args.js';
export function exitStatus(result) {
  return result?.status ?? 1;
}
/**
 * Build a shell command line (avoids Node DEP0190, which fires when an args
 * array is passed alongside shell:true since args are only concatenated).
 */
export function buildShellCommandLine(command, args = []) {
  return [String(command), ...args]
    .map((part) => {
      const s = String(part);
      if (!/[\s"]/.test(s)) return s;
      // Trust already-quoted fragments (e.g. `install.cmd "C:\path"`).
      if (s.includes('"')) return s;
      return `"${s}"`;
    })
    .join(' ');
}
function abortIfInterrupted(result) {
  // spawnSync returns before the CLI SIGINT handler can run, so abort here.
  // Timeout also kills with SIGTERM; leave that result for the caller.
  if (result.error?.code !== 'ETIMEDOUT') {
    if (result.signal === 'SIGINT' || result.status === 130) process.exit(130);
    if (result.signal === 'SIGTERM' || result.status === 143) process.exit(143);
  }
}
export function runCommand(command, args, opts = {}) {
  const result = opts.shell
    ? spawnSync(buildShellCommandLine(command, args), {
        stdio: 'inherit',
        cwd: opts.cwd,
        env: opts.env ?? process.env,
        shell: true,
        timeout: opts.timeoutMs,
      })
    : spawnSync(command, args, {
        stdio: 'inherit',
        cwd: opts.cwd,
        shell: false,
        env: opts.env ?? process.env,
        timeout: opts.timeoutMs,
      });
  abortIfInterrupted(result);
  return result;
}
export function captureCommand(command, args, opts = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    cwd: opts.cwd,
    shell: false,
    env: opts.env ?? process.env,
    timeout: opts.timeoutMs,
  });
  abortIfInterrupted(result);
  return result;
}
export function runPwsh(scriptPath, args = [], cwd) {
  const cleanArgs = stripDashArgs(args);
  const pwshArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...cleanArgs];
  let result = runCommand('pwsh', pwshArgs, { cwd });
  if (result.error && result.error.code === 'ENOENT') {
    result = runCommand('powershell.exe', pwshArgs, { cwd });
  }
  return exitStatus(result);
}
