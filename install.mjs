// Setup for macOS and Windows. Run from this folder:
//   node install.mjs              first-time setup (run it again after editing config.json)
//   node install.mjs --relink     link the spare WhatsApp number again (after a logout)
//   node install.mjs --service    (re)install the background service only
//   node install.mjs --uninstall  stop and remove the background service

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, ASSISTANT_DIR, STATE_DIR, CONFIG_FILE, loadConfig, owners, saveConfigField } from './lib/config.mjs';

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
const args = new Set(process.argv.slice(2));
const die = (msg) => { console.error(`❌ ${msg}`); process.exit(1); };
const run = (cmd, a, opts = {}) => spawnSync(cmd, a, { stdio: 'inherit', shell: IS_WIN, ...opts });
const quiet = (cmd, a) => spawnSync(cmd, a, { encoding: 'utf8', shell: IS_WIN && cmd !== 'schtasks' });

if (!IS_MAC && !IS_WIN) die('Only macOS and Windows are supported for now.');
if (+process.versions.node.split('.')[0] < 20) die(`Node.js 20 or newer is needed (you have ${process.version}).`);

// ---------- service details ----------
const cfgForName = loadConfig({ required: false });
const slug = (cfgForName.assistantName || 'consuella').toLowerCase().replace(/[^a-z0-9]/g, '') || 'consuella';
const LABEL = `com.${slug}.bridge`;                       // macOS launchd label
const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const TASK = `${cfgForName.assistantName || 'Consuella'} bridge watchdog`; // Windows scheduled task
const VBS = path.join(STATE_DIR, 'start-hidden.vbs');
const STARTUP_DIR = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const STARTUP_VBS = path.join(STARTUP_DIR, `${slug}-bridge.vbs`);
const LOG = path.join(STATE_DIR, 'bridge.log');
const uid = IS_MAC ? process.getuid() : 0;

function findClaude() {
  const r = quiet(IS_WIN ? 'where' : 'which', ['claude']);
  const hits = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!IS_WIN) return hits[0];
  return hits.find((h) => /\.(cmd|exe)$/i.test(h)) || hits[0];
}

function xmlEscape(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function installService(claudeBin) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  if (IS_MAC) {
    const PATH = [path.dirname(process.execPath), claudeBin && path.dirname(claudeBin), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
      .filter(Boolean).join(':');
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xmlEscape(process.execPath)}</string><string>${xmlEscape(path.join(ROOT, 'bridge.mjs'))}</string></array>
  <key>WorkingDirectory</key><string>${xmlEscape(ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xmlEscape(PATH)}</string><key>HOME</key><string>${xmlEscape(os.homedir())}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>${xmlEscape(LOG)}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(LOG)}</string>
</dict>
</plist>
`;
    fs.mkdirSync(path.dirname(PLIST), { recursive: true });
    fs.writeFileSync(PLIST, plist);
    quiet('launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
    const r = run('launchctl', ['bootstrap', `gui/${uid}`, PLIST]);
    if (r.status !== 0) die(`launchctl could not load ${PLIST}`);
    console.log(`⚙️  Background service installed (launchd: ${LABEL}).`);
  } else {
    // A hidden launcher (no console window), started at logon from the Startup folder and
    // re-run every 5 minutes by a scheduled task. A second copy exits at once (port lock),
    // so the task only matters when the bridge has stopped. Neither needs admin rights.
    const cmdline = `cmd /c ""${process.execPath}" "${path.join(ROOT, 'bridge.mjs')}" >> "${LOG}" 2>&1"`;
    const vbs = [
      'Set sh = CreateObject("WScript.Shell")',
      `sh.CurrentDirectory = "${ROOT}"`,
      `sh.Run "${cmdline.replace(/"/g, '""')}", 0, False`,
      '',
    ].join('\r\n');
    fs.writeFileSync(VBS, vbs);
    fs.mkdirSync(STARTUP_DIR, { recursive: true });
    fs.copyFileSync(VBS, STARTUP_VBS);
    const r = spawnSync('schtasks', ['/Create', '/F', '/TN', TASK, '/SC', 'MINUTE', '/MO', '5', '/TR', `wscript.exe //B "${VBS}"`],
      { stdio: 'inherit' });
    if (r.status !== 0) console.warn('⚠️  Could not create the scheduled task. The bridge still starts at logon, but won\'t restart itself if it stops.');
    startWindowsBridge();
    console.log(`⚙️  Background service installed (Startup folder + task "${TASK}").`);
  }
}

function startWindowsBridge() {
  spawn('wscript.exe', ['//B', VBS], { detached: true, stdio: 'ignore' }).unref();
}

async function bridgePid(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) });
    return (await r.json()).pid;
  } catch { return null; }
}

async function stopService({ remove }) {
  if (IS_MAC) {
    quiet('launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
    if (remove) fs.rmSync(PLIST, { force: true });
  } else {
    if (remove) {
      quiet('schtasks', ['/Delete', '/F', '/TN', TASK]);
      fs.rmSync(STARTUP_VBS, { force: true });
    } else {
      quiet('schtasks', ['/Change', '/TN', TASK, '/DISABLE']);
    }
    const pid = await bridgePid(cfgForName.httpPort || 8787);
    if (pid) try { process.kill(pid); } catch { /* already gone */ }
  }
}

function startService() {
  if (IS_MAC) run('launchctl', ['bootstrap', `gui/${uid}`, PLIST]);
  else { quiet('schtasks', ['/Change', '/TN', TASK, '/ENABLE']); startWindowsBridge(); }
}

async function pair() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\n📱 Now link the spare WhatsApp number. A QR code will appear.');
  console.log('   On the SPARE phone: WhatsApp → Settings → Linked devices → Link a device → scan.');
  console.log('   Setup continues by itself once it is linked.');
  await rl.question('Press Enter to show the QR… ');
  rl.close();
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bridge.mjs'), '--pair'], { stdio: 'inherit', cwd: ROOT });
  if (r.status !== 0) die('Linking did not finish. Run: node install.mjs --relink');
}

