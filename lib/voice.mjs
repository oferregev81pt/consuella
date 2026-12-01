// Local voice-note transcription. No API, no cloud: a Whisper model runs on this computer
// via transformers.js (ONNX). The model downloads once (~250MB) on first use and is cached
// in state/models. Audio is decoded with the bundled ffmpeg. Handles most languages.
//
// Warm up / test from the command line:
//   node lib/voice.mjs              (downloads the model)
//   node lib/voice.mjs <audio-file> (prints the transcript)

import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import { pipeline, env } from '@xenova/transformers';
import { STATE_DIR } from './config.mjs';

// A real filesystem path (URL.pathname breaks on Windows drive letters).
env.cacheDir = path.join(STATE_DIR, 'models');
env.allowLocalModels = true;

const MODEL = 'Xenova/whisper-small'; // good multilingual accuracy, quantized, runs on CPU

let _transcriber = null;
async function getTranscriber() {
  if (!_transcriber) _transcriber = await pipeline('automatic-speech-recognition', MODEL);
  return _transcriber;
}

// Decode any audio (WhatsApp sends OGG/Opus) to 16 kHz mono float32 samples.
function decodePCM(file) {
  return new Promise((resolve, reject) => {
    const args = ['-i', file, '-ar', '16000', '-ac', '1', '-f', 'f32le', '-loglevel', 'error', 'pipe:1'];
    const ff = spawn(ffmpegPath, args, { windowsHide: true });
    const chunks = [];
    let err = '';
    ff.stdout.on('data', (d) => chunks.push(d));
    ff.stderr.on('data', (d) => (err += d));
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg failed (${code}): ${err.slice(-300)}`));
      const buf = Buffer.concat(chunks);
      const ab = new ArrayBuffer(buf.length - (buf.length % 4));
      new Uint8Array(ab).set(buf.subarray(0, ab.byteLength));
      resolve(new Float32Array(ab));
    });
  });
}

export async function transcribeAudio(file) {
  const audio = await decodePCM(file);
  if (!audio.length) return '';
  const transcriber = await getTranscriber();
  const out = await transcriber(audio, { chunk_length_s: 30, stride_length_s: 5 });
  return (out?.text || '').trim();
}

// Run directly (works on Windows too, unlike comparing against `file://${argv[1]}`).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const file = process.argv[2];
  if (!file) { await getTranscriber(); console.log('Model ready.'); process.exit(0); }
  try { console.log(await transcribeAudio(file)); }
  catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
