// Tracking diagnostics page.
// Shows the camera with MediaPipe's face and eye landmarks, and measures how
// fast tracking runs on this device (frame rate, inference time, latency).
//
// URL options (for testing):
//   ?delegate=CPU   force the CPU backend (default tries GPU first)
//   ?fov=70         assumed camera field of view in degrees (default 65)

import './style.css';
import { DrawingUtils, FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  describeCameraError,
  isInAppBrowser,
  loadFaceLandmarker,
  onEachVideoFrame,
  startCamera,
  stopCamera,
} from '../lib/tracking/faceTracker.js';
import { estimateEyePosition, measureEyes } from '../lib/tracking/eyeGeometry.js';

// ---------------------------------------------------------------- settings
const params = new URLSearchParams(location.search);
const PREFERRED_DELEGATE = params.get('delegate')?.toUpperCase() === 'CPU' ? 'CPU' : 'GPU';
const FOV_DEGREES = Number(params.get('fov')) || 65;

// Files served by this site itself (see scripts/setup-assets.mjs).
const BASE = import.meta.env.BASE_URL;
const WASM_PATH = new URL(`${BASE}mediapipe/wasm`, location.href).href;
const MODEL_PATH = new URL(`${BASE}models/face_landmarker.task`, location.href).href;

const SAMPLE_WINDOW = 90; // ~3 seconds of frames for averages

// ---------------------------------------------------------------- elements
const $ = (id) => document.getElementById(id);
const ui = {
  intro: $('intro'),
  start: $('start'),
  stage: $('stage'),
  video: $('video'),
  overlay: $('overlay'),
  stageStatus: $('stage-status'),
  stats: $('stats'),
  error: $('error'),
  inApp: $('in-app-warning'),
  copy: $('copy'),
  stop: $('stop'),
  switchDelegate: $('switch-delegate'),
  note: $('s-note'),
};
const ctx = ui.overlay.getContext('2d');
const drawing = new DrawingUtils(ctx);

// ---------------------------------------------------------------- state
const state = {
  landmarker: null,
  delegate: null,
  modelPromise: null,
  modelLoadMs: 0,
  stream: null,
  settings: null,
  stopLoop: null,
  lastTimestamp: 0,
  recovering: false,
  inferenceMs: [],
  latencyMs: [],
  frameTimes: [],
  framesProcessed: 0,
  framesWithFace: 0,
  eyes: null,
  position: null,
  positionFlat: null,
  wakeLock: null,
  status: 'Idle',
};

// ---------------------------------------------------------------- helpers
const show = (el) => (el.hidden = false);
const hide = (el) => (el.hidden = true);

function showError(message) {
  ui.error.textContent = message;
  show(ui.error);
}

function setStageStatus(message) {
  ui.stageStatus.textContent = message;
  ui.stageStatus.hidden = !message;
}

function pushSample(list, value) {
  list.push(value);
  if (list.length > SAMPLE_WINDOW) list.shift();
}

function average(list) {
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : NaN;
}

function percentile(list, p) {
  if (!list.length) return NaN;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

const fmt = (n, digits = 0) => (Number.isFinite(n) ? n.toFixed(digits) : '–');

function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/CrOS/i.test(ua)) return 'Chromebook';
  if (/Linux/i.test(ua)) return 'Linux PC';
  return 'Unknown device';
}

function modelErrorMessage(error) {
  return `Couldn't load the face model (${error?.message || error}). If you're running locally, make sure "npm run setup" finished without errors.`;
}

// ---------------------------------------------------------------- model
function loadModel(delegate) {
  const started = performance.now();
  return loadFaceLandmarker({ wasmPath: WASM_PATH, modelPath: MODEL_PATH, delegate }).then((loaded) => {
    state.landmarker = loaded.landmarker;
    state.delegate = loaded.delegate;
    state.modelLoadMs = performance.now() - started;
    return loaded;
  });
}

// Start downloading the model right away, while the visitor reads the privacy note.
state.modelPromise = loadModel(PREFERRED_DELEGATE);
state.modelPromise.catch(() => {}); // handled when the visitor taps Start

// ---------------------------------------------------------------- camera + loop
async function start() {
  ui.start.disabled = true;
  ui.start.textContent = 'Starting camera…';
  hide(ui.error);
  show(ui.stage); // the video must be visible for iOS to deliver frames

  try {
    const { stream, settings } = await startCamera(ui.video);
    state.stream = stream;
    state.settings = settings;
  } catch (error) {
    hide(ui.stage);
    ui.start.disabled = false;
    ui.start.textContent = 'Try again';
    showError(describeCameraError(error));
    return;
  }

  hide(ui.intro);
  show(ui.stats);
  fitStageToVideo();

  state.status = 'Loading face model…';
  setStageStatus('Loading face model…');
  try {
    await state.modelPromise;
  } catch (error) {
    setStageStatus('');
    state.status = 'Model failed to load';
    showError(modelErrorMessage(error));
    return;
  }
  setStageStatus('');

  state.status = 'Tracking';
  state.stopLoop = onEachVideoFrame(ui.video, processFrame);
  requestWakeLock();
}

