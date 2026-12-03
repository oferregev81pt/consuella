// School brief from Mashov (משו"ב), the Israeli school system: today's timetable, recent
// homework, new teacher messages and, only if switched on, new grades and behaviour notes.
// Reads only. The text is built here by fixed rules; Claude isn't involved in writing it.
//
// Ported to Node from https://github.com/ofershap/mashov-parent-brief (MIT, © 2026 Ofer Shapira),
// with the API calls as in https://github.com/t0mer/pymashov. Mashov's API is unofficial and
// can change: anything unexpected stops with an error instead of sending a brief with gaps.
//
// The login and the "already reported" list live OUTSIDE this folder, in ~/.config/consuella/
// (mashov.env, mashov-state.json), so they're never committed and aren't in Claude's folder.
//
// Run from this file's folder:
//   node mashov.mjs --init            create mashov.env to fill in
//   node mashov.mjs --schools <text>  find a school's code (semel); no login
//   node mashov.mjs --check           log in once; show the kids' ids and the timetable by day number
//   node mashov.mjs --demo            a brief from made-up data; no login
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const BASE = 'https://web.mashov.info';
const DIR = process.env.CONSUELLA_PRIVATE_DIR || path.join(os.homedir(), '.config', 'consuella');
export const ENV_FILE = path.join(DIR, 'mashov.env');
const STATE_FILE = path.join(DIR, 'mashov-state.json');
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const RECENT_DAYS = 7; // homework and messages older than this are never shown

const TEMPLATE = `# Mashov login. Stays on this computer. Never paste these into a chat.
# Your ID number (ת.ז.) and Mashov password. No password yet? https://web.mashov.info/students/recover
MASHOV_USERNAME=
MASHOV_PASSWORD=
# School code (סמל). Find it with: node mashov.mjs --schools "part of the name"
MASHOV_SEMEL=
# Kids: name=student id, separated by commas. --check shows the ids.
MASHOV_KIDS=
# Which weekday is "day 1" in the timetable (ראשון / שני / ...). Compare --check with the Mashov site.
MASHOV_DAY1_IS=
# New grades / behaviour notes (positive and negative): 1 = on, empty = off.
MASHOV_GRADES=
MASHOV_BEHAVIOR=

# Another kid in a different school? Fill these too. Login is the same unless given.
MASHOV_SEMEL_2=
MASHOV_KIDS_2=
#MASHOV_USERNAME_2=
#MASHOV_PASSWORD_2=
`;

/** kind: 'config' | 'login' | 'shape' | 'net'. Messages never contain school data or the login. */
class MashovError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const fail = (kind, message) => { throw new MashovError(kind, message); };

// ---------- settings and state ----------
function readEnv() {
  if (!fs.existsSync(ENV_FILE)) return null;
  const env = {};
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0 && !line.trim().startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return env;
}
const READ_FILE = path.join(DIR, 'mashov-read.json'); // { briefs: { date: [homework ids, in order] }, read: [ids] }
const readMarks = () => { try { return JSON.parse(fs.readFileSync(READ_FILE, 'utf8')); } catch { return { briefs: {}, read: [] }; } };
function saveMarks(marks) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(READ_FILE, JSON.stringify(marks), { mode: 0o600 });
}
/**
 * Hide homework from the next briefs (or bring it back). `which` is "all" or "1,3": the numbers in
 * the brief of that date. Returns how many items matched. Nothing is changed in Mashov itself.
 */
export function markHomework(date, which, read = true) {
  const marks = readMarks();
  const ids = marks.briefs[date] || [];
  const picked = /^all$/i.test(which.trim()) ? ids : which.split(',').map((n) => ids[+n - 1]).filter(Boolean);
  if (!picked.length) return 0;
  const rest = marks.read.filter((id) => !picked.includes(id));
  marks.read = read ? [...rest, ...picked].slice(-500) : rest;
  saveMarks(marks);
  return picked.length;
}
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
function saveState(s) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s), { mode: 0o600 });
}
const on = (v) => /^(1|true|yes|on)$/i.test(v || '');

