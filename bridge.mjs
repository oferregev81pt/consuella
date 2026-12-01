// WhatsApp bridge: the one long-running process.
// - Links a spare WhatsApp number as a "linked device" (like WhatsApp Web) and relays
//   messages from people in config.json to Claude Code (`claude -p`, run in assistant/).
// - Sends the morning brief itself once a day, catching up if the computer was asleep.
// - Restarts itself (via the OS service) if WhatsApp stays disconnected too long.
// - Serves http://127.0.0.1:<port>/health and /send for scripts on this computer.
//
//   node bridge.mjs          run (normally started by the service install.mjs sets up)
//   node bridge.mjs --pair   show the QR code, link the spare phone, then exit

import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  downloadMediaMessage,
  Browsers,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  loadConfig, owners, findPhone, zonedNow, hhmmToMins, STATE_DIR, INBOX_DIR,
} from './lib/config.mjs';
import { runClaude } from './lib/claude.mjs';
import { writeQrPage, openQrPage, QR_PAGE } from './lib/qr.mjs';
import { keepAwake } from './lib/platform.mjs';
import { t } from './lib/i18n.mjs';
import { runSweep, sentMarker } from './sweep.mjs';

const cfg = loadConfig();
const L = t(cfg.language);
const AUTH_DIR = path.join(STATE_DIR, 'auth');
const SESSIONS_FILE = path.join(STATE_DIR, 'sessions.json');
const RESTART_NOTE = path.join(STATE_DIR, 'restart-reason.txt');
const OFFLINE_LIMIT_MS = 15 * 60 * 1000; // give up and let the service restart us after this
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(INBOX_DIR, { recursive: true });

const PAIR_ONLY = process.argv.includes('--pair');
const log = pino({ level: process.env.LOG_LEVEL || 'info' });
const people = cfg.people;
const sessions = fs.existsSync(SESSIONS_FILE) ? JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8')) : {};
const saveSessions = () => fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));

// ---------- helpers ----------
const digits = (jid) => (jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

/** The allowlisted phone a message came from, or null. Handles LID addressing (WhatsApp's newer IDs). */
function senderPhone(key) {
  for (const jid of [key.remoteJid, key.remoteJidAlt, key.participant, key.participantAlt]) {
    if (!jid || !jid.endsWith('@s.whatsapp.net')) continue;
    const d = digits(jid);
    if (people[d]) return d;
  }
  return null;
}

function textOf(m) {
  const msg = m.message || {};
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.documentWithCaptionMessage?.message?.documentMessage?.caption ||
    ''
  ).trim();
}

/** Ask Claude, resuming this person's conversation. Returns the reply text. */
async function askClaude(phone, prompt) {
  const { code, out, err } = await runClaude(cfg, prompt, { resume: sessions[phone] });
  try {
    const j = JSON.parse(out);
    if (j.session_id) { sessions[phone] = j.session_id; saveSessions(); }
    return j.result || (j.is_error ? `⚠️ ${j.subtype || 'error'}` : '…');
  } catch {
    log.error({ code, err: err.slice(-2000), out: out.slice(-500) }, 'claude failed');
    // A stale --resume id is the usual cause: forget it so the next message starts fresh.
    if (sessions[phone]) { delete sessions[phone]; saveSessions(); }
    return L.error;
  }
}

// One message at a time per person, so replies keep their order.
const queues = new Map();
const enqueue = (phone, fn) => {
  const next = (queues.get(phone) || Promise.resolve()).then(fn).catch((e) => log.error(e));
  queues.set(phone, next);
  return next;
};

// WhatsApp caps a message at ~65k chars; keep chunks readable.
const chunks = (s, n = 3500) => { const r = []; for (let i = 0; i < s.length; i += n) r.push(s.slice(i, i + n)); return r; };

async function sendText(phone, text) {
  if (!ready) return false;
  try {
    for (const part of chunks(String(text || ''))) await sock.sendMessage(`${phone}@s.whatsapp.net`, { text: part });
    return true;
  } catch (e) { log.error(e, 'send failed'); return false; }
}

