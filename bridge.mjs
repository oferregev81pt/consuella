// WhatsApp bridge: the one long-running process.
// - Links a spare WhatsApp number as a "linked device" (like WhatsApp Web) and relays
//   messages from people in config.json to Claude Code (`claude -p`, run in assistant/).
// - Optional features (lib/features.mjs), switched on and off without a restart: family
//   group chat, email scan, week ahead, leave-now pings, vouchers, school, deliveries.
// - Sends the morning brief and the other scheduled messages itself, catching up if the
//   computer was asleep.
// - Restarts itself (via the OS service) if WhatsApp stays disconnected too long.
// - Serves http://127.0.0.1:<port>/ (settings page), /health and /send for this computer
//   only; changes need the token in state/admin-token (see lib/admin.mjs).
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
  loadConfig, owners, findPhone, zonedNow, hhmmToMins, STATE_DIR, INBOX_DIR, ASSISTANT_DIR,
} from './lib/config.mjs';
import { runClaude, isNothing } from './lib/claude.mjs';
import { isOn, featureList, setFeature, isFeature } from './lib/features.mjs';
import { adminToken, hostAllowed, tokenOk, settingsPage } from './lib/admin.mjs';
import { writeQrPage, openQrPage, QR_PAGE } from './lib/qr.mjs';
import { keepAwake } from './lib/platform.mjs';
import { t } from './lib/i18n.mjs';
import { runSweep, sentMarker } from './sweep.mjs';
import { emailScan, weekAhead, todayEvents, schoolBrief, schoolPeople } from './lib/jobs.mjs';
import { leaveTick } from './lib/leave.mjs';
import { markHomework } from './lib/mashov.mjs';
import { addReminder, cancelReminder, pending, describe, reminderTick } from './lib/reminders.mjs';

const cfg = loadConfig();
const L = t(cfg.language);
const AUTH_DIR = path.join(STATE_DIR, 'auth');
const SESSIONS_FILE = path.join(STATE_DIR, 'sessions.json');
const SENT_FILE = path.join(STATE_DIR, 'sent-index.json');  // ids + text of messages we sent (for 👍 and replies)
const PUSHED_FILE = path.join(STATE_DIR, 'pushed.json');    // automatic messages Claude hasn't seen yet
const GROUPS_FILE = path.join(STATE_DIR, 'groups.json');    // groups an owner registered with /group
const RESTART_NOTE = path.join(STATE_DIR, 'restart-reason.txt');
const OFFLINE_LIMIT_MS = 15 * 60 * 1000; // give up and let the service restart us after this
const SETTINGS_URL = `http://127.0.0.1:${cfg.httpPort}/`;
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(INBOX_DIR, { recursive: true });

const PAIR_ONLY = process.argv.includes('--pair');
const log = pino({ level: process.env.LOG_LEVEL || 'info' });
const people = cfg.people;
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
const sessions = readJson(SESSIONS_FILE, {});
const saveSessions = () => writeJson(SESSIONS_FILE, sessions);

// ---------- helpers ----------
const digits = (jid) => (jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const jidOf = (phone) => `${phone}@s.whatsapp.net`;
const isOwner = (person) => person?.role === 'owner';

/** The allowlisted phone a message came from, or null. Handles LID addressing (WhatsApp's newer IDs). */
function senderPhone(key) {
  for (const jid of [key.remoteJid, key.remoteJidAlt, key.participant, key.participantAlt]) {
    if (!jid || !jid.endsWith('@s.whatsapp.net')) continue;
    const d = digits(jid);
    if (people[d]) return d;
  }
  return null;
}

function textOf(msg = {}) {
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.documentWithCaptionMessage?.message?.documentMessage?.caption ||
    ''
  ).trim();
}

/** The contextInfo (quote / mentions) of whatever kind of message this is. */
function contextOf(msg = {}) {
  for (const v of Object.values(msg)) if (v && typeof v === 'object' && v.contextInfo) return v.contextInfo;
  return msg.documentWithCaptionMessage?.message?.documentMessage?.contextInfo || null;
}

const today = () => {
  const { date, weekday, mins } = zonedNow(cfg.timezone);
  const hhmm = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  return `${weekday} ${date}, time ${hhmm}, ${cfg.timezone}`;
};

/** Ask Claude, resuming the conversation stored under `key`. Returns the reply text. */
async function askClaude(key, prompt, { member = false, school = false } = {}) {
  const { code, out, err } = await runClaude(cfg, prompt, { resume: key && sessions[key], member, school });
  try {
    const j = JSON.parse(out);
    if (key && j.session_id) { sessions[key] = j.session_id; saveSessions(); }
    return j.result || (j.is_error ? `⚠️ ${j.subtype || 'error'}` : '…');
  } catch {
    log.error({ code, err: err.slice(-2000), out: out.slice(-500) }, 'claude failed');
    // A stale --resume id is the usual cause: forget it so the next message starts fresh.
    if (key && sessions[key]) { delete sessions[key]; saveSessions(); }
    return L.error;
  }
}