/** One entry per school: the main one, plus _2 and _3. */
function accounts(env, { needKids = true } = {}) {
  const out = [];
  for (const s of ['', '_2', '_3']) {
    const semel = env[`MASHOV_SEMEL${s}`];
    if (s && !semel) continue;
    const a = { username: env[`MASHOV_USERNAME${s}`] || env.MASHOV_USERNAME, password: env[`MASHOV_PASSWORD${s}`] || env.MASHOV_PASSWORD, semel };
    if (!a.username || !a.password || !a.semel) fail('config', 'חסרים פרטי התחברות ב-mashov.env');
    a.kids = (env[`MASHOV_KIDS${s}`] || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
      const [name, id] = x.split('=').map((y) => y?.trim());
      if (!name || !/^[\w-]+$/.test(id || '')) fail('config', `MASHOV_KIDS${s} לא תקין (צריך שם=מזהה)`);
      return { name, id };
    });
    if (needKids && !a.kids.length) fail('config', `MASHOV_KIDS${s} ריק`);
    out.push(a);
  }
  return out;
}

// ---------- Mashov API (one login per school, read-only) ----------
/** The school year Mashov expects: 2027 from August 2026. */
const schoolYear = (date) => { const [y, m] = date.split('-').map(Number); return String(m >= 8 ? y + 1 : y); };

async function call(fetchFn, url, opts) {
  try { return await fetchFn(BASE + url, { ...opts, signal: AbortSignal.timeout(20000) }); }
  catch (e) { return fail('net', `אין תשובה ממשו"ב (${e.name})`); }
}
async function jsonOf(res, what) {
  try { return await res.json(); } catch { return fail('shape', `${what}: התשובה אינה JSON`); }
}

async function login(a, year, fetchFn) {
  const res = await call(fetchFn, '/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: a.username, password: a.password, semel: a.semel, year }),
  });
  if (res.status >= 500 || res.status === 429 || res.status === 408) fail('net', `משו"ב לא זמין (${res.status})`);
  if (!res.ok) fail('login', `משו"ב דחה את ההתחברות (${res.status})`);
  const csrf = res.headers.get('x-csrf-token');
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  if (!csrf || !cookie) fail('shape', 'תשובת ההתחברות במבנה לא מוכר');
  const info = await jsonOf(res, 'התחברות');
  return { info, csrf, cookie, get: reader({ csrf, cookie }, fetchFn) };
}

/** Reads one list with a logged-in session. */
function reader({ csrf, cookie }, fetchFn) {
  return async (url, what) => {
    const r = await call(fetchFn, url, { headers: { 'x-csrf-token': csrf, cookie } });
    if (r.status >= 500 || r.status === 429 || r.status === 408) fail('net', `${what}: משו"ב לא זמין (${r.status})`);
    if (!r.ok) fail('shape', `${what}: שגיאה ${r.status}`);
    const rows = await jsonOf(r, what);
    if (!Array.isArray(rows) || rows.some((x) => !x || typeof x !== 'object')) fail('shape', `${what}: מבנה לא מוכר`);
    return rows;
  };
}

// ---------- mapping ----------
const first = (o, keys) => { for (const k of keys) if (o[k] !== null && o[k] !== undefined && o[k] !== '') return String(o[k]).trim(); return ''; };
const day = (s) => String(s || '').match(/^(\d{4}-\d{2}-\d{2})/)?.[1] || '';
const dm = (s) => { const d = day(s); return d ? `${+d.slice(8)}.${+d.slice(5, 7)}` : ''; };
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

