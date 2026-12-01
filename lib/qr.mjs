// Shows the WhatsApp link QR code as a page in the browser, so pairing works even when
// setup runs somewhere without a visible terminal (such as the Claude desktop app).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { STATE_DIR } from './config.mjs';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

export const QR_PAGE = path.join(STATE_DIR, 'link-whatsapp.html');

function qrSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let rects = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.isDark(r, c)) rects += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  }
  const size = n + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${rects}" fill="#000"/></svg>`;
}

function page(body, refresh) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${refresh ? '<meta http-equiv="refresh" content="5">' : ''}<title>Link WhatsApp</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0710;color:#c3b9da;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:16px;box-sizing:border-box}
h1{color:#f5f1ff;font-size:26px;margin:0 0 8px}.qr{width:min(320px,80vw);margin:24px auto;border-radius:14px;overflow:hidden}p{margin:4px 0}b{color:#f5f1ff}</style></head>
<body><main>${body}</main></body></html>`;
}

/** Writes the QR page. Pass the QR string from Baileys, or null once the phone is linked. */
export function writeQrPage(qr) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const html = qr
    ? page(`<h1>Link the spare phone</h1>
<p>On the <b>spare</b> phone: WhatsApp → Settings → Linked devices → Link a device.</p>
<div class="qr">${qrSvg(qr)}</div><p>The code renews itself every few seconds. Keep this page open.</p>`, true)
    : page('<h1>Linked.</h1><p>You can close this page.</p>', false);
  fs.writeFileSync(QR_PAGE, html);
}

/** Opens the QR page in the default browser. */
export function openQrPage() {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', `"${QR_PAGE}"`]] : ['open', [QR_PAGE]];
  try {
    spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' }).unref();
  } catch { /* the path is printed too */ }
}