function stop() {
  state.stopLoop?.();
  state.stopLoop = null;
  stopCamera(state.stream);
  state.stream = null;
  state.status = 'Stopped';
  ctx.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
  state.wakeLock?.release().catch(() => {});
  state.wakeLock = null;
  ui.stop.textContent = 'Restart';
}

function processFrame(_now, metadata) {
  const video = ui.video;
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height || !state.landmarker || document.hidden) return;

  // MediaPipe requires strictly increasing timestamps.
  const timestamp = Math.max(performance.now(), state.lastTimestamp + 1);
  state.lastTimestamp = timestamp;

  let result;
  const t0 = performance.now();
  try {
    result = state.landmarker.detectForVideo(video, timestamp);
  } catch (error) {
    recoverFromDetectError(error);
    return;
  }
  const t1 = performance.now();

  pushSample(state.inferenceMs, t1 - t0);

  // Capture time is only reported by some browsers. Ignore implausible values.
  const captureTime = metadata?.captureTime;
  if (captureTime && t1 - captureTime > 0 && t1 - captureTime < 1000) {
    pushSample(state.latencyMs, t1 - captureTime);
  }

  state.frameTimes.push(t1);
  while (state.frameTimes.length && t1 - state.frameTimes[0] > 1000) state.frameTimes.shift();

  state.framesProcessed++;
  const face = result.faceLandmarks?.[0];
  if (face) {
    state.framesWithFace++;
    state.eyes = measureEyes(face, width, height);
    state.position = estimateEyePosition(state.eyes, width, height, { fovDegrees: FOV_DEGREES });
    state.positionFlat = estimateEyePosition(state.eyes, width, height, {
      fovDegrees: FOV_DEGREES,
      correctForYaw: false,
    });
  } else {
    state.eyes = null;
  }
  drawOverlay(face, state.eyes);
}

// Some GPUs (notably on some iPhones) fail mid-stream. Switch to CPU once.
async function recoverFromDetectError(error) {
  console.error('[holopane] detectForVideo failed', error);
  if (state.recovering) return;

  if (state.delegate !== 'GPU') {
    showError(`Face tracking stopped working: ${error?.message || error}`);
    stop();
    return;
  }

  state.recovering = true;
  setStageStatus('GPU tracking failed, switching to CPU…');
  const broken = state.landmarker;
  state.landmarker = null;
  try {
    broken.close();
  } catch {
    /* already broken */
  }
  try {
    await loadModel('CPU');
    setStageStatus('');
  } catch (loadError) {
    showError(modelErrorMessage(loadError));
  }
  state.recovering = false;
}

// ---------------------------------------------------------------- drawing
function fitStageToVideo() {
  const { videoWidth: w, videoHeight: h } = ui.video;
  if (!w || !h) return;
  ui.overlay.width = w;
  ui.overlay.height = h;
  ui.stage.style.setProperty('--aspect', String(w / h));
}

function drawOverlay(face, eyes) {
  const { width, height } = ui.overlay;
  ctx.clearRect(0, 0, width, height);
  if (!face || !eyes) return;

  const line = Math.max(1, width / 320);

  drawing.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, { color: 'rgba(255,255,255,0.45)', lineWidth: line });
  drawing.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, { color: '#5eead4', lineWidth: line });
  drawing.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, { color: '#5eead4', lineWidth: line });
  drawing.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, { color: 'rgba(250,204,21,0.85)', lineWidth: line });
  drawing.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, { color: 'rgba(250,204,21,0.85)', lineWidth: line });

  // The two eye centers (from the corners) and the line between them.
  ctx.strokeStyle = 'rgba(94,234,212,0.7)';
  ctx.lineWidth = line;
  ctx.beginPath();
  ctx.moveTo(eyes.rightEye.x, eyes.rightEye.y);
  ctx.lineTo(eyes.leftEye.x, eyes.leftEye.y);
  ctx.stroke();

  ctx.fillStyle = '#5eead4';
  for (const p of [eyes.rightEye, eyes.leftEye]) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, line * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // The point Holopane will track: midway between the eyes.
  const c = eyes.center;
  const r = line * 9;
  ctx.strokeStyle = '#f472b6';
  ctx.lineWidth = line * 1.5;
  ctx.beginPath();
  ctx.moveTo(c.x - r, c.y);
  ctx.lineTo(c.x + r, c.y);
  ctx.moveTo(c.x, c.y - r);
  ctx.lineTo(c.x, c.y + r);
  ctx.stroke();
}