function lessonRow(r) {
  const tt = r.timeTable; const gd = r.groupDetails;
  if (!tt || !gd || !Number.isInteger(tt.lesson) || !Number.isInteger(tt.day) || !gd.subjectName) fail('shape', 'מערכת שעות: מבנה לא מוכר');
  return { day: tt.day, lesson: tt.lesson, subject: String(gd.subjectName) };
}
function lessonsToday(rows, date, day1) {
  const all = rows.map(lessonRow);
  if (all.length && !DAYS.includes(day1)) fail('config', 'חסר MASHOV_DAY1_IS ב-mashov.env');
  const n = ((weekdayOf(date) - DAYS.indexOf(day1) + 7) % 7) + 1;
  const seen = new Set();
  return all.filter((l) => l.day === n).sort((a, b) => a.lesson - b.lesson)
    .filter((l) => { const k = `${l.lesson}|${l.subject}`; return !seen.has(k) && seen.add(k); });
}

const recentFrom = (date, days = RECENT_DAYS) => new Date(Date.parse(`${date}T12:00:00Z`) - days * 86400e3).toISOString().slice(0, 10);

/** Homework given in the last week. lessonDate is when it was given, not when it's due. */
function recentHomework(rows, date, student, days) {
  const from = recentFrom(date, days);
  if (rows.some((r) => !('homework' in r) || !day(r.lessonDate))) fail('shape', 'שיעורי בית: מבנה לא מוכר');
  return rows.filter((r) => day(r.lessonDate) >= from && day(r.lessonDate) <= date)
    .map((r) => ({ subject: first(r, ['subjectName']), text: [r.homework, r.remark].filter(Boolean).join(' — '), given: r.lessonDate, id: hash(`${student}|${r.lessonDate}|${r.subjectName}|${r.homework}`) }))
    .filter((h) => h.text).sort((a, b) => day(b.given).localeCompare(day(a.given)));
}

function mapGrades(rows) {
  const out = rows.map((r) => {
    const g = { subject: first(r, ['subject', 'subjectName']), title: first(r, ['event', 'eventName', 'gradingEvent', 'title']), date: first(r, ['date', 'gradingEventDate', 'eventDate']), score: first(r, ['grade', 'gradeValue', 'score', 'textualGrade']) };
    return { ...g, key: `grade|${g.subject}|${g.title}|${day(g.date)}`, rev: g.score };
  }).filter((g) => g.score);
  if (rows.length && !out.length) fail('shape', 'ציונים: לא נקרא אף ציון');
  return out;
}

// Exact event names the source project verified. Attendance and unknown types are never shown.
const POSITIVE = ['חיזוק חיובי'];
const NEGATIVE = ['איחור', 'הפרעה', 'אי הבאת ציוד', 'אי הבאת ספר קריאה', 'אי הכנת שיעורי בית', 'אי הכנת משימות כיתה', 'אי הגעה בתלבושת', 'אי ביצוע הוראות מורה', 'אלימות', 'אי התארגנות'];
function mapBehavior(rows) {
  return rows.map((r) => {
    const type = first(r, ['type', 'achvaName', 'eventName', 'name']);
    if (!type) fail('shape', 'התנהגות: רשומה בלי סוג');
    const b = { type, subject: first(r, ['subject', 'subjectName']), teacher: first(r, ['reporter', 'teacher', 'reporterName']), date: first(r, ['date', 'lessonDate', 'eventDate']) };
    return { ...b, icon: POSITIVE.includes(type) ? '🌟' : '⚠️', key: `behave|${type}|${b.subject}|${b.teacher}|${day(b.date)}|${r.lesson ?? ''}`, rev: '' };
  }).filter((b) => POSITIVE.includes(b.type) || NEGATIVE.includes(b.type));
}

/** The message's page on the Mashov site (opens only for someone logged in to that school). */
const messageLink = (id) => (/^[\w-]+$/.test(id) ? `${BASE}/students/main/mailbox/conversation/${id}` : '');
function mapMessages(rows) {
  return rows.map((r) => {
    const subject = first(r, ['subject', 'title']);
    const sent = first(r, ['sendTime', 'date', 'sentDate', 'sendDate']);
    if (!subject && !sent) fail('shape', 'הודעות: מבנה לא מוכר');
    const last = Array.isArray(r.messages) ? r.messages[0] : null;
    return { subject: subject || '(ללא נושא)', sent, sender: first(r, ['senderName', 'sender', 'from']) || first(last || {}, ['senderName']), file: !!(r.hasAttachments || r.hasAttachment || r.attachments?.length), unread: !!r.isNew, link: messageLink(first(r, ['conversationId'])), key: `msg|${first(r, ['conversationId']) || subject}|${sent}`, rev: '' };
  });
}