// One message at a time per conversation, so replies keep their order.
const queues = new Map();
const enqueue = (key, fn) => {
  const next = (queues.get(key) || Promise.resolve()).then(fn).catch((e) => log.error(e));
  queues.set(key, next);
  return next;
};

// WhatsApp caps a message at ~65k chars; keep chunks readable.
const chunks = (s, n = 3500) => { const r = []; for (let i = 0; i < s.length; i += n) r.push(s.slice(i, i + n)); return r; };

// ---------- what we sent (so a 👍 or a quoted reply can be tied back to it) ----------
const sentIndex = readJson(SENT_FILE, {});
let sentDirty = false;
function rememberSent(msg, jid, text) {
  const id = msg?.key?.id;
  if (!id) return;
  sentIndex[id] = { jid, text: String(text).slice(0, 4000), ts: Date.now() };
  const ids = Object.keys(sentIndex);
  if (ids.length > 300) for (const k of ids.sort((a, b) => sentIndex[a].ts - sentIndex[b].ts).slice(0, ids.length - 300)) delete sentIndex[k];
  sentDirty = true;
}
setInterval(() => { if (sentDirty) { writeJson(SENT_FILE, sentIndex); sentDirty = false; } }, 5000).unref();

async function sendText(jid, text, opts = {}) {
  let last;
  for (const part of chunks(String(text || ''))) {
    last = await sock.sendMessage(jid, { text: part }, opts);
    rememberSent(last, jid, part);
  }
  if (jid.endsWith('@g.us')) groupBufPush(jid, `${cfg.assistantName} (you)`, text);
  return last;
}

// Automatic messages (brief, scans, week ahead, leave-now) go out outside the person's Claude
// conversation. Keep them and hand them to Claude with the person's next message, so a short
// "yes", "done" or "add 2" makes sense.
const pushed = readJson(PUSHED_FILE, {});
const PUSH_KEEP_MS = 36 * 3600 * 1000;
function rememberPushed(phone, text) {
  const cutoff = Date.now() - PUSH_KEEP_MS;
  pushed[phone] = [...(pushed[phone] || []).filter((p) => p.ts > cutoff), { ts: Date.now(), text: String(text).slice(0, 4000) }].slice(-4);
  writeJson(PUSHED_FILE, pushed);
}
function takePushed(phone) {
  const list = (pushed[phone] || []).filter((p) => p.ts > Date.now() - PUSH_KEEP_MS);
  if (pushed[phone]) { delete pushed[phone]; writeJson(PUSHED_FILE, pushed); }
  return list;
}

/** Send an automatic message to a person (by phone). True only if WhatsApp accepted it. */
async function pushTo(phone, text) {
  if (!ready || !people[phone]) return false;
  try { await sendText(jidOf(phone), text); rememberPushed(phone, text); return true; }
  catch (e) { log.error(e, 'send failed'); return false; }
}

// ---------- reply directives ----------
// Claude's reply may end with lines the bridge acts on and removes:
//   [[photo: inbox/<file>]]                    send that photo (only files inside assistant/inbox)
//   [[notion-photo: <page> | inbox/<file>]]    upload that photo into a Notion page (vouchers)
//   [[feature: <key> on|off]]                  switch a feature (only when an owner asked)
//   [[reminder: <date> <HH:MM> | <who> | <text> | <repeat>]]   set a reminder (feature "reminders")
//   [[reminder-cancel: <id>]]                  cancel one
//   [[school-read: <date> | all or 1,3]]       hide homework from the school brief (school-unread: undo)
const inInbox = (p) => {
  const f = path.resolve(ASSISTANT_DIR, String(p).trim());
  return f.startsWith(INBOX_DIR + path.sep) && /\.(jpe?g|png|webp)$/i.test(f) && fs.existsSync(f) ? f : null;
};

function notionPhoto(page, p) {
  const file = inInbox(p);
  if (!file || !/^[\w:/.?=&%-]+$/.test(page)) { log.warn({ page, p }, 'notion-photo refused'); return; }
  const attempt = async (n) => {
    try { const { attachPhoto } = await import('./lib/notion-upload.mjs'); await attachPhoto(cfg, page, file); log.info({ file }, 'photo saved to Notion'); }
    catch (e) { log.warn({ e: e.message, n }, 'notion photo upload failed'); if (n < 2) setTimeout(() => attempt(n + 1), 2 * 60 * 1000); }
  };
  attempt(1);
}

