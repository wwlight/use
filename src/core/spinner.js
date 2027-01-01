/**
 * Inline spinner for long-running operations: rendered on stderr, cleared
 * before result lines, plain fallback when stderr is not a TTY.
 */
import { COLOR_BLUE, COLOR_RESET, colorsEnabled, formatStepTitle, info, step } from './log.js';
const FRAMES = ['|', '/', '-', '\\'];
/** @param {NodeJS.WriteStream} [stream] */
function isTty(stream = process.stderr) {
  return Boolean(stream?.isTTY);
}
/** Start a spinner on stderr; returns a stop() that clears or restores the line. */
function startSpinner(message, { persistStep = false } = {}) {
  let frame = 0;
  const paint = () => {
    const c = FRAMES[frame % FRAMES.length];
    frame += 1;
    const painted = colorsEnabled() ? `${COLOR_BLUE}${c}${COLOR_RESET}` : c;
    process.stderr.write(`\r\x1b[2K${painted} ${message}`);
  };
  paint();
  const timer = setInterval(paint, 100);
  return {
    stop() {
      clearInterval(timer);
      if (persistStep) process.stderr.write(`\r\x1b[2K${formatStepTitle(message)}\n`);
      else process.stderr.write('\r\x1b[2K');
    },
    setMessage(text) {
      message = text;
    },
  };
}
/**
 * Run an async task under a spinner. Non-TTY fallback prints the message once.
 * `step: true` keeps the section title and swaps the spinner mark for ◇.
 * @template T
 * @param {string} message
 * @param {() => Promise<T>} task
 * @param {{ step?: boolean }} [opts]
 * @returns {Promise<T>}
 */
export async function runWithSpinner(message, task, opts = {}) {
  const persistStep = Boolean(opts.step);
  if (!isTty()) {
    if (persistStep) step(message);
    else info(message);
    return task();
  }
  if (persistStep) process.stderr.write('\n');
  const spinner = startSpinner(message, { persistStep });
  try {
    return await task();
  } finally {
    spinner.stop();
  }
}