// ---------- collecting and formatting ----------
/** seen: { hash: hash } from the last brief, or undefined on the first run. Returns { text, seen, homework }; text is '' when there's nothing to report. */
async function build(env, date, seen, fetchFn) {
  const now = { ...seen };
  // Keeps what wasn't reported yet. A first run records what exists without reporting it.
  const baseline = {};
  const fresh = (scope, items) => items.filter((x) => {
    const id = hash(`${scope}|${x.key}`); const rev = hash(x.rev);
    const old = now[id];
    now[id] = rev;
    if (old === rev || baseline[scope]) return false;
    x.updated = old !== undefined;
    return true;
  });
  // Each list gets its own baseline, so switching grades on later doesn't send the whole year.
  const started = (scope) => { const k = `started|${scope}`; if (!now[k]) baseline[scope] = true; now[k] = '1'; };

  const schools = [];
  const { read } = readMarks();
  for (const a of accounts(env)) {
    const { get } = await login(a, env.MASHOV_YEAR || schoolYear(date), fetchFn);
    const kids = [];
    for (const { name, id } of a.kids) {
      const kid = { name, lessons: lessonsToday(await get(`/api/students/${id}/timetable`, 'מערכת שעות'), date, env.MASHOV_DAY1_IS), homework: recentHomework(await get(`/api/students/${id}/homework`, 'שיעורי בית'), date, id).filter((h) => !read.includes(h.id)), grades: [], behavior: [] };
      if (on(env.MASHOV_GRADES)) { const s = `${id}|grades`; started(s); kid.grades = fresh(s, mapGrades(await get(`/api/students/${id}/grades`, 'ציונים'))); }
      if (on(env.MASHOV_BEHAVIOR)) { const s = `${id}|behavior`; started(s); kid.behavior = fresh(s, mapBehavior(await get(`/api/students/${id}/behave`, 'התנהגות'))); }
      kids.push(kid);
    }
    const inbox = mapMessages(await get('/api/mail/inbox/conversations?skip=0&take=10', 'הודעות'));
    const s = `${a.semel}|mail`; started(s);
    const firstRun = baseline[s];
    const news = fresh(s, inbox);
    // Each message is reported once. The age limit stops an old one that moves up the inbox from looking new.
    schools.push({ kids, messages: (firstRun ? inbox.filter((m) => m.unread) : news).filter((m) => !day(m.sent) || day(m.sent) >= recentFrom(date)) });
  }
  const homework = schools.flatMap((s) => s.kids).flatMap((k) => k.homework.map((h) => h.id));
  const any = schools.some((s) => s.messages.length || s.kids.some((k) => k.lessons.length || k.homework.length || k.grades.length || k.behavior.length));
  return { text: any ? format(date, schools) : '', seen: now, homework };
}