async function sendReply(jid, reply, person, opts = {}) {
  const photos = [];
  const switches = [];
  const reminders = [];
  const cancels = [];
  let markFailed = false;
  const text = String(reply)
    .replace(/\[\[reminder:\s*([^\]]+?)\s*\]\]/gi, (_, body) => { reminders.push(body.split('|').map((x) => x.trim())); return ''; })
    .replace(/\[\[reminder-cancel:\s*#?(\d+)\s*\]\]/gi, (_, id) => { cancels.push(id); return ''; })
    .replace(/\[\[notion-photo:\s*([^|\]]+?)\s*\|\s*([^\]]+?)\s*\]\]/g, (_, page, p) => { if (isOn('vouchers')) notionPhoto(page, p); return ''; })
    .replace(/\[\[school-(un)?read:\s*(\d{4}-\d{2}-\d{2})\s*\|\s*(all|[\d,\s]+?)\s*\]\]/gi, (_, un, date, which) => {
      // Private chats only: the kids may be in the group.
      if (!isOn('schoolBrief') || jid.endsWith('@g.us') || !markHomework(date, which, !un)) markFailed = true;
      return '';
    })
    .replace(/\[\[photo:\s*([^\]]+?)\s*\]\]/g, (_, p) => { photos.push(p); return ''; })
    .replace(/\[\[feature:\s*(\w+)\s+(on|off)\s*\]\]/gi, (_, key, v) => { switches.push([key, v.toLowerCase() === 'on']); return ''; })
    .replace(/\n{3,}/g, '\n\n').trim();
  if (text) await sendText(jid, text, opts);
  if (markFailed) await sendText(jid, L.schoolMarkFailed);
  for (const p of photos) {
    const file = inInbox(p);
    if (!file) { log.warn({ p }, 'refused or missing photo'); await sendText(jid, L.photoMissing); continue; }
    const sent = await sock.sendMessage(jid, { image: fs.readFileSync(file) });
    rememberSent(sent, jid, `[photo ${path.basename(file)}]`);
  }
  for (const [key, on] of switches) {
    if (!isOwner(person) || !isFeature(key)) { log.warn({ key, from: person?.name }, 'feature switch refused'); continue; }
    const f = setFeature(key, on);
    log.info({ key, on, by: person.name }, 'feature switched on WhatsApp');
    await sendText(jid, on ? L.featureOn(f.name) : L.featureOff(f.name));
  }
  if ((reminders.length || cancels.length) && !isOn('reminders')) { log.warn('reminder directive while the feature is off'); return; }
  const fromPhone = phoneOf(person);
  for (const [when = '', who = 'me', what = '', repeat = ''] of reminders) {
    const [date, time] = when.split(/\s+/);
    const target = reminderTarget(who, jid, fromPhone);
    const r = target ? addReminder({ date, time, text: what, repeat: repeat.toLowerCase(), ...target, by: person?.name, tz: cfg.timezone }) : 'unknown recipient';
    if (typeof r === 'string') { log.warn({ why: r, when, who }, 'reminder refused'); await sendText(jid, L.reminderRefused(r)); }
    else log.info({ id: r.id, to: r.toName, by: r.by }, 'reminder set');
  }
  for (const id of cancels) {
    const r = cancelReminder(id, (x) => isOwner(person) || x.jid === jid || (fromPhone && (x.phone === fromPhone || x.byPhone === fromPhone)));
    log.info({ id, ok: !!r }, 'reminder cancel');
  }
}

// ---------- reminders (feature "reminders"; see lib/reminders.mjs) ----------
const phoneOf = (person) => Object.keys(people).find((p) => people[p] === person) || null;
/** Who a reminder goes to: "me", "here" (this chat), or a listed person's name. Members can only use this group. */
function reminderTarget(who, jid, fromPhone) {
  const w = String(who).toLowerCase();
  const group = jid.endsWith('@g.us');
  if (w === 'here' || (w === 'me' && !fromPhone)) return { target: group ? { jid } : { phone: fromPhone, byPhone: fromPhone }, toName: group ? 'this group' : people[fromPhone]?.name };
  if (!fromPhone) return null; // a group member can't send reminders to other chats
  const phone = w === 'me' ? fromPhone : findPhone(cfg, who);
  return phone ? { target: { phone, byPhone: fromPhone }, toName: people[phone].name } : null;
}
/** Reminders worth showing Claude in this chat, so it can list or cancel them. */
function reminderContext(jid, fromPhone) {
  if (!isOn('reminders')) return null;
  const list = pending((r) => (jid.endsWith('@g.us') ? r.jid === jid : r.phone === fromPhone || r.byPhone === fromPhone)).slice(0, 25);
  return list.length ? `[Pending reminders here (ids for [[reminder-cancel: id]]):]\n${describe(list)}` : null;
}
async function sendReminder(r) {
  if (!ready) return false;
  const from = r.by && r.by !== r.toName && r.jid == null ? ` ${L.reminderFrom(r.by)}` : '';
  const text = `⏰ ${r.text}${from}`;
  if (r.jid) {
    if (!isOn('groupChat') || !isRegistered(r.jid)) { log.warn({ id: r.id }, 'reminder for a group no longer listened to; dropped'); return true; }
    await sendText(r.jid, text); return true;
  }
  if (!people[r.phone]) { log.warn({ id: r.id }, 'reminder for someone no longer in config.json; dropped'); return true; }
  return pushTo(r.phone, text);
}

