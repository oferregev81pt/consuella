// Upload a photo (e.g. a voucher) from assistant/inbox into a Notion page, through the same
// claude.ai Notion connector the assistant uses (no separate Notion key):
//   1. Claude calls the Notion file-upload tool and returns the one-time upload URL + headers
//   2. this file POSTs the image bytes to that URL (Claude itself can't send files)
//   3. Claude appends the uploaded image to the page
import fs from 'node:fs';
import path from 'node:path';
import { askOnce } from './claude.mjs';

const jsonIn = (s) => JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));

async function uploadFile(cfg, file) {
  const name = path.basename(file);
  const answer = await askOnce(cfg,
    `Call the Notion create-file-upload tool with filename "${name}". Do nothing else. ` +
    'Reply with ONLY one JSON object, no prose and no code fence: {"upload_url": "<upload_url>", "upload_headers": {<every header it returned, exactly>}}',
    { timeoutSec: 180 });
  if (!answer) throw new Error('Claude did not return an upload ticket');
  const ticket = jsonIn(answer);
  if (!/^https:\/\/[^/]*notion\.(com|so)\//.test(ticket.upload_url || '')) throw new Error(`unexpected upload url: ${ticket.upload_url}`);
  const form = new FormData();
  const type = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
  form.append('file', new Blob([fs.readFileSync(file)], { type }), name);
  const headers = { ...(ticket.upload_headers || {}) };
  for (const h of Object.keys(headers)) if (h.toLowerCase() === 'content-type') delete headers[h]; // fetch sets the boundary
  const res = await fetch(ticket.upload_url, { method: 'POST', headers, body: form });
  const text = await res.text();
  if (!res.ok) throw new Error(`upload failed ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

/** Upload `file` and append it as an image at the end of the Notion page. */
export async function attachPhoto(cfg, page, file) {
  const up = await uploadFile(cfg, file);
  const md = up.suggested_markdown || (up.markdown_source && `![](${up.markdown_source})`) || (up.id && `![](file-upload://${up.id})`);
  if (!md) throw new Error(`no image link in the upload response: ${JSON.stringify(up).slice(0, 300)}`);
  const r = await askOnce(cfg,
    `Append this image to the end of the Notion page ${page} (keep everything already on the page; change no properties). ` +
    `Insert exactly this line as the image:\n${md}\nThen reply with only DONE, or FAILED: <reason>.`,
    { timeoutSec: 180 });
  if (!/DONE/.test(r || '')) throw new Error(`attach failed: ${(r || '').slice(0, 300)}`);
}
