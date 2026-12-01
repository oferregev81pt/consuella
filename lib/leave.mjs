// Leave-now pings. jobs.mjs `todayEvents` saves today's events that have an address; every
// minute the bridge calls leaveTick(), which estimates the drive from home with the free
// OpenStreetMap services (Nominatim to find the address, OSRM for the route; no live
// traffic), pads it for rush hour and parking, and pings whoever's going 5 minutes before
// they should leave. Event addresses are sent to those two services.
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, zonedNow, findPhone } from './config.mjs';
import { EVENTS_FILE } from './jobs.mjs';
import { t } from './i18n.mjs';

const PARK_MIN = 10;
const UA = { 'user-agent': 'consuella-home-assistant/1.0 (personal, low volume)' };
const travel = {}; // event key → minutes, or null when the address couldn't be routed
let busy = false;
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const shortDay = (cfg, d) => new Intl.DateTimeFormat('en-US', { timeZone: cfg.timezone, weekday: 'short' }).format(d);

async function driveMinutes(home, address) {
  const q = new URLSearchParams({ q: address, format: 'json', limit: '1' });
  const g = await (await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: UA })).json();
  if (!g?.[0]) return null;
  const r = await (await fetch(`https://router.project-osrm.org/route/v1/driving/${home.lon},${home.lat};${g[0].lon},${g[0].lat}?overview=false`, { headers: UA })).json();
  const sec = r?.routes?.[0]?.duration;
  return sec ? Math.round(sec / 60) : null;
}

function rushFactor(cfg, when) {
  const { mins } = zonedNow(cfg.timezone, when);
  const workday = (cfg.workdays || []).includes(shortDay(cfg, when));
  const rush = (mins >= 7 * 60 && mins < 9 * 60 + 30) || (mins >= 15 * 60 + 30 && mins < 19 * 60);
  return workday && rush ? 1.4 : 1.15;
}

export async function leaveTick({ cfg, send, log }) {
  const home = cfg.home || cfg.weather;
  if (busy || !home?.lat) return;
  const { date } = zonedNow(cfg.timezone);
  const data = readJson(EVENTS_FILE, null);
  if (!data || data.date !== date) return;
  busy = true;
  const L = t(cfg.language);
  const pingedFile = path.join(STATE_DIR, `leave-pinged-${date}.json`);
  try {
    const pinged = readJson(pingedFile, {});
    const now = Date.now();
    for (const ev of data.events || []) {
      const key = `${ev.id}|${ev.start}`;
      const start = Date.parse(ev.start);
      if (pinged[key] || !(start > now) || start - now > 4 * 3600 * 1000) continue;
      if (!(key in travel)) {
        const mins = await driveMinutes(home, ev.location).catch((e) => { log.warn({ e: e.message }, 'leave-now: routing failed'); return undefined; });
        if (mins === undefined) continue; // network trouble: try again next minute
        travel[key] = mins;
        if (mins == null) log.info({ title: ev.title }, 'leave-now: address not found');
        await new Promise((r) => setTimeout(r, 1100)); // Nominatim allows 1 request a second
      }
      const drive = travel[key];
      if (drive == null || drive < 5) { pinged[key] = 'skip'; continue; }
      const total = Math.round(drive * rushFactor(cfg, new Date(start - drive * 60000))) + PARK_MIN;
      const leaveAt = start - total * 60000;
      if (now < leaveAt - 5 * 60000) continue;  // not yet
      pinged[key] = new Date().toISOString();
      if (now > leaveAt + 10 * 60000) continue;  // found too late to be useful
      const time = new Intl.DateTimeFormat('en-GB', { timeZone: cfg.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(start));
      const text = L.leaveNow({ inMin: Math.max(0, Math.round((leaveAt - now) / 60000)), title: ev.title, time, place: ev.location, drive, total });
      const who = ev.who === 'everyone' || !Array.isArray(ev.who) ? Object.keys(cfg.people) : ev.who.map((n) => findPhone(cfg, n)).filter(Boolean);
      for (const phone of who) await send(phone, text);
    }
    fs.writeFileSync(pingedFile, JSON.stringify(pinged, null, 2));
  } finally { busy = false; }
}
