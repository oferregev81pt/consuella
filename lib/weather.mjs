// Weather from Open-Meteo (free, no API key). The location comes from config.weather.
import { weatherWords, t } from './i18n.mjs';

export async function forecast(cfg, days = 1) {
  const w = cfg.weather;
  if (!w || typeof w.lat !== 'number' || typeof w.lon !== 'number') {
    throw new Error('Weather is not configured. Set "weather": { "lat", "lon", "place" } in config.json.');
  }
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}` +
    '&current=temperature_2m,apparent_temperature,weather_code' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code' +
    `&timezone=${encodeURIComponent(cfg.timezone)}&forecast_days=${Math.min(Math.max(days, 1), 7)}`;
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  return r.json();
}

/** One line for the morning brief, or '' when weather isn't configured or the fetch fails. */
export async function morningLine(cfg) {
  if (!cfg.weather) return '';
  try {
    const w = await forecast(cfg, 1);
    const [words, emoji] = weatherWords(cfg.language, w.daily.weather_code[0]);
    const max = Math.round(w.daily.temperature_2m_max[0]);
    const min = Math.round(w.daily.temperature_2m_min[0]);
    const rain = w.daily.precipitation_probability_max[0] ?? 0;
    let line = `${emoji} ${cfg.weather.place || ''}: ${words}, ${min}-${max}°`;
    if (rain >= 30) line += `, ${t(cfg.language).rainChance(rain)}`;
    return line;
  } catch {
    return ''; // weather is optional in the brief
  }
}
