// Runs `claude -p` inside assistant/. The prompt goes in over stdin, never as a
// command-line argument: on Windows, claude.cmd runs through cmd.exe, and a WhatsApp
// message containing & | " or % could otherwise be read as shell syntax.
//
// The assistant's instructions, permissions and weather tool are passed explicitly
// (--append-system-prompt-file, --settings, --mcp-config). Claude Code ignores a folder's
// own CLAUDE.md and .claude/settings.json until someone trusts that folder in an
// interactive session; files passed on the command line always apply, so no trust step.
//
// Before each run the instructions are combined with the rules of the features that are on
// (lib/features.mjs). Group members who aren't in config.json get stricter permissions:
// the base file plus a deny on every email tool, enforced by Claude Code itself.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ASSISTANT_DIR, ROOT, STATE_DIR } from './config.mjs';
import { featurePrompt } from './features.mjs';

const IS_WIN = process.platform === 'win32';
export const INSTRUCTIONS_FILE = path.join(ASSISTANT_DIR, 'instructions.md');
export const PERMISSIONS_FILE = path.join(ASSISTANT_DIR, 'permissions.json');
export const MCP_FILE = path.join(ASSISTANT_DIR, 'mcp.json');
const PROMPT_FILE = path.join(STATE_DIR, 'system-prompt.md');
const MEMBER_PERMISSIONS_FILE = path.join(STATE_DIR, 'permissions-member.json');
const SCHOOL_MCP_FILE = path.join(STATE_DIR, 'mcp-school.json');
const MEMBER_DENY = ['mcp__claude_ai_Gmail']; // every Gmail tool

/** Write a file in one step, so a run starting at the same moment never reads half of it. */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function preparePrompt() {
  writeAtomic(PROMPT_FILE, fs.readFileSync(INSTRUCTIONS_FILE, 'utf8') + featurePrompt());
  return PROMPT_FILE;
}

/** The Mashov tool, kept out of mcp.json so that only runs asking for it have it. */
function schoolMcp() {
  writeAtomic(SCHOOL_MCP_FILE, JSON.stringify({ mcpServers: { mashov: { command: process.execPath, args: [path.join(ROOT, 'mashov-mcp.mjs')] } } }, null, 2));
  return SCHOOL_MCP_FILE;
}

function memberPermissions() {
  const p = JSON.parse(fs.readFileSync(PERMISSIONS_FILE, 'utf8'));
  p.permissions ||= {};
  p.permissions.allow = (p.permissions.allow || []).filter((r) => !MEMBER_DENY.some((d) => r.startsWith(d)));
  p.permissions.deny = [...new Set([...(p.permissions.deny || []), ...MEMBER_DENY])];
  writeAtomic(MEMBER_PERMISSIONS_FILE, JSON.stringify(p, null, 2));
  return MEMBER_PERMISSIONS_FILE;
}

/**
 * @param {object} cfg     loaded config
 * @param {string} prompt
 * @param {object} [opts]  { resume, json, timeoutSec, member, school } (school: attach the Mashov tool)
 * @returns {Promise<{code:number|null, out:string, err:string}>}
 */
export function runClaude(cfg, prompt, { resume, json = true, timeoutSec, member = false, school = false } = {}) {
  return new Promise((resolve) => {
    // Our own fixed paths. Quoted on Windows, where the command line goes through cmd.exe.
    const q = (p) => (IS_WIN ? `"${p}"` : p);
    let promptFile, settingsFile, schoolFile;
    try {
      promptFile = preparePrompt();
      schoolFile = school && !member ? schoolMcp() : null;
      settingsFile = member ? memberPermissions() : PERMISSIONS_FILE;
    } catch (e) {
      resolve({ code: null, out: '', err: `could not prepare the assistant's files: ${e.message}` });
      return;
    }
    const args = [
      '-p', '--output-format', json ? 'json' : 'text',
      '--settings', q(settingsFile),
      '--mcp-config', q(MCP_FILE), ...(schoolFile ? [q(schoolFile), '--allowedTools', 'mcp__mashov__get_school_info'] : []),
      '--append-system-prompt-file', q(promptFile),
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

/** One-off text answer (no conversation). Returns the text, or null on failure. */
export async function askOnce(cfg, prompt, { timeoutSec = 600, member = false, log } = {}) {
  const { code, out, err } = await runClaude(cfg, prompt, { json: false, timeoutSec, member });
  if (code !== 0) { log?.error?.({ code, err: err.slice(-1000) }, 'claude (one-off) failed'); return null; }
  return out.trim();
}

export const isNothing = (s) => String(s || '').replace(/\s/g, '') === 'NOTHING';
