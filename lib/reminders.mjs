// Reminders (feature "reminders"): Claude ends a reply with a [[reminder: …]] line, the bridge
// stores it in state/reminders.json and sends "⏰ …" on WhatsApp when it's due. Times are
// local to cfg.timezone. A computer that slept through a reminder sends it when it wakes.
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './config.mjs';

const FILE = path.join(STATE_DIR, 'reminders.json');
export const REPEATS = ['daily', 'weekly', 'monthly'];

const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { next: 1, list: [] }; } };
const save = (db) => fs.writeFileSync(FILE, JSON.stringify(db, null, 2));

/** Milliseconds between UTC and the time zone's wall clock at instant `ms`. */
function offsetAt(ms, tz) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const g = (t) => +p.find((x) => x.type === t).value;
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second')) - Math.floor(ms / 1000) * 1000;
}

/** "2026-12-03" + "09:00" in `tz` → epoch ms. */
export function zonedToUtc(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let ms = wall;
  for (let i = 0; i < 3; i++) ms = wall - offsetAt(ms, tz);
  return ms;
}

/** Move a local date on by one repeat step. */
function step(date, repeat, dom) {
  const [y, m, d0] = date.split('-').map(Number);
  const d = repeat === 'monthly' && dom ? dom : d0; // keep the 31st after a short month
  let next;
  if (repeat === 'monthly') {
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // days in next month
    next = new Date(Date.UTC(y, m, Math.min(d, last)));
  } else next = new Date(Date.UTC(y, m - 1, d + (repeat === 'weekly' ? 7 : 1)));
  return next.toISOString().slice(0, 10);
}

/**
 * Add a reminder. `target` is { phone } (a private chat) or { jid } (a group).
 * Returns the reminder, or a string saying why it was refused.
 */
export function addReminder({ date, time, text, repeat, target, toName, by, tz }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}$/.test(time)) return 'bad date or time';
  if (!text) return 'no text';
  repeat = REPEATS.includes(repeat) ? repeat : null;
  const at = zonedToUtc(date, time, tz);
  if (Number.isNaN(at)) return 'bad date or time';
  if (at < Date.now() - 60 * 1000 && !repeat) return 'time has passed';
  const db = load();
  const r = { id: db.next++, at, date, time: time.padStart(5, '0'), text: String(text).slice(0, 1000), repeat, dom: +date.slice(8), ...target, toName, by, created: new Date().toISOString() };
  db.list.push(r);
  save(db);
  return r;
}

/** Cancel by id; `allowed(r)` decides whether this person may. Returns the reminder or null. */
export function cancelReminder(id, allowed = () => true) {
  const db = load();
  const r = db.list.find((x) => x.id === +id);
  if (!r || !allowed(r)) return null;
  db.list = db.list.filter((x) => x !== r);
  save(db);
  return r;
}

/** Pending reminders matching `filter`, soonest first. */
export const pending = (filter = () => true) => load().list.filter(filter).sort((a, b) => a.at - b.at);

/** One line per reminder, for Claude's context. */
export const describe = (list) => list.map((r) => `#${r.id}: ${r.date} ${r.time} → ${r.toName}: ${r.text}${r.repeat ? ` (${r.repeat})` : ''}${r.by && r.by !== r.toName ? ` [set by ${r.by}]` : ''}`).join('\n');

let running = false;
/** Send every reminder that is due. `send(r)` returns true once WhatsApp accepted it. */
export async function reminderTick({ send, log, tz }) {
  if (running) return;
  running = true;
  try {
    const due = load().list.filter((r) => r.at <= Date.now());
    for (const r of due) {
      let ok = false;
      try { ok = await send(r); } catch (e) { log.warn(e, 'reminder send failed'); }
      if (!ok) continue; // try again on the next tick
      log.info({ id: r.id, late: Math.round((Date.now() - r.at) / 60000) }, 'reminder sent');
      const db = load(); // re-read: a cancel may have happened while sending
      const cur = db.list.find((x) => x.id === r.id);
      if (!cur) continue;
      if (cur.repeat) {
        // Skip occurrences missed while the computer was off; never send a burst.
        do { cur.date = step(cur.date, cur.repeat, cur.dom); cur.at = zonedToUtc(cur.date, cur.time, tz); } while (cur.at <= Date.now());
      } else db.list = db.list.filter((x) => x !== cur);
      save(db);
    }
  } finally { running = false; }
}