const isLinked = () => {
  try { return !!JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'auth', 'creds.json'), 'utf8')).me; } catch { return false; }
};

// ---------- commands ----------
if (args.has('--uninstall')) {
  await stopService({ remove: true });
  console.log('✅ Background service removed. Your config, WhatsApp link and files are still in this folder.');
  process.exit(0);
}

if (args.has('--relink')) {
  await stopService({ remove: false });
  fs.rmSync(path.join(STATE_DIR, 'auth'), { recursive: true, force: true });
  await pair();
  startService();
  console.log('✅ Linked again and the bridge is running.');
  process.exit(0);
}

const claudeBin = findClaude();
if (!claudeBin) die('Claude Code not found. Install it, then run `claude` once and sign in with your claude.ai account.');

if (args.has('--service')) {
  installService(loadConfig().claudeBin || claudeBin);
  process.exit(0);
}

// First-time setup, step by step. Safe to run again.
let firstRun = false;
if (!fs.existsSync(CONFIG_FILE)) {
  fs.copyFileSync(path.join(ROOT, 'config.example.json'), CONFIG_FILE);
  console.log('✏️  Created config.json.');
  firstRun = true;
}
const claudeMd = path.join(ASSISTANT_DIR, 'CLAUDE.md');
if (!fs.existsSync(claudeMd)) {
  fs.copyFileSync(path.join(ASSISTANT_DIR, 'CLAUDE.example.md'), claudeMd);
  console.log('✏️  Created assistant/CLAUDE.md.');
  firstRun = true;
}
if (firstRun) {
  console.log('\nEdit these two files, then run `node install.mjs` again:');
  console.log('  config.json          people (phone numbers), time zone, language, weather location');
  console.log('  assistant/CLAUDE.md  your household, Notion databases and calendars (see docs/notion-setup.md)');
  process.exit(0);
}

const cfg = loadConfig();
if (Object.keys(cfg.people).some((p) => p.startsWith('1555000'))) die('config.json still has the example phone numbers. Edit it first.');
if (!owners(cfg).length) die('config.json needs at least one person with "role": "owner" (they get system alerts).');
if (fs.readFileSync(claudeMd, 'utf8').includes('{{')) die('assistant/CLAUDE.md still has {{placeholders}}. Fill them in first.');
try { new Intl.DateTimeFormat('en', { timeZone: cfg.timezone }); } catch { die(`Unknown time zone in config.json: ${cfg.timezone}`); }

console.log('📦 Installing packages…');
if (run(IS_WIN ? 'npm.cmd' : 'npm', ['install', '--no-fund', '--no-audit'], { cwd: ROOT, shell: IS_WIN }).status !== 0) die('npm install failed.');
fs.mkdirSync(path.join(ASSISTANT_DIR, 'inbox'), { recursive: true });
saveConfigField('claudeBin', claudeBin);

console.log('\n🔌 Connectors Claude Code can see (Notion, and Google Calendar/Gmail if you use them, should be listed):');
run(IS_WIN ? `"${claudeBin}"` : claudeBin, ['mcp', 'list'], { cwd: ASSISTANT_DIR, shell: IS_WIN });

// Claude Code ignores assistant/.claude/settings.json allow rules (Notion, Calendar, weather…)
// until the folder has been trusted once in an interactive session.
const isTrusted = () => {
  try {
    const g = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'));
    const p = g.projects || {};
    const key = Object.keys(p).find((k) => path.resolve(k).toLowerCase() === ASSISTANT_DIR.toLowerCase());
    return !!(key && p[key].hasTrustDialogAccepted);
  } catch { return false; }
};
if (!isTrusted()) {
  console.log('\n🔐 Claude Code needs you to trust the assistant/ folder once, or it will block every tool.');
  console.log('   Claude Code opens next: accept "Yes, I trust this folder", then type /exit.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await rl.question('Press Enter to open it… ');
  rl.close();
  run(IS_WIN ? `"${claudeBin}"` : claudeBin, [], { cwd: ASSISTANT_DIR, shell: IS_WIN });
  if (!isTrusted()) console.warn('⚠️  The folder still isn\'t trusted. Run `claude` inside assistant/ and accept the prompt before using the assistant.');
}

if (!isLinked()) await pair();
else console.log('\n📱 WhatsApp is already linked. (To link again: node install.mjs --relink)');

installService(claudeBin);

console.log(`
✅ Done. Send the spare number a WhatsApp message, e.g. "What's on this week?"
   Logs:              ${LOG}
   Preview the brief: node sweep.mjs --dry-run
   Send it now:       node sweep.mjs --force`);
if (IS_MAC) console.log('   Keep the Mac plugged in. The bridge stops it sleeping on AC power (not on battery).');
if (IS_WIN) console.log('   Keep the PC plugged in, and set the lid-close action to "Do nothing" if it\'s a laptop.');