const featureSummary = () => L.featureList(featureList().map((f) => `${f.enabled ? '✅' : '⏸️'} ${f.name}`).join('\n'), SETTINGS_URL);

// ---------- media ----------
/** Photos and PDFs go to assistant/inbox so Claude can read them (the Read(./inbox/**) rule). */
async function saveMedia(m, phone) {
  const msg = m.message;
  const media = msg.imageMessage || msg.documentMessage || msg.documentWithCaptionMessage?.message?.documentMessage;
  if (!media) return null;
  try {
    const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: log, reuploadRequest: sock.updateMediaMessage });
    const ext = msg.imageMessage ? 'jpg' : (media.fileName?.split('.').pop()?.replace(/[^\w]/g, '') || 'bin');
    const name = `${Date.now()}-${phone}.${ext}`;
    fs.writeFileSync(path.join(INBOX_DIR, name), buf);
    return `inbox/${name}`;
  } catch (e) { log.error(e, 'media download failed'); return null; }
}
const attachNote = (rel) => (rel ? `\n[Attached file saved at: ${rel}]` : '');

/** Voice notes: transcribed locally with Whisper (lib/voice.mjs). */
async function transcribe(m, phone) {
  const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: log, reuploadRequest: sock.updateMediaMessage });
  const file = path.join(INBOX_DIR, `${Date.now()}-${phone}.ogg`);
  fs.writeFileSync(file, buf);
  const { transcribeAudio } = await import('./lib/voice.mjs');
  return transcribeAudio(file);
}

// ---------- WhatsApp ----------
let sock;
let ready = false;
let readySince = null;
let offlineSince = Date.now();
let loggedOut = false;
let qrShown = false;
const seenIds = new Set(); // message ids already handled (guards against duplicates on reconnect)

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
      console.log('\nScan this QR from the SPARE phone: WhatsApp → Settings → Linked devices → Link a device');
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
    // 'notify' = live. Messages that arrived while the bridge was restarting can come as
    // 'append'; take those too if they're under 10 minutes old (older ones are history).
    if (type !== 'notify' && type !== 'append') return;
    for (const m of messages) {
      if (!m.message || m.key.fromMe) continue;
      if (type === 'append' && Date.now() / 1000 - Number(m.messageTimestamp || 0) > 600) continue;
      if (seenIds.has(m.key.id)) continue;
      seenIds.add(m.key.id); if (seenIds.size > 2000) seenIds.delete(seenIds.values().next().value);
      const jid = m.key.remoteJid;
      const phone = senderPhone(m.key);
      if (jid?.endsWith('@g.us')) { onGroupMessage(m, jid, phone); continue; }
      if (!phone) { log.info({ from: jid }, 'ignored message from unknown sender'); continue; }
      enqueue(phone, () => handle(m, jid, phone, people[phone]));
    }
  });
}

// ---------- private chats ----------
async function handle(m, jid, phone, person) {
  const msg = m.message;
  let text = textOf(msg);

  // A 👍 on one of our messages = "yes, go ahead". Other reactions are ignored.
  let approved = null;
  if (msg.reactionMessage) {
    const ours = sentIndex[msg.reactionMessage.key?.id];
    if (!ours || !/^👍/.test(msg.reactionMessage.text || '')) return;
    approved = ours.text;
  }

  if (/^\/(new|reset|חדש)$/i.test(text)) {
    delete sessions[phone]; saveSessions();
    await sendText(jid, L.newChat);
    return;
  }
  if (/^\/features$/i.test(text)) { await sendText(jid, featureSummary()); return; }

  const attachment = await saveMedia(m, phone);
  let voiceNote = false;
  if (msg.audioMessage || msg.pttMessage) {
    if (!isOn('voiceNotes')) { await sendText(jid, L.voiceOff); return; }
    await sock.sendPresenceUpdate('composing', jid).catch(() => {});
    try {
      const spoken = await transcribe(m, phone);
      if (!spoken) { await sendText(jid, L.voiceUnclear); return; }
      text = text ? `${text}\n${spoken}` : spoken;
      voiceNote = true;
    } catch (e) {
      log.error(e, 'voice transcription failed');
      await sendText(jid, L.voiceFailed);
      return;
    }
  }
  if (!text && !attachment && !approved) return;

  await sock.sendPresenceUpdate('composing', jid).catch(() => {});
  const lines = [`[WhatsApp message from ${person.name} (${person.role || 'family'}), today is ${today()}` +
    `${voiceNote ? '; transcribed from a voice note, so wording may have small errors' : ''}]`];
  const auto = takePushed(phone);
  const rem = reminderContext(jid, phone);
  if (rem) lines.push(rem);
  if (auto.length) lines.push(`[Automatic messages you sent ${person.name} since their last message, for context:]\n${auto.map((a) => `---\n${a.text}`).join('\n')}`);
  const ctx = contextOf(msg);
  const quoted = ctx?.stanzaId && sentIndex[ctx.stanzaId];
  if (approved) lines.push(`[${person.name} reacted 👍 to this message of yours, meaning "yes, go ahead" (all items, if it listed several). If it suggested or asked something, do it now and confirm briefly. If it asked nothing, reply exactly NOTHING.]\n${approved}`);
  else {
    if (quoted) lines.push(`[They are replying to this message of yours:]\n${quoted.text}`);
    lines.push(`${text || '(no text)'}${attachNote(attachment)}`);
  }
  const reply = await askClaude(phone, lines.join('\n'), { school: isOn('schoolBrief') && schoolPeople(cfg).includes(phone) });
  await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  if (isNothing(reply)) return;
  await sendReply(jid, reply, person);
}

