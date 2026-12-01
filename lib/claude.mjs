// Runs `claude -p` inside assistant/. The prompt goes in over stdin, never as a
// command-line argument: on Windows, claude.cmd runs through cmd.exe, and a WhatsApp
// message containing & | " or % could otherwise be read as shell syntax.
//
// The assistant's instructions, permissions and weather tool are passed explicitly
// (--append-system-prompt-file, --settings, --mcp-config). Claude Code ignores a folder's
// own CLAUDE.md and .claude/settings.json until someone trusts that folder in an
// interactive session; files passed on the command line always apply, so no trust step.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ASSISTANT_DIR } from './config.mjs';

const IS_WIN = process.platform === 'win32';
export const INSTRUCTIONS_FILE = path.join(ASSISTANT_DIR, 'instructions.md');
export const PERMISSIONS_FILE = path.join(ASSISTANT_DIR, 'permissions.json');
export const MCP_FILE = path.join(ASSISTANT_DIR, 'mcp.json');

/**
 * @param {object} cfg     loaded config
 * @param {string} prompt
 * @param {object} [opts]  { resume, json, timeoutSec }
 * @returns {Promise<{code:number|null, out:string, err:string}>}
 */
export function runClaude(cfg, prompt, { resume, json = true, timeoutSec } = {}) {
  return new Promise((resolve) => {
    // Our own fixed paths. Quoted on Windows, where the command line goes through cmd.exe.
    const q = (p) => (IS_WIN ? `"${p}"` : p);
    const args = [
      '-p', '--output-format', json ? 'json' : 'text',
      '--settings', q(PERMISSIONS_FILE),
      '--mcp-config', q(MCP_FILE),
      '--append-system-prompt-file', q(INSTRUCTIONS_FILE),
    ];
    if (resume) args.push('--resume', String(resume).replace(/[^\w-]/g, ''));
    if (cfg.model) args.push('--model', String(cfg.model).replace(/[^\w.\-[\]]/g, ''));

    const bin = cfg.claudeBin || 'claude';
    // Windows: claude may be a .cmd shim, which needs a shell. Only the fixed, sanitised
    // args above go on that command line; quote the path in case of spaces.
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
