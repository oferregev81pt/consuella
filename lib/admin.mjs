// Protection and the settings page for the bridge's local web endpoint (127.0.0.1 only).
//
// Listening on 127.0.0.1 keeps other computers out, but any web page open in a browser on
// THIS computer could still send requests to it. So:
//  - every request must have a Host of 127.0.0.1:<port> or localhost:<port> (blocks DNS
//    rebinding, where a website's own domain is pointed at 127.0.0.1);
//  - every change (/send, /api/...) must carry the secret token from state/admin-token in an
//    X-Consuella-Token header. Other sites can't read the token, and a browser won't let them
//    add that header to a cross-site request without our permission, which we never give.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STATE_DIR } from './config.mjs';

const TOKEN_FILE = path.join(STATE_DIR, 'admin-token');
export const TOKEN_HEADER = 'x-consuella-token';

export function adminToken() {
  try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (t.length >= 32) return t; } catch { /* make one */ }
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const t = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  return t;
}

export const hostAllowed = (req, port) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host || '').toLowerCase());

export function tokenOk(req) {
  const given = String(req.headers[TOKEN_HEADER] || '');
  const want = adminToken();
  return given.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The settings page: WhatsApp status, and a switch per feature. */
export function settingsPage({ cfg, features, whatsapp, groups }) {
  const rows = features.map((f) => `
    <li class="feat">
      <div class="txt">
        <div class="name">${esc(f.name)}</div>
        <div class="about">${esc(f.about)}</div>
        ${f.needs?.length ? `<div class="needs">Needs: ${esc(f.needs.join(', '))}</div>` : ''}
      </div>
      <label class="switch"><input type="checkbox" data-key="${esc(f.key)}" ${f.enabled ? 'checked' : ''} aria-label="${esc(f.name)}"><span></span></label>
    </li>`).join('');
  const status = { connected: ['ok', 'Connected'], disconnected: ['warn', 'Reconnecting'], logged_out: ['err', 'Not linked: run node install.mjs --relink'] }[whatsapp] || ['warn', whatsapp];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(cfg.assistantName)} Settings</title>
<style>
  :root { --bg:#0a0710; --surface:#14101e; --surface-2:#1a1526; --ink:#f5f1ff; --ink-2:#c3b9da; --mute:#8b7fa3; --line:rgba(255,255,255,.12);
    --accent:#9b6bff; --accent-ink:#b389ff; --accent-soft:rgba(155,107,255,.14); --ok:#4ade80; --warn:#fbbf24; --err:#fca5a5; color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink-2); font:400 15px/1.5 Inter, system-ui, sans-serif; }
  main { max-width: 680px; margin: 0 auto; padding: 40px 16px 64px; }
  .eyebrow { font:500 11px/1.2 ui-monospace, Menlo, monospace; letter-spacing:1.4px; text-transform:uppercase; color:var(--accent); margin:0 0 10px; }
  h1 { font:700 34px/1.05 system-ui, sans-serif; letter-spacing:-1px; color:var(--ink); margin:0 0 8px; }
  .status { display:inline-flex; gap:8px; align-items:center; font-size:13px; margin: 4px 0 24px; }
  .dot { width:8px; height:8px; border-radius:50%; background:var(--warn); } .dot.ok { background:var(--ok); } .dot.err { background:var(--err); }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding: 4px 20px; }
  ul { list-style:none; margin:0; padding:0; }
  .feat { display:flex; gap:16px; align-items:flex-start; padding:16px 0; border-bottom:1px solid var(--line); }
  .feat:last-child { border-bottom:0; }
  .txt { flex:1; min-width:0; }
  .name { color:var(--ink); font-weight:600; }
  .about { font-size:13.5px; margin-top:2px; }
  .needs { font:500 11px/1.4 ui-monospace, Menlo, monospace; color:var(--mute); margin-top:6px; text-transform:uppercase; letter-spacing:.5px; }
  .switch { position:relative; flex:none; width:44px; height:26px; margin-top:2px; }
  .switch input { position:absolute; inset:0; opacity:0; margin:0; cursor:pointer; z-index:1; }
  .switch span { position:absolute; inset:0; border-radius:999px; background:var(--line); transition:background .15s ease-out; }
  .switch span::after { content:''; position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%; background:var(--ink); transition:transform .15s ease-out; }
  .switch input:checked + span { background:var(--accent); }
  .switch input:checked + span::after { transform:translateX(18px); }
  .switch input:focus-visible + span { outline:2px solid var(--accent); outline-offset:2px; }
  .note { font-size:12.5px; color:var(--mute); margin-top:16px; }
  code { font:500 12px ui-monospace, Menlo, monospace; background:var(--accent-soft); color:var(--accent-ink); padding:1px 6px; border-radius:6px; }
  #toast { position:fixed; left:50%; bottom:24px; transform:translateX(-50%); background:var(--surface-2); border:1px solid var(--line); color:var(--ink); padding:8px 14px; border-radius:10px; font-size:13px; opacity:0; transition:opacity .15s; pointer-events:none; }
  #toast.show { opacity:1; }
</style></head>
<body><main>
  <p class="eyebrow">Settings · this computer only</p>
  <h1>${esc(cfg.assistantName)}</h1>
  <div class="status"><span class="dot ${status[0]}"></span>WhatsApp: ${esc(status[1])}${groups ? ` · listening in ${groups} group${groups > 1 ? 's' : ''}` : ''}</div>
  <div class="card"><ul>${rows}</ul></div>
  <p class="note">Changes apply within a minute; no restart needed. Owners can also ask on WhatsApp: "which features are on?" or "turn off the week ahead". Features that use email, calendars or Notion use the connectors on your Claude account, and only what <code>assistant/permissions.json</code> allows.</p>
  <div id="toast" role="status"></div>
</main>
<script>
  const TOKEN = ${JSON.stringify(adminToken())};
  const toast = (msg) => { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 1800); };
  document.querySelectorAll('input[data-key]').forEach((box) => box.addEventListener('change', async () => {
    try {
      const r = await fetch('/api/features', { method: 'POST', headers: { 'content-type': 'application/json', '${TOKEN_HEADER}': TOKEN },
        body: JSON.stringify({ key: box.dataset.key, on: box.checked }) });
      if (!r.ok) throw new Error(await r.text());
      const j = await r.json();
      document.querySelectorAll('input[data-key]').forEach((b) => { b.checked = !!j.state[b.dataset.key]; });
      toast(box.checked ? 'Turned on' : 'Turned off');
    } catch (e) { box.checked = !box.checked; toast('Could not save: ' + e.message); }
  }));
</script>
</body></html>`;
}