// ---------- group chats (feature "groupChat") ----------
// Privacy rules:
//  - Only groups an owner registered by sending /group inside them are listened to (/ungroup
//    stops it). Every other group is ignored entirely: nothing read, nothing stored.
//  - A message reaches Claude only if it says the assistant's name, @mentions it, replies to
//    one of its messages, or is a 👍 on one of its messages.
//  - The last 5 other text messages are kept in memory only (never written to disk, gone on
//    restart) and passed on only when it's called, so "add that" works.
//  - With vouchers / school / deliveries on, photos and messages with school or courier words
//    are checked once; anything else is dropped with no reply and no record (photos deleted).
//  - People not in config.json can only call it when "groupMembers" is on, and then run with
//    email tools blocked (lib/claude.mjs).
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NAME_RE = new RegExp(`(${[cfg.assistantName, ...(cfg.aliases || [])].filter(Boolean).map(escRe).join('|')})`, 'i');
const SCHOOL_RE = /(\btests?\b|\bexams?\b|\bquiz|homework|assignment|project due|hand in|presentation|מבחן|מבחנים|בוחן|בחינ|בגרות|שיעורי[ -]?בית|הגשה|להגיש|מטלה|מטלות|פרויקט|מצגת)/i;
const DELIVERY_RE = /(parcel|package|delivery|tracking|pickup point|pick-up point|locker|courier|out for delivery|חבילה|משלוח|נקודת איסוף|לוקר|קוד איסוף|מספר מעקב|שליח)/i;
let groups = readJson(GROUPS_FILE, []);
const saveGroups = () => writeJson(GROUPS_FILE, groups);
const isRegistered = (jid) => groups.some((g) => g.jid === jid);
const groupBufs = new Map(); // jid → last 5 texts, memory only
function groupBufPush(jid, name, text) {
  if (!text) return;
  const buf = groupBufs.get(jid) || [];
  buf.push({ name, text: String(text).slice(0, 600), ts: Date.now() });
  while (buf.length > 5) buf.shift();
  groupBufs.set(jid, buf);
}
const groupContext = (jid) => (groupBufs.get(jid) || []).filter((g) => g.ts > Date.now() - 30 * 60 * 1000).map((g) => `- ${g.name}: ${g.text}`).join('\n');
// What happened to each group message, without its content (to diagnose "it didn't answer").
const glog = (jid, person, what) => log.info({ group: jid.split('@')[0].slice(-6), from: person.name, what }, 'group message');
function mentionsMe(ctx) {
  const mine = [sock?.user?.id, sock?.user?.lid].filter(Boolean).map(digits);
  return (ctx?.mentionedJid || []).some((j) => mine.includes(digits(j)));
}
function groupChecks() {
  return ['vouchers', 'school', 'deliveries'].filter((k) => isOn(k));
}

