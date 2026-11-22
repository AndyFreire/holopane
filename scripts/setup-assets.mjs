// Makes the site self-contained so it never needs a CDN at runtime:
//   1. copies MediaPipe's WebAssembly runtime out of node_modules into public/
//   2. downloads Google's Face Landmarker model into public/ (first run only)
//   3. copies Three.js's decoders for compressed 3D models (Draco, KTX2) into public/
//
// It runs automatically before `npm run dev`, `npm run dev:phone` and
// `npm run build`, so you normally never call it yourself.

import { copyFile, mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const WASM_SOURCE = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const WASM_TARGET = join(root, 'public/mediapipe/wasm');
const WASM_FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];

const DECODERS = [
  { from: 'node_modules/three/examples/jsm/libs/draco', to: 'public/decoders/draco', files: ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'] },
  { from: 'node_modules/three/examples/jsm/libs/basis', to: 'public/decoders/basis', files: ['basis_transcoder.js', 'basis_transcoder.wasm'] },
];

// Pinned to version 1 of the float16 model so every build uses the same file.
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const MODEL_TARGET = join(root, 'public/models/face_landmarker.task');

async function sizeOf(path) {
  return existsSync(path) ? (await stat(path)).size : -1;
}

// A .task file is a zip archive. Zip archives can have extra bytes at the
// start (Google's model begins with two zero bytes), so instead of checking
// the first bytes we look for the zip "end of central directory" marker
// (P K 0x05 0x06), which always sits within the last 64 KB of the file.
function looksLikeTaskFile(bytes) {
  if (bytes.length < 1_000_000) return false;
  const from = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= from; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      return true;
    }
  }
  return false;
}

async function copyWasm() {
  if (!existsSync(WASM_SOURCE)) {
    throw new Error('MediaPipe is not installed yet. Run `npm install` first.');
  }
  await mkdir(WASM_TARGET, { recursive: true });
  let copied = 0;
  for (const file of WASM_FILES) {
    const from = join(WASM_SOURCE, file);
    const to = join(WASM_TARGET, file);
    if ((await sizeOf(from)) !== (await sizeOf(to))) {
      await copyFile(from, to);
      copied++;
    }
  }
  return copied ? `copied ${copied} file(s)` : 'up to date';
}

async function copyDecoders() {
  let copied = 0;
  for (const set of DECODERS) {
    const fromDir = join(root, set.from);
    if (!existsSync(fromDir)) continue; // three isn't installed: the demo's model loading needs it
    await mkdir(join(root, set.to), { recursive: true });
    for (const file of set.files) {
      const from = join(fromDir, file);
      const to = join(root, set.to, file);
      if ((await sizeOf(from)) !== (await sizeOf(to))) {
        await copyFile(from, to);
        copied++;
      }
    }
  }
  return copied ? `copied ${copied} file(s)` : 'up to date';
}

async function downloadModel() {
  if ((await sizeOf(MODEL_TARGET)) > 1_000_000) return 'already downloaded';

  await mkdir(dirname(MODEL_TARGET), { recursive: true });
  const response = await fetch(MODEL_URL);
  if (!response.ok) {
    throw new Error(`Model download failed (HTTP ${response.status}) from ${MODEL_URL}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());

  if (!looksLikeTaskFile(bytes)) {
    const start = new TextDecoder().decode(bytes.slice(0, 120)).replace(/\s+/g, ' ');
    throw new Error(
      `The downloaded model does not look like a MediaPipe .task file ` +
        `(${bytes.length} bytes, starts with: "${start}"). Check your internet connection and try again.`,
    );
  }

  // Write to a temp file first so a failed download never leaves a broken model behind.
  const partial = `${MODEL_TARGET}.part`;
  await writeFile(partial, bytes);
  await rename(partial, MODEL_TARGET);
  return `downloaded ${(bytes.length / 1e6).toFixed(1)} MB`;
}

try {
  const wasm = await copyWasm();
  const decoders = await copyDecoders();
  const model = await downloadModel();
  console.log(`[setup] MediaPipe runtime: ${wasm} | 3D decoders: ${decoders} | face model: ${model}`);
} catch (error) {
  console.error(`\n[setup] ${error.message}\n`);
  process.exit(1);
}