/** Mashov's inbox is per login, not per kid, so messages go under the kid (or kids) of that school. */
function format(date, schools) {
  const [y, m, d] = date.split('-').map(Number);
  const blocks = [`🎒 *בריף בית ספר - יום ${DAYS[weekdayOf(date)]}, ${d}.${m}.${y}*`];
  let i = 0; let n = 0;
  for (const { kids, messages } of schools) {
    for (const k of kids) {
      blocks.push(`${['📘', '📗', '📙', '📕', '📓'][i++ % 5]} *${k.name}*`);
      blocks.push(`🕐 *מערכת:* ${k.lessons.map((l) => `${l.lesson}. ${l.subject}`).join(' · ') || 'אין שיעורים היום במערכת'}`);
      if (k.homework.length) blocks.push(`📚 *שיעורי בית (מהשבוע האחרון):*\n${k.homework.map((h) => `${++n}. ${h.subject}: ${h.text} (ניתן ${dm(h.given)})`).join('\n')}`);
      for (const g of k.grades) blocks.push(`${g.updated ? '🔄 *ציון עודכן:*' : '🆕 *ציון חדש:*'} ${g.subject}: ${g.score}${g.title ? ` (${g.title})` : ''}${dm(g.date) ? `, ${dm(g.date)}` : ''}`);
      for (const b of k.behavior) blocks.push(`${b.icon} *${b.type}:* ${[b.subject, b.teacher, dm(b.date)].filter(Boolean).join(', ')}`);
    }
    if (messages.length) blocks.push(`💬 *הודעות חדשות${kids.length > 1 ? ` (${kids.map((k) => k.name).join(', ')})` : ''}:*\n${messages.map((x) => `· ${x.sender ? `${x.sender}: ` : ''}${x.subject}${x.file ? ' 📎' : ''}${dm(x.sent) ? ` (${dm(x.sent)})` : ''}${x.link ? `\n${x.link}` : ''}`).join('\n')}`);
  }
  if (n) blocks.push('✅ לסמן שיעורי בית כנקראו: "קראתי 1,3", או 👍 לסימון הכול.');
  return blocks.join('\n\n');
}

// ---------- the scheduled job ----------
/**
 * Send today's brief to everyone in `to`; problems go to `owner`. send(who, text) → true once
 * accepted. Returns true when done for today, false to retry. A rejected login is never retried
 * until mashov.env changes, because repeated attempts could lock the account.
 */
export async function schoolBrief({ date, to, owner, send, log = () => {}, dryRun = false, fetchFn = fetch }) {
  const env = readEnv();
  if (!env?.MASHOV_USERNAME) { log('mashov: not set up (mashov.env is missing or blank)'); return true; }
  const state = readState();
  const version = fs.statSync(ENV_FILE).mtimeMs;
  if (state.blocked === version) { log('mashov: login was rejected; waiting for mashov.env to change'); return true; }
  if (!dryRun && state.sentOn === date) return true;

  // A brief that reached only some people is kept, so a retry sends the same text to the rest.
  if (dryRun || state.pending?.date !== date) {
    let made;
    try { made = await build(env, date, state.seen, fetchFn); }
    catch (e) {
      const err = e instanceof MashovError ? e : new MashovError('shape', `שגיאה לא צפויה (${e.name})`);
      log(`mashov: ${err.kind}: ${err.message}`);
      if (err.kind === 'login') { state.blocked = version; saveState(state); }
      if (dryRun) return false;
      if (err.kind === 'net') {
        state.fails = { date, n: (state.fails?.date === date ? state.fails.n : 0) + 1 };
        saveState(state);
        if (state.fails.n < 3) return false;
      }
      await send(owner, `⚠️ לא הצלחתי להביא את הבריף ממשו"ב: ${err.message}.${err.kind === 'login' ? ' לא אנסה שוב עד שהקובץ mashov.env יעודכן, כדי לא לנעול את החשבון.' : ''}`);
      return true;
    }
    if (dryRun) { if (!made.text) log('mashov: nothing new, nothing would be sent'); else for (const who of to) await send(who, made.text); return true; }
    if (!made.text) { log('mashov: nothing new'); saveState({ seen: made.seen, sentOn: date }); return true; }
    const marks = readMarks();
    marks.briefs = Object.fromEntries([...Object.entries(marks.briefs).filter(([d]) => d !== date), [date, made.homework]].slice(-14));
    saveMarks(marks);
    state.pending = { date, text: made.text, seen: made.seen, left: [...to] };
    saveState(state);
  }
  for (const who of [...state.pending.left]) {
    if (!(await send(who, state.pending.text))) continue;
    state.pending.left = state.pending.left.filter((x) => x !== who);
    saveState(state);
  }
  if (state.pending.left.length) return false;
  saveState({ seen: state.pending.seen, sentOn: date });
  return true;
}