function onGroupMessage(m, jid, phone) {
  if (!isOn('groupChat')) return;
  let person = phone && people[phone];
  if (!person) {
    if (!isRegistered(jid) || !isOn('groupMembers')) return; // never read, never stored
    const k = m.key;
    const from = [k.participantAlt, k.participant].find((j) => j?.endsWith('@s.whatsapp.net')) || k.participant || '';
    phone = digits(from) || 'member';
    person = { name: (m.pushName || '').trim() || 'a group member', role: 'member' };
  }
  const msg = m.message;
  const text = textOf(msg);
  const q = `g:${jid}`;

  // Registering a group is an explicit act by an owner, from inside the group.
  if (/^\/group$/i.test(text) && isOwner(person)) {
    if (!isRegistered(jid)) { groups.push({ jid, since: new Date().toISOString() }); saveGroups(); }
    log.info({ groups: groups.length }, 'group registered');
    const checks = groupChecks().map((k) => L.groupChecks[k]);
    enqueue(q, () => sendText(jid, checks.length ? L.groupOnWithChecks(cfg.assistantName, checks.join(', ')) : L.groupOn(cfg.assistantName)));
    return;
  }
  if (!isRegistered(jid)) return;
  if (/^\/ungroup$/i.test(text) && isOwner(person)) {
    groups = groups.filter((g) => g.jid !== jid); saveGroups(); groupBufs.delete(jid);
    log.info('group unregistered');
    enqueue(q, () => sendText(jid, L.groupOff));
    return;
  }

  const reaction = msg.reactionMessage;
  if (reaction) {
    const ours = sentIndex[reaction.key?.id];
    if (ours && /^👍/.test(reaction.text || '')) { glog(jid, person, 'approved 👍'); enqueue(q, () => handleGroup(m, jid, phone, person, { approved: ours.text })); }
    return;
  }

  const ctx = contextOf(msg);
  const quotedOurs = ctx?.stanzaId && sentIndex[ctx.stanzaId];
  const called = NAME_RE.test(text) || mentionsMe(ctx) || !!quotedOurs;
  const checks = groupChecks();
  if (!called && msg.imageMessage && (checks.includes('vouchers') || checks.includes('school'))) {
    glog(jid, person, 'photo → check'); enqueue(q, () => checkUncalled(m, jid, phone, person)); return;
  }
  if (!called && ((checks.includes('school') && SCHOOL_RE.test(text)) || (checks.includes('deliveries') && DELIVERY_RE.test(text)))) {
    glog(jid, person, 'keywords → check'); groupBufPush(jid, person.name, text); enqueue(q, () => checkUncalled(m, jid, phone, person)); return;
  }
  if (!called) { groupBufPush(jid, person.name, text); return; } // memory only, last 5
  const quotedOther = !quotedOurs && ctx?.quotedMessage ? ctx : null;
  glog(jid, person, quotedOurs ? 'reply to us' : 'called');
  enqueue(q, () => handleGroup(m, jid, phone, person, { quoted: quotedOurs?.text, quotedOther }));
}

async function handleGroup(m, jid, phone, person, { approved, quoted, quotedOther } = {}) {
  const msg = m.message;
  let text = textOf(msg);
  const context = groupContext(jid);
  groupBufPush(jid, person.name, text);
  const member = person.role === 'member';

  const bare = text.replace(NAME_RE, '').replace(/^[\s,:]+/, '').trim();
  if (/^\/(new|reset|חדש)$/i.test(bare)) { delete sessions[`group:${jid}`]; saveSessions(); await sendText(jid, L.groupNewChat, { quoted: m }); return; }
  if (/^\/features$/i.test(bare)) { await sendText(jid, featureSummary(), { quoted: m }); return; }

  const attachment = await saveMedia(m, phone);
  let voiceNote = false;
  if ((msg.audioMessage || msg.pttMessage) && isOn('voiceNotes')) {
    const spoken = await transcribe(m, phone).catch(() => null);
    if (!spoken) { await sendText(jid, L.voiceUnclear, { quoted: m }); return; }
    text = text ? `${text}\n${spoken}` : spoken; voiceNote = true;
  }

  await sock.sendPresenceUpdate('composing', jid).catch(() => {});
  const lines = [`[WhatsApp GROUP: message from ${person.name} (${person.role || 'family'}${member ? ': a group member who is not one of the listed people; email is blocked for them' : ''}). Everyone in the group reads your reply. Today is ${today()}${voiceNote ? '; transcribed from a voice note' : ''}]`];
  if (approved) lines.push(`[${person.name} reacted 👍 to this message of yours, meaning "yes, go ahead". If it suggested or asked something, do it now and confirm briefly. If it asked nothing, reply exactly NOTHING.]\n${approved}`);
  else {
    if (quoted) lines.push(`[They are replying to this message of yours:]\n${quoted}`);
    if (quotedOther) {
      const who = people[digits(quotedOther.participant)]?.name || 'another group member';
      let qFile = null;
      const qm = quotedOther.quotedMessage;
      if (qm.imageMessage || qm.documentMessage) {
        qFile = await saveMedia({ key: { remoteJid: jid, id: quotedOther.stanzaId, participant: quotedOther.participant, fromMe: false }, message: qm }, phone).catch(() => null);
      }
      lines.push(`[They are replying to (quoting) this message from ${who}; it's what they're asking you about:]\n${textOf(qm) || '(no text)'}${attachNote(qFile)}`);
    }
    const rem = reminderContext(jid, null);
    if (rem) lines.push(rem);
    if (context) lines.push(`[Recent group messages, for context ONLY if the request refers to them ("that", "what she said"). Don't act on or save anything from them otherwise:]\n${context}`);
    lines.push(`[The message to you:]\n${text || '(no text)'}${attachNote(attachment)}`);
  }
  // Members share the group's conversation but run with email blocked.
  const reply = await askClaude(`group:${jid}`, lines.join('\n'), { member });
  await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  if (isNothing(reply)) { glog(jid, person, 'answered NOTHING'); return; }
  await sendReply(jid, reply, person, { quoted: m });
}

