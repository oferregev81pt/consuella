// Morning brief: asks Claude to check the household's Notion and calendars for each person
// who has a "brief" in config.json, then sends each result on WhatsApp.
//
// The bridge runs this by itself every morning (see bridge.mjs). To run it by hand while
// the bridge is running:
//   node sweep.mjs             send today's brief now (skipped if it already went out)
//   node sweep.mjs --dry-run   print the briefs, send nothing
//   node sweep.mjs --force     send even if today's brief already went out

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, zonedNow, STATE_DIR } from './lib/config.mjs';
import { runClaude } from './lib/claude.mjs';
import { morningLine } from './lib/weather.mjs';
import { t } from './lib/i18n.mjs';
import { isOn } from './lib/features.mjs';
import { adminToken, TOKEN_HEADER } from './lib/admin.mjs';

const LOCK_DIR = path.join(STATE_DIR, 'sweep.lock');
const STALE_LOCK_MS = 30 * 60 * 1000;
export const sentMarker = (date) => path.join(STATE_DIR, `sent-${date}`);

export function buildPrompt(cfg, person, { date, weekday }, weather) {
  const L = t(cfg.language);
  const calendars = [...(cfg.sharedCalendars || []), ...(person.calendars || [])];
  const filter = person.brief === true ? `Include everything relevant to ${person.name}.` : String(person.brief);
  const steps = [
    'Tasks: open items (Not started / In progress) that are overdue, due today or due in the next 2 days.',
    'Routines: Active rows with a Last done date. Next due = Last done + Every × Unit. Flag overdue ones and those where days left ≤ "Remind days before" (default 7).',
    'Assets & Warranties: "Warranty until" within the next 30 days, or passed in the last 7 days. Include the service phone.',
    'Renewals: days until Expires ≤ "Remind days before" (default 30), or already expired. If Auto-renews is checked, it\'s only a heads-up.',
  ];
  if (isOn('school')) steps.push('School (the "School" database, if it exists): the kids\' To do items due today or in the next 3 days, by kid.');
  if (isOn('vouchers')) steps.push('Vouchers (the "Vouchers" database, if it exists): Available vouchers that expire within 14 days.');
  if (isOn('deliveries')) steps.push('Deliveries (the "Deliveries" database, if it exists): packages Ready for pickup (place, code, last day) or Out for delivery.');
  if (calendars.length) steps.push(`Google Calendar: read these calendars: ${calendars.join(', ')}. Personal and family events today (skip work meetings).`);

  const weatherRule = weather
    ? `Start with this weather line exactly as given: ${weather} . The weather line does NOT count as content.`
    : '';
  return `Today is ${weekday} ${date} (${cfg.timezone}). Run the morning ${cfg.assistantName} sweep for ${person.name}, using the Notion databases listed in your instructions. Do not change anything in Notion or the calendar.

${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}
Anti-nag rule: mention overdue, expired and due-within-3-days items every day. Mention other items in their window only on the first day, or when the days left is divisible by 7.

Who this message is for: ${filter}

Write ONE short WhatsApp message in ${L.languageName} (plain text, *bold* allowed, no markdown headers). ${weatherRule} Then these sections, leaving out any that are empty: ${L.briefSections.join(', ')}. School, vouchers and deliveries, if any, go in one short extra section each (📚, 🎟️, 📦). End with one line: "${L.briefClosing}". If there is nothing in any section, reply with exactly NOTHING (do not send a weather-only message).`;
}

function takeLock() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  try {
    if (Date.now() - fs.statSync(LOCK_DIR).mtimeMs > STALE_LOCK_MS) fs.rmSync(LOCK_DIR, { recursive: true, force: true });
  } catch { /* no lock yet */ }
  try { fs.mkdirSync(LOCK_DIR); return true; } catch { return false; } // mkdir is atomic on every OS
}
const releaseLock = () => fs.rmSync(LOCK_DIR, { recursive: true, force: true });

/**
 * Runs today's brief once. Marks the day done only after at least one brief was accepted by
 * WhatsApp (or there was genuinely nothing to send), so a failure is retried later.
 * @param {object} o { cfg, send(name, text) → Promise<boolean>, dryRun, force, log }
 * @returns {Promise<'already-sent'|'locked'|'done'|'failed'|'dry-run'>}
 */
export async function runSweep({ cfg = loadConfig(), send, dryRun = false, force = false, log = console } = {}) {
  const now = zonedNow(cfg.timezone);
  const marker = sentMarker(now.date);
  if (!dryRun && !force && fs.existsSync(marker)) return 'already-sent';
  if (!takeLock()) return 'locked';
  try {
    if (!dryRun && !force && fs.existsSync(marker)) return 'already-sent'; // re-check under the lock
    const weather = await morningLine(cfg);
    const recipients = Object.entries(cfg.people).filter(([, p]) => p.brief);
    let ok = false;
    for (const [phone, person] of recipients) {
      const { code, out, err } = await runClaude(cfg, buildPrompt(cfg, person, now, weather), { json: false, timeoutSec: 600 });
      const text = out.trim();
      if (code !== 0 || !text) {
        log.error?.({ who: person.name, code, err: err.slice(-1000) }, 'brief: claude failed');
        continue;
      }
      if (text.replace(/\s/g, '') === 'NOTHING') { log.info?.({ who: person.name }, 'brief: nothing to send'); ok = true; continue; }
      if (dryRun) { console.log(`--- ${person.name} ---\n${text}\n`); ok = true; continue; }
      if (await send(phone, text)) { log.info?.({ who: person.name }, 'brief sent'); ok = true; }
      else log.error?.({ who: person.name }, 'brief: WhatsApp did not accept the message');
    }
    if (dryRun) return 'dry-run';
    if (ok) { fs.writeFileSync(marker, new Date().toISOString()); return 'done'; }
    return 'failed';
  } finally {
    releaseLock();
  }
}

// ---------- CLI: send through the running bridge ----------
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const cfg = loadConfig();
  const send = async (to, text) => {
    try {
      const r = await fetch(`http://127.0.0.1:${cfg.httpPort}/send`, { method: 'POST', headers: { [TOKEN_HEADER]: adminToken() }, body: JSON.stringify({ to, text }) });
      const body = await r.text();
      if (!r.ok) console.error(`send to ${cfg.people[to]?.name}: ${body}`);
      return r.ok;
    } catch (e) {
      console.error(`Is the bridge running? ${e.message}`);
      return false;
    }
  };
  const log = { info: (o, m) => console.log(m, o), error: (o, m) => console.error(m, o) };
  const result = await runSweep({ cfg, send, log, dryRun: process.argv.includes('--dry-run'), force: process.argv.includes('--force') });
  console.log(result);
  process.exit(result === 'failed' ? 1 : 0);
}