// ---------- WhatsApp ----------
let sock;
let ready = false;
let readySince = null;
let offlineSince = Date.now();
let loggedOut = false;
let qrShown = false;

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  // Use WhatsApp Web's live version: WhatsApp rejects outdated ones with error 405.
  let { version, isLatest } = await fetchLatestWaWebVersion({}).catch(() => ({}));
  if (!isLatest || !version) ({ version } = await fetchLatestBaileysVersion());
  const browser = process.platform === 'win32' ? Browsers.windows(cfg.assistantName) : Browsers.macOS(cfg.assistantName);
  sock = makeWASocket({ version, auth: state, logger: log.child({ mod: 'wa' }, { level: 'warn' }), browser });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      if (!PAIR_ONLY) {
        // Not linked: restarting won't fix it, so don't let the watchdog loop.
        loggedOut = true;
        log.error('Not linked to WhatsApp. Run: node install.mjs --relink');
        return;
      }
      writeQrPage(qr);
      if (!qrShown) { qrShown = true; openQrPage(); }
      console.log(`\nScan this QR from the SPARE phone: WhatsApp → Settings → Linked devices → Link a device`);
      console.log(`(It's also open in your browser: ${QR_PAGE})\n`);
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      ready = true; readySince = new Date().toISOString(); loggedOut = false;
      log.info('WhatsApp connected');
      if (PAIR_ONLY) {
        try { writeQrPage(null); } catch { /* page is only a convenience */ }
        console.log('\n✅ Linked! Finishing setup…'); setTimeout(() => process.exit(0), 3000); return;
      }
      announceRestart();
    }
    if (connection === 'close') {
      if (ready) offlineSince = Date.now();
      ready = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        // Restarting won't help: a person has to link the phone again. Stay up (so the
        // service doesn't loop) and report it on /health.
        loggedOut = true;
        log.error('WhatsApp logged this device out. Re-link with: node install.mjs --relink');
        if (PAIR_ONLY) process.exit(1);
        return;
      }
      log.warn({ code }, 'connection closed, reconnecting in 5s');
      setTimeout(() => start().catch((e) => log.error(e, 'reconnect failed')), 5000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      if (!m.message || m.key.fromMe) continue;
      if (m.key.remoteJid?.endsWith('@g.us')) continue; // ignore groups
      const phone = senderPhone(m.key);
      if (!phone) { log.info({ from: m.key.remoteJid }, 'ignored message from unknown sender'); continue; }
      enqueue(phone, () => handle(m, m.key.remoteJid, phone, people[phone]));
    }
  });
}

async function handle(m, jid, phone, person) {
  let text = textOf(m);
  const msg = m.message;

  if (/^\/(new|reset|חדש)$/i.test(text)) {
    delete sessions[phone]; saveSessions();
    await sock.sendMessage(jid, { text: L.newChat });
    return;
  }

  // Photos and PDFs (receipts, warranty cards) go to assistant/inbox so Claude can read them.
  // The prompt uses a path relative to assistant/, which matches the Read(./inbox/**) rule.
  let attachment = '';
  const media = msg.imageMessage || msg.documentMessage || msg.documentWithCaptionMessage?.message?.documentMessage;
  if (media) {
    try {
      const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: log, reuploadRequest: sock.updateMediaMessage });
      const ext = msg.imageMessage ? 'jpg' : (media.fileName?.split('.').pop()?.replace(/[^\w]/g, '') || 'bin');
      const name = `${Date.now()}-${phone}.${ext}`;
      fs.writeFileSync(path.join(INBOX_DIR, name), buf);
      attachment = `\n[Attached file saved at: inbox/${name}]`;
    } catch (e) { log.error(e, 'media download failed'); }
  }

  // Voice notes: transcribed locally with Whisper (lib/voice.mjs).
  let voiceNote = false;
  const audio = msg.audioMessage || msg.pttMessage;
  if (audio) {
    await sock.sendPresenceUpdate('composing', jid).catch(() => {});
    try {
      const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: log, reuploadRequest: sock.updateMediaMessage });
      const file = path.join(INBOX_DIR, `${Date.now()}-${phone}.ogg`);
      fs.writeFileSync(file, buf);
      const { transcribeAudio } = await import('./lib/voice.mjs');
      const spoken = await transcribeAudio(file);
      if (!spoken) { await sock.sendMessage(jid, { text: L.voiceUnclear }); return; }
      text = text ? `${text}\n${spoken}` : spoken;
      voiceNote = true;
    } catch (e) {
      log.error(e, 'voice transcription failed');
      await sock.sendMessage(jid, { text: L.voiceFailed });
      return;
    }
  }
  if (!text && !attachment) return;

  await sock.sendPresenceUpdate('composing', jid).catch(() => {});
  const { date, weekday } = zonedNow(cfg.timezone);
  const header = `[WhatsApp message from ${person.name} (${person.role || 'member'}), today is ${weekday} ${date}, ${cfg.timezone}` +
    `${voiceNote ? '; transcribed from a voice note, so wording may have small errors' : ''}]`;
  const reply = await askClaude(phone, `${header}\n${text || '(no text)'}${attachment}`);
  await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  for (const part of chunks(reply)) await sock.sendMessage(jid, { text: part });
}