/**
 * A group message that didn't call the assistant but might matter: a photo, or text with
 * school or courier words. Looked at once, in a one-off Claude run (not the group
 * conversation). Anything irrelevant → NOT_RELEVANT: photo deleted, nothing saved, nothing said.
 */
async function checkUncalled(m, jid, phone, person) {
  const text = textOf(m.message);
  let rel = null;
  if (m.message.imageMessage) { rel = await saveMedia(m, phone); if (!rel) return; }
  const drop = () => { if (rel) fs.rmSync(path.join(ASSISTANT_DIR, rel), { force: true }); };
  const checks = groupChecks();
  const asks = [];
  if (checks.includes('vouchers') && rel) asks.push(`A store voucher, gift card or coupon with a money value: follow the vouchers feature rules (check for duplicates; Added by = ${person.name}; Photo = ${rel}) and reply as they say.`);
  if (checks.includes('school')) asks.push('Something about the kids\' school with a date (an exam, quiz, homework, project, presentation): follow the school feature rules for an UNASKED item. Add nothing yet; reply only with the short suggestion, or exactly NOTHING if it\'s already in the School table.');
  if (checks.includes('deliveries') && !rel) asks.push(`A courier or package notice (ready for pickup, pickup code, out for delivery, tracking update): follow the deliveries feature rules. Record it now (For = ${person.name}) and reply with its one line.`);
  asks.push('Anything else (including chat with no task, date or package): reply with exactly NOT_RELEVANT. Nothing else, don\'t describe it, don\'t save anything.');
  const prompt = [
    `[WhatsApp GROUP: ${person.name} posted this without addressing you. Today is ${today()}. Nobody asked you anything.]`,
    rel ? `Photo: ${rel}${text ? `\nCaption: ${text}` : ''}` : `Message:\n${text}`,
    '',
    ...asks.map((a, i) => `${i + 1}. ${a}`),
  ].join('\n');
  const reply = await askClaude(null, prompt, { member: person.role === 'member' });
  if (/^\s*NOT_RELEVANT\s*$/.test(reply) || isNothing(reply) || reply === L.error) { drop(); glog(jid, person, 'check: nothing'); return; }
  await sendReply(jid, reply, person, { quoted: m });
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
  for (const phone of owners(cfg)) await pushTo(phone, L.backOnline(reason));
}

// ---------- morning brief ----------
// Checked every minute instead of at one exact time, so a computer that slept through
// briefTime still sends it when it wakes. Up to 4 tries a day, 15 minutes apart.
const briefTries = {};
let lastBriefTry = 0;
let briefRunning = false;
async function maybeBrief() {
  if (!isOn('morningBrief')) return;
  const { date, mins } = zonedNow(cfg.timezone);
  if (mins < hhmmToMins(cfg.briefTime) || mins >= hhmmToMins(cfg.briefUntil)) return;
  if (fs.existsSync(sentMarker(date))) return;
  if (!ready || briefRunning) return;
  if ((briefTries[date] || 0) >= 4 || Date.now() - lastBriefTry < 15 * 60 * 1000) return;
  briefTries[date] = (briefTries[date] || 0) + 1; lastBriefTry = Date.now();
  briefRunning = true;
  log.info({ date, attempt: briefTries[date] }, 'running morning brief');
  try {
    const result = await runSweep({ cfg, send: pushTo, log });
    log.info({ result }, 'morning brief finished');
  } catch (e) {
    log.error(e, 'morning brief crashed');
  } finally {
    briefRunning = false;
  }
}

