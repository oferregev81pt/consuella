// Runs `claude -p` inside assistant/. The prompt goes in over stdin, never as a
// command-line argument: on Windows, claude.cmd runs through cmd.exe, and a WhatsApp
// message containing & | " or % could otherwise be read as shell syntax.
import { spawn } from 'node:child_process';
import { ASSISTANT_DIR } from './config.mjs';

const IS_WIN = process.platform === 'win32';

/**
 * @param {object} cfg     loaded config
 * @param {string} prompt
 * @param {object} [opts]  { resume, json, timeoutSec }
 * @returns {Promise<{code:number|null, out:string, err:string}>}
 */
export function runClaude(cfg, prompt, { resume, json = true, timeoutSec } = {}) {
  return new Promise((resolve) => {
    const args = ['-p', '--output-format', json ? 'json' : 'text'];
    if (resume) args.push('--resume', String(resume).replace(/[^\w-]/g, ''));
    if (cfg.model) args.push('--model', String(cfg.model).replace(/[^\w.\-[\]]/g, ''));

    const bin = cfg.claudeBin || 'claude';
    // Windows: npm installs claude as a .cmd shim, which needs a shell. Only the fixed,
    // sanitised args above go on that command line; quote the path in case of spaces.
    const child = IS_WIN
      ? spawn(`"${bin}"`, args, { cwd: ASSISTANT_DIR, env: process.env, shell: true, windowsHide: true })
      : spawn(bin, args, { cwd: ASSISTANT_DIR, env: process.env });

    let out = '', err = '';
    const timer = setTimeout(() => child.kill(), (timeoutSec || cfg.replyTimeoutSec || 300) * 1000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { err += String(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    child.stdin.on('error', () => {}); // claude may exit before reading everything
    child.stdin.end(prompt);
  });
}