// ---------- self-healing ----------
// If WhatsApp stays down for 15 minutes, exit so the OS service starts a fresh process,
// and leave a note so the new process tells the owner once it's back.
function watchdog() {
  if (ready || loggedOut) return;
  if (Date.now() - offlineSince < OFFLINE_LIMIT_MS) return;
  const mins = Math.round((Date.now() - offlineSince) / 60000);
  fs.writeFileSync(RESTART_NOTE, `WhatsApp disconnected for ${mins} min`);
  log.error({ mins }, 'WhatsApp offline too long, exiting so the service restarts the bridge');
  process.exit(1);
}

async function announceRestart() {
  if (!fs.existsSync(RESTART_NOTE)) return;
  const reason = fs.readFileSync(RESTART_NOTE, 'utf8').trim();
  fs.rmSync(RESTART_NOTE, { force: true });
  for (const phone of owners(cfg)) await sendText(phone, L.backOnline(reason));
}

// ---------- morning brief ----------
// Checked every minute instead of at one exact time, so a computer that slept through
// briefTime still sends it when it wakes. Up to 4 tries a day, 15 minutes apart.
const briefTries = {};
let lastBriefTry = 0;
let briefRunning = false;
async function maybeBrief() {
  const { date, mins } = zonedNow(cfg.timezone);
  if (mins < hhmmToMins(cfg.briefTime) || mins >= hhmmToMins(cfg.briefUntil)) return;
  if (fs.existsSync(sentMarker(date))) return;
  if (!ready || briefRunning) return;
  if ((briefTries[date] || 0) >= 4 || Date.now() - lastBriefTry < 15 * 60 * 1000) return;
  briefTries[date] = (briefTries[date] || 0) + 1; lastBriefTry = Date.now();
  briefRunning = true;
  log.info({ date, attempt: briefTries[date] }, 'running morning brief');
  try {
    const result = await runSweep({ cfg, send: sendText, log });
    log.info({ result }, 'morning brief finished');
  } catch (e) {
    log.error(e, 'morning brief crashed');
  } finally {
    briefRunning = false;
  }
}

// ---------- local HTTP endpoint (127.0.0.1 only) ----------
function startHttp() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        const whatsapp = loggedOut ? 'logged_out' : ready ? 'connected' : 'disconnected';
        res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' })
          .end(JSON.stringify({ whatsapp, since: readySince, pid: process.pid }));
        return;
      }
      if (req.method !== 'POST' || req.url !== '/send') { res.writeHead(404).end(); return; }
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
      req.on('end', async () => {
        try {
          const { to, text } = JSON.parse(body);
          const phone = findPhone(cfg, to);
          if (!phone) { res.writeHead(400).end('unknown recipient'); return; }
          if (!ready) { res.writeHead(503).end('whatsapp not connected'); return; }
          const ok = await sendText(phone, text);
          res.writeHead(ok ? 200 : 500).end(ok ? 'sent' : 'send failed');
        } catch (e) { log.error(e); res.writeHead(500).end(String(e)); }
      });
    });
    // The port doubles as a single-instance lock: a second copy exits quietly. That makes it
    // safe for the Windows scheduled task to re-launch the bridge every few minutes.
    server.on('error', (e) => {
      if (e.code === 'EADDRINUSE') { log.info(`port ${cfg.httpPort} in use, bridge already running`); process.exit(0); }
      throw e;
    });
    server.listen(cfg.httpPort, '127.0.0.1', () => { log.info(`local endpoint on 127.0.0.1:${cfg.httpPort}`); resolve(); });
  });
}

// ---------- go ----------
if (PAIR_ONLY) {
  await start();
} else {
  await startHttp();
  if (cfg.keepAwake) keepAwake(log);
  await start();
  setInterval(() => { watchdog(); maybeBrief(); }, 60 * 1000);
}
