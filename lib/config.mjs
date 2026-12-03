// Loads config.json and fills in defaults. Shared by every script.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Claude runs inside assistant/: that folder holds the instructions, the locked-down
// permissions, the weather tool config and the inbox (see lib/claude.mjs).
export const ASSISTANT_DIR = path.join(ROOT, 'assistant');
export const INBOX_DIR = path.join(ASSISTANT_DIR, 'inbox');
export const STATE_DIR = path.join(ROOT, 'state');
export const CONFIG_FILE = path.join(ROOT, 'config.json');

const DEFAULTS = {
  assistantName: 'Consuella',
  language: 'en',              // 'en' or 'he': brief layout, built-in replies, weather words
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  briefTime: '07:40',          // when the morning brief goes out, in `timezone`
  briefUntil: '20:00',         // stop retrying a missed brief after this time
  sharedCalendars: [],         // calendar IDs every brief reads (e.g. a family calendar)
  weather: null,               // { "lat": 51.5, "lon": -0.12, "place": "London" }
  claudeBin: 'claude',
  model: '',
  httpPort: 8787,
  replyTimeoutSec: 300,
  keepAwake: true,             // stop the computer sleeping while plugged in
  people: {},
  features: {},                // on/off switches, see lib/features.mjs (missing = that feature's default)
  aliases: [],                 // other names people call the assistant in group chats
  home: null,                  // { "lat": .., "lon": .. } for leave-now pings (defaults to `weather`)
  workdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], // for rush-hour padding in leave-now pings
  weekAheadDay: 'Sun',         // when the week-ahead message goes out
  weekAheadTime: '18:00',
  schoolBriefTime: '07:00',    // Mashov school brief, Sunday to Friday
  schoolBriefTo: [],           // who gets it (names or numbers); default: the owners
  emailScanTimes: ['09:00', '14:00', '19:00'],
  emailScanTo: '',             // who gets email-scan results (name or number); default: the first owner
};

export function loadConfig({ required = true } = {}) {
  if (!fs.existsSync(CONFIG_FILE)) {
    if (!required) return { ...DEFAULTS };
    throw new Error(`config.json not found in ${ROOT}. Run: node install.mjs`);
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  const cfg = { ...DEFAULTS, ...raw };
  // Phone keys are digits only (country code, no +). Keys starting with _ are comments.
  cfg.people = Object.fromEntries(
    Object.entries(cfg.people || {})
      .filter(([k]) => !k.startsWith('_'))
      .map(([k, v]) => [k.replace(/\D/g, ''), v]),
  );
  return cfg;
}

export function saveConfigField(key, value) {
  const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  raw[key] = value;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(raw, null, 2) + '\n');
}

/** Phones of people whose role is "owner" (they get system alerts). */
export const owners = (cfg) => Object.keys(cfg.people).filter((p) => cfg.people[p].role === 'owner');

/** Find a person's phone by phone number or by name (case-insensitive). */
export const findPhone = (cfg, to) => {
  const s = String(to ?? '');
  const d = s.replace(/\D/g, '');
  return Object.keys(cfg.people).find((p) => (d && p === d) || cfg.people[p].name?.toLowerCase() === s.toLowerCase());
};

/** Date, weekday and minutes since midnight in the given time zone. */
export function zonedNow(tz, d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour12: false, weekday: 'long',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d);
  const g = (t) => parts.find((x) => x.type === t).value;
  const hour = +g('hour') % 24; // some engines print midnight as 24
  return { date: `${g('year')}-${g('month')}-${g('day')}`, weekday: g('weekday'), mins: hour * 60 + +g('minute') };
}

export const hhmmToMins = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