// ---------- questions on WhatsApp (mashov-mcp.mjs) ----------
const SESSION_FILE = path.join(DIR, 'mashov-session.json'); // a login is reused for 10 minutes
const readSessions = () => { try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return {}; } };
const saveSessions = (s) => fs.writeFileSync(SESSION_FILE, JSON.stringify(s), { mode: 0o600 });
const israelDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export function kidNames() {
  try { return accounts(readEnv() || {}).flatMap((a) => a.kids.map((k) => k.name)); } catch { return []; }
}

/** Read-only answers for Claude. Same rules as the brief: grades and behaviour only if switched on, and no retry after a rejected login. */
export async function lookup({ what, kid, days = 14, date = israelDate(), fetchFn = fetch }) {
  const env = readEnv();
  if (!env?.MASHOV_USERNAME) fail('config', 'Mashov is not set up');
  const version = fs.statSync(ENV_FILE).mtimeMs;
  if (readState().blocked === version) fail('login', 'Mashov rejected the login earlier. Not trying again until mashov.env is updated');
  const all = accounts(env);
  const names = all.flatMap((a) => a.kids.map((k) => k.name));
  if (kid && !names.includes(kid)) fail('config', `Unknown kid. Use one of: ${names.join(', ')}`);
  const from = recentFrom(date, days);
  const recent = (rows, f) => rows.filter((r) => !day(r[f]) || day(r[f]) >= from).sort((a, b) => day(b[f]).localeCompare(day(a[f])));
  const year = env.MASHOV_YEAR || schoolYear(date);
  const out = { today: `${date} (${DAYS[weekdayOf(date)]})`, schools: [] };

  for (const a of all) {
    const kids = a.kids.filter((k) => !kid || k.name === kid);
    if (!kids.length) continue;
    const id = hash(`${a.semel}|${a.username}|${version}`);
    const fresh = async () => {
      let s;
      try { s = await login(a, year, fetchFn); }
      catch (e) { if (e.kind === 'login') saveState({ ...readState(), blocked: version }); throw e; }
      saveSessions({ ...readSessions(), [id]: { csrf: s.csrf, cookie: s.cookie, at: Date.now() } });
      return s.get;
    };
    const old = readSessions()[id];
    let reused = !!old && Date.now() - old.at < 10 * 60 * 1000;
    let read = reused ? reader(old, fetchFn) : await fresh();
    const get = async (...args) => {
      try { return await read(...args); }
      catch (e) { // a reused login may have expired: log in once more
        if (!reused || e.kind === 'net') throw e;
        reused = false; read = await fresh();
        return read(...args);
      }
    };
    const school = { kids: [] };
    for (const { name, id: student } of kids) {
      const k = { name };
      if (what.includes('timetable')) {
        if (!DAYS.includes(env.MASHOV_DAY1_IS)) fail('config', 'MASHOV_DAY1_IS is missing in mashov.env');
        const rows = await get(`/api/students/${student}/timetable`, 'מערכת שעות');
        const sunday = Date.parse('2026-11-29T12:00:00Z'); // any Sunday: the timetable is weekly
        k.timetable = Object.fromEntries(DAYS.map((d, i) => [d, lessonsToday(rows, new Date(sunday + i * 86400e3).toISOString().slice(0, 10), env.MASHOV_DAY1_IS).map((l) => `${l.lesson}. ${l.subject}`)]));
      }
      if (what.includes('homework')) k.homework = recentHomework(await get(`/api/students/${student}/homework`, 'שיעורי בית'), date, student, days).map((h) => ({ subject: h.subject, text: h.text, given: day(h.given) }));
      if (what.includes('grades')) k.grades = !on(env.MASHOV_GRADES) ? 'switched off in mashov.env' : recent(mapGrades(await get(`/api/students/${student}/grades`, 'ציונים')), 'date').map((g) => ({ subject: g.subject, grade: g.score, title: g.title, date: day(g.date) }));
      if (what.includes('behavior')) k.behavior = !on(env.MASHOV_BEHAVIOR) ? 'switched off in mashov.env' : recent(mapBehavior(await get(`/api/students/${student}/behave`, 'התנהגות')), 'date').map((b) => ({ type: b.type, subject: b.subject, teacher: b.teacher, date: day(b.date) }));
      school.kids.push(k);
    }
    if (what.includes('messages')) school.messages = recent(mapMessages(await get('/api/mail/inbox/conversations?skip=0&take=25', 'הודעות')), 'sent').map((m) => ({ subject: m.subject, from: m.sender, date: day(m.sent), unread: m.unread, attachment: m.file, link: m.link }));
    out.schools.push(school);
  }
  return out;
}