// ---------------------------------------------------------------- readout
const out = {
  status: $('s-status'),
  delegate: $('s-delegate'),
  camera: $('s-camera'),
  fps: $('s-fps'),
  inference: $('s-inference'),
  latency: $('s-latency'),
  found: $('s-found'),
  spacing: $('s-spacing'),
  yaw: $('s-yaw'),
  position: $('s-position'),
  distanceFlat: $('s-distance-flat'),
  screen: $('s-screen'),
};

function readout() {
  const s = state.settings;
  const video = ui.video;
  const foundPct = state.framesProcessed ? (100 * state.framesWithFace) / state.framesProcessed : NaN;
  const latencyAvailable = state.latencyMs.length > 0;

  const values = {
    status: state.status === 'Tracking' && !state.eyes ? 'Tracking · no face in view' : state.status,
    delegate: state.delegate ? `${state.delegate} · model ready in ${fmt(state.modelLoadMs / 1000, 1)} s` : 'loading…',
    camera: s ? `${video.videoWidth}×${video.videoHeight} @ ${fmt(s.frameRate)} fps` : '–',
    fps: `${state.frameTimes.length} fps`,
    inference: `${fmt(average(state.inferenceMs), 1)} / ${fmt(percentile(state.inferenceMs, 95), 1)} ms`,
    latency: latencyAvailable
      ? `${fmt(average(state.latencyMs))} ms avg (before drawing)`
      : 'not reported by this browser',
    found: `${fmt(foundPct)}% of ${state.framesProcessed} frames`,
    spacing: state.eyes ? `${fmt(state.eyes.spacing2d)} / ${fmt(state.eyes.spacing3d)} px` : '–',
    yaw: state.eyes ? `${fmt(state.eyes.yawDegrees)}°` : '–',
    position: state.eyes && state.position
      ? `${fmt(state.position.x / 10)}, ${fmt(state.position.y / 10)}, ${fmt(state.position.z / 10)} cm`
      : '–',
    distanceFlat: state.eyes && state.positionFlat ? `${fmt(state.positionFlat.z / 10)} cm` : '–',
    screen: `${screen.width}×${screen.height} CSS px @ ${fmt(devicePixelRatio, 2)}x · ${deviceLabel()}`,
  };

  for (const [key, value] of Object.entries(values)) {
    if (out[key].textContent !== value) out[key].textContent = value;
  }
}

function resultsText() {
  readout();
  const lines = [
    `Holopane tracking diagnostics · ${new Date().toISOString()}`,
    ...Object.entries(out).map(([key, el]) => `${el.closest('div').querySelector('dt').textContent}: ${el.textContent}`),
    `Assumed camera FOV: ${FOV_DEGREES}°`,
    `User agent: ${navigator.userAgent}`,
  ];
  return lines.join('\n');
}

async function copyResults() {
  try {
    await navigator.clipboard.writeText(resultsText());
    ui.copy.textContent = 'Copied ✓';
  } catch {
    ui.copy.textContent = 'Copy failed';
  }
  setTimeout(() => (ui.copy.textContent = 'Copy results'), 1500);
}

// ---------------------------------------------------------------- screen wake lock
async function requestWakeLock() {
  try {
    state.wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    /* optional: not supported or not allowed */
  }
}

// ---------------------------------------------------------------- wiring
ui.start.addEventListener('click', start);
ui.copy.addEventListener('click', copyResults);
ui.stop.addEventListener('click', () => {
  if (state.stream) stop();
  else location.reload();
});
ui.video.addEventListener('resize', fitStageToVideo); // phones rotate → frame size changes

// Browsers drop the wake lock when the tab is hidden; take it again on return.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.stream) requestWakeLock();
});

const otherDelegate = PREFERRED_DELEGATE === 'GPU' ? 'CPU' : 'GPU';
const switchParams = new URLSearchParams(location.search);
switchParams.set('delegate', otherDelegate);
ui.switchDelegate.href = `?${switchParams}`;
ui.switchDelegate.textContent = `Try ${otherDelegate} backend`;

ui.note.textContent =
  `Position is uncalibrated: it assumes a ${FOV_DEGREES}° camera and average eye spacing, and is measured from the camera, not the screen center. ` +
  'Move left/right and up/down: x and y should follow you. Turn your head without moving: the turn-corrected distance should hold steadier than the flat one.';

if (isInAppBrowser()) show(ui.inApp);

setInterval(readout, 250);
