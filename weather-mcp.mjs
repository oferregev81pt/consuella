// Weather as an MCP tool for the assistant: get_weather(days).
// Registered in assistant/.mcp.json. Location comes from config.json → "weather".
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig } from './lib/config.mjs';
import { forecast } from './lib/weather.mjs';
import { weatherWords } from './lib/i18n.mjs';

const cfg = loadConfig();
const place = cfg.weather?.place || 'home';

const server = new McpServer({ name: 'weather', version: '1.0.0' });
server.registerTool('get_weather', {
  description: `Current weather and daily forecast for ${place} (the household's town). Use for any weather question. Temperatures in °C, rain probability in %.`,
  inputSchema: { days: z.number().int().min(1).max(7).default(2).describe('How many days of forecast, including today.') },
}, async ({ days }) => {
  try {
    const w = await forecast(cfg, days);
    const describe = (code) => { const [condition, emoji] = weatherWords(cfg.language, code); return { condition, emoji }; };
    const out = {
      place,
      now: { temp: w.current.temperature_2m, feelsLike: w.current.apparent_temperature, ...describe(w.current.weather_code) },
      daily: w.daily.time.map((date, i) => ({
        date,
        ...describe(w.daily.weather_code[i]),
        max: w.daily.temperature_2m_max[i],
        min: w.daily.temperature_2m_min[i],
        rainChance: w.daily.precipitation_probability_max[i],
      })),
    };
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: String(e.message || e) }] };
  }
});

await server.connect(new StdioServerTransport());