// ---------- other scheduled jobs ----------
// Each slot runs once a day, any time within `window` minutes after `at`, so a sleeping
// computer catches up on wake. A slot is marked done only when the job succeeds; failures
// retry every 15 minutes, up to 3 times. Markers: state/job-<id>-<date>-<HHMM>.
const JOBS = [
  { id: 'events', feature: 'leaveNow', at: ['06:45', '12:00'], window: 300, run: todayEvents },
  { id: 'email', feature: 'emailScan', at: cfg.emailScanTimes, window: 240, run: emailScan },
  { id: 'week', feature: 'weekAhead', at: [cfg.weekAheadTime], days: [cfg.weekAheadDay], window: 180, run: weekAhead },
  { id: 'mashov', feature: 'schoolBrief', at: [cfg.schoolBriefTime], days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'], window: 180, run: schoolBrief },
];
const jobRunning = {};
const jobTries = {};
function maybeJobs() {
  if (!ready) return;
  const { date, mins } = zonedNow(cfg.timezone);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: cfg.timezone, weekday: 'short' }).format(new Date());
  const features = Object.fromEntries(featureList().map((f) => [f.key, f.enabled]));
  for (const job of JOBS) {
    if (!features[job.feature] || jobRunning[job.id]) continue;
    if (job.days && !job.days.map((d) => String(d).slice(0, 3).toLowerCase()).includes(day.toLowerCase())) continue;
    // The latest slot that has started and is still inside its window.
    const slot = [...(job.at || [])].reverse().find((s) => mins >= hhmmToMins(s) && mins < hhmmToMins(s) + job.window);
    if (!slot) continue;
    const marker = path.join(STATE_DIR, `job-${job.id}-${date}-${slot.replace(':', '')}`);
    if (fs.existsSync(marker)) continue;
    const tries = (jobTries[marker] ||= { n: 0, last: 0 });
    if (tries.n >= 3 || Date.now() - tries.last < 15 * 60 * 1000) continue;
    tries.n++; tries.last = Date.now(); jobRunning[job.id] = true;
    log.info({ job: job.id, slot, attempt: tries.n }, 'running scheduled job');
    job.run({ cfg, send: pushTo, log, features })
      .then((ok) => { if (ok) fs.writeFileSync(marker, new Date().toISOString()); else log.warn({ job: job.id }, 'scheduled job failed'); })
      .catch((e) => log.error(e, `job ${job.id} crashed`))
      .finally(() => { jobRunning[job.id] = false; });
  }
}

// ---------- local HTTP endpoint (127.0.0.1 only; see lib/admin.mjs) ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function startHttp() {
  adminToken(); // create it now, so scripts on this computer can read it
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      if (!hostAllowed(req, cfg.httpPort)) { res.writeHead(403).end('forbidden'); return; }
      const url = (req.url || '/').split('?')[0];
      const json = (code, v) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.method === 'GET' && url === '/health') {
        const whatsapp = loggedOut ? 'logged_out' : ready ? 'connected' : 'disconnected';
        json(ready ? 200 : 503, { whatsapp, since: readySince, pid: process.pid });
        return;
      }
      if (req.method === 'GET' && url === '/') {
        const whatsapp = loggedOut ? 'logged_out' : ready ? 'connected' : 'disconnected';
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' })
          .end(settingsPage({ cfg, features: featureList(), whatsapp, groups: isOn('groupChat') ? groups.length : 0 }));
        return;
      }
      if (!tokenOk(req)) { res.writeHead(401).end('missing or wrong token'); return; }
      try {
        if (req.method === 'GET' && url === '/api/features') { json(200, { features: featureList() }); return; }
        if (req.method === 'POST' && url === '/api/features') {
          const { key, on } = await readBody(req);
          const f = setFeature(key, on);
          if (!f) { res.writeHead(400).end('unknown feature'); return; }
          log.info({ key, on: !!on }, 'feature switched on the settings page');
          json(200, { ok: true, state: Object.fromEntries(featureList().map((x) => [x.key, x.enabled])) });
          return;
        }
        if (req.method === 'POST' && url === '/send') {
          const { to, text } = await readBody(req);
          const phone = findPhone(cfg, to);
          if (!phone) { res.writeHead(400).end('unknown recipient'); return; }
          if (!ready) { res.writeHead(503).end('whatsapp not connected'); return; }
          const ok = await pushTo(phone, String(text || ''));
          res.writeHead(ok ? 200 : 500).end(ok ? 'sent' : 'send failed');
          return;
        }
        res.writeHead(404).end();
      } catch (e) { log.error(e); res.writeHead(500).end(String(e.message || e)); }
    });
    // The port doubles as a single-instance lock: a second copy exits quietly. That makes it
    // safe for the Windows scheduled task to re-launch the bridge every few minutes.
    server.on('error', (e) => {
      if (e.code === 'EADDRINUSE') { log.info(`port ${cfg.httpPort} in use, bridge already running`); process.exit(0); }
      throw e;
    });
    server.listen(cfg.httpPort, '127.0.0.1', () => { log.info(`settings and local endpoint on ${SETTINGS_URL}`); resolve(); });
  });
}

// ---------- go ----------
if (PAIR_ONLY) {
  await start();
} else {
  await startHttp();
  if (cfg.keepAwake) keepAwake(log);
  await start();
  const tick = () => {
    watchdog(); maybeBrief(); maybeJobs();
    if (ready && isOn('leaveNow')) leaveTick({ cfg, send: pushTo, log }).catch((e) => log.warn(e, 'leave-now failed'));
  };
  setInterval(tick, 60 * 1000);
  setInterval(() => { if (isOn('reminders')) reminderTick({ send: sendReminder, log, tz: cfg.timezone }).catch((e) => log.warn(e, 'reminders failed')); }, 20 * 1000);
  setTimeout(tick, 15 * 1000); // shortly after connecting
}