// ---------- command line ----------
function demoFetch(url) {
  const body = url.includes('/login') ? {} : url.includes('/timetable') ? [1, 2, 3, 4, 5].flatMap((d) => ['מתמטיקה', 'אנגלית', 'ספורט'].map((s, i) => ({ timeTable: { day: d, lesson: i + 1 }, groupDetails: { subjectName: s } })))
    : url.includes('/homework') ? [{ lessonDate: '2026-12-01T00:00:00', homework: 'עמ׳ 42 תרגילים 1-5', remark: '', subjectName: 'מתמטיקה' }]
      : [{ conversationId: '1', subject: 'אישור לטיול', sendTime: '2026-12-02T18:04:00', isNew: true, hasAttachments: true, messages: [{ senderName: 'המורה שרה' }] }];
  return Promise.resolve(new Response(JSON.stringify(body), { headers: [['x-csrf-token', 'x'], ['set-cookie', 'a=b']] }));
}

async function cli([cmd, ...rest]) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (cmd === '--init') {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    if (fs.existsSync(ENV_FILE)) console.log(`Already there, left as it is: ${ENV_FILE}`);
    else { fs.writeFileSync(ENV_FILE, TEMPLATE, { mode: 0o600 }); console.log(`Created: ${ENV_FILE}`); }
  } else if (cmd === '--schools') {
    const q = rest.join(' ').trim();
    const list = await jsonOf(await call(fetch, '/api/schools', {}), 'schools');
    for (const s of list.filter((x) => q && x.name?.includes(q) && x.years?.includes(+schoolYear(date)))) console.log(`${s.semel}\t${s.name}`);
  } else if (cmd === '--demo') {
    const env = { MASHOV_USERNAME: 'x', MASHOV_PASSWORD: 'x', MASHOV_SEMEL: '1', MASHOV_KIDS: 'נועה=1,עמית=2', MASHOV_DAY1_IS: 'ראשון' };
    console.log((await build(env, '2026-12-03', undefined, demoFetch)).text);
  } else if (cmd === '--check') {
    const env = readEnv() || fail('config', 'mashov.env is missing; run --init first');
    for (const a of accounts(env, { needKids: false })) {
      const { info, get } = await login(a, env.MASHOV_YEAR || schoolYear(date), fetch);
      console.log(`\nSchool ${a.semel}: login OK`);
      const found = (info?.accessToken?.children || []).map((c) => ({ name: c.privateName, id: c.childGuid })).filter((c) => c.name && c.id);
      if (found.length) console.log(`Kids line for mashov.env (keep only this school's kids):\n${found.map((c) => `${c.name}=${c.id}`).join(',')}`);
      else console.log('Mashov did not list the kids. The student id is in the address bar on the Mashov site.');
      for (const k of a.kids.length ? a.kids : found) {
        const rows = (await get(`/api/students/${k.id}/timetable`, 'מערכת שעות')).map(lessonRow);
        console.log(`\n${k.name}: timetable by Mashov day number (compare with the site, then set MASHOV_DAY1_IS)`);
        for (let n = 1; n <= 7; n++) console.log(`  day ${n}: ${rows.filter((r) => r.day === n).sort((x, y) => x.lesson - y.lesson).map((r) => `${r.lesson}. ${r.subject}`).join(', ') || '-'}`);
      }
    }
    const state = readState();
    if (state.blocked) { delete state.blocked; saveState(state); }
  } else console.log('usage: node mashov.mjs --init | --schools <text> | --check | --demo');
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  cli(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}

/* License of the project this was ported from:

MIT License

Copyright (c) 2026 Ofer Shapira

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
