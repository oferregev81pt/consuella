// The assistant's optional features: what each one does, whether it's on, and switching it.
// Switches live in config.json under "features". They're read fresh (cheaply, by file time),
// so the settings page, a WhatsApp request or a hand edit takes effect within a minute,
// without a restart. Each feature's rules for Claude are in assistant/features/<key>.md and
// are only given to Claude while the feature is on.
import fs from 'node:fs';
import path from 'node:path';
import { ASSISTANT_DIR, CONFIG_FILE } from './config.mjs';

export const FEATURES_DIR = path.join(ASSISTANT_DIR, 'features');

/** needs: what must be connected or set for it to work (shown on the settings page). */
export const FEATURES = [
  { key: 'morningBrief', name: 'Morning brief', on: true,
    about: 'A short message each morning with what is due, for everyone who has a brief in config.json.' },
  { key: 'voiceNotes', name: 'Voice notes', on: true,
    about: 'Voice notes are turned into text on this computer (Whisper). The first one downloads a ~150 MB model.' },
  { key: 'weekAhead', name: 'Week ahead', on: false, needs: ['Google Calendar'],
    about: 'Once a week (weekAheadDay, weekAheadTime): next week\'s events, clashes, unassigned tasks and routines due, per person.' },
  { key: 'emailScan', name: 'Email scan', on: false, needs: ['Gmail'],
    about: 'Three times a day, checks new email for bills, renewals, deliveries and events. Adds bills and renewals; only suggests calendar events (👍 to add).' },
  { key: 'leaveNow', name: 'Leave-now pings', on: false, needs: ['Google Calendar', 'home or weather location'],
    about: 'Pings whoever is going 5 minutes before they should leave for an event with an address. Routing uses the free OpenStreetMap services, so event addresses are sent to them.' },
  { key: 'groupChat', name: 'Family group chat', on: false,
    about: 'An owner sends /group in a WhatsApp group to let the assistant listen there. It only reads messages that call it by name, reply to it, or 👍 its messages.' },
  { key: 'groupMembers', name: 'Group members can use it', on: false, needs: ['Family group chat'],
    about: 'In a registered group, people not in config.json can call it too. They can never use email: that is blocked in the permissions, not just asked.' },
  { key: 'vouchers', name: 'Vouchers', on: false,
    about: 'Store vouchers and gift cards from photos: logged in Notion with their photo, and sent back when you ask at the checkout.' },
  { key: 'school', name: 'School', on: false, needs: ['Kids listed in instructions.md'],
    about: 'Kids\' exams, homework and projects: logged in Notion and added to the shared calendar. In the group, it suggests them from forwarded class messages.' },
  { key: 'deliveries', name: 'Deliveries', on: false,
    about: 'Packages: tracking, pickup points and codes, from forwarded courier messages (and from email, if Email scan is on).' },
  { key: 'schoolBrief', name: 'School brief (Mashov)', on: false, needs: ['Mashov parent login in mashov.env (see README)'],
    about: 'For schools in Israel that use Mashov: each school morning (schoolBriefTime), the kids\' timetable, recent homework and new teacher messages, to the people in schoolBriefTo.' },
  { key: 'reminders', name: 'Reminders', on: true,
    about: 'Ask for a reminder ("remind me tomorrow at 9 to call the dentist") and it sends you a WhatsApp message at that time. Can repeat daily, weekly or monthly, go to another listed person, or to the group.' },
];
const BY_KEY = Object.fromEntries(FEATURES.map((f) => [f.key, f]));
export const isFeature = (key) => !!BY_KEY[key];

let cache = { mtime: 0, switches: {} };
function switches() {
  try {
    const mtime = fs.statSync(CONFIG_FILE).mtimeMs;
    if (mtime !== cache.mtime) cache = { mtime, switches: JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')).features || {} };
  } catch { /* keep the last good copy */ }
  return cache.switches;
}

/** Is this feature on right now? */
export function isOn(key) {
  const s = switches();
  if (key === 'groupMembers' && !isOn('groupChat')) return false;
  return typeof s[key] === 'boolean' ? s[key] : !!BY_KEY[key]?.on;
}

/** Every feature with its current state, in display order. */
export const featureList = () => FEATURES.map((f) => ({ ...f, enabled: isOn(f.key) }));

/** Switch a feature on or off (writes config.json). Returns the feature, or null if unknown. */
export function setFeature(key, on) {
  if (!BY_KEY[key]) return null;
  const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  raw.features = { ...(raw.features || {}), [key]: !!on };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(raw, null, 2) + '\n');
  return BY_KEY[key];
}

/** Find a feature from loose words ("week ahead", "weekAhead", "vouchers"). */
export function findFeature(words) {
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const w = norm(words);
  return FEATURES.find((f) => norm(f.key) === w || norm(f.name) === w) || null;
}

/** The text Claude gets about features: what's on, plus the rules of every feature that is on. */
export function featurePrompt() {
  const list = featureList();
  const lines = [
    '\n\n## Features (set by the household; the bridge adds this section)',
    ...list.map((f) => `- ${f.enabled ? 'ON ' : 'OFF'} ${f.key}: ${f.name}. ${f.about}`),
    '',
    'If someone asks for something that belongs to a feature that is OFF, say it is switched off and that an owner can turn it on (on WhatsApp, or on the settings page).',
    'Only a person with role "owner" may switch features. When an owner clearly asks to turn one on or off, add this line at the end of your reply, exactly, once per feature: [[feature: <key> on]] or [[feature: <key> off]]. The bridge removes the line, makes the change and sends the confirmation itself, so do not confirm it in your own words; write only the line (plus anything else they asked). For anyone else, never write that line; say only an owner can change features.',
    'When someone asks which features are on, list them in plain words (names, not keys).',
  ];
  for (const f of list) {
    if (!f.enabled) continue;
    const file = path.join(FEATURES_DIR, `${f.key}.md`);
    if (fs.existsSync(file)) lines.push('', fs.readFileSync(file, 'utf8').trim());
  }
  return lines.join('\n');
}
