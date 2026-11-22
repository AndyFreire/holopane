// The live demo: your screen becomes a window you can fly around a 3D scene,
// while your head moves the view behind the glass.
// Built on the same public API other developers use (lib/three.js).
//
// Controls:
//   head            look around behind the glass (camera on)
//   drag            orbit the window around the scene
//   trackpad        two-finger swipe pan · pinch zoom (Mac)
//   mouse           wheel zoom · right-drag or shift-drag pan
//   touch           pinch zoom · two-finger drag pan
//   W A S D / arrows, Q E   fly
//   double-click / double-tap or "Reset view"   back to the start
//   R or "Recenter" make where you sit now the straight-on view
//   drop a .glb file on the page to view it
//
// URL options for testing and tuning:
//   ?scene=scenes/x.glb  open a scene from the list (by file or name) or any model in public/
//   ?view=camera|inside|outside   how to show a model (default: decided per model)
//   ?debug=1             show eye position, window size and camera offset
//   ?headOn=0            physically exact angles instead of "where you sit = straight on"
//   ?depth=0.3           how much leaning in/out changes the view (0..1, also in Comfort)
//   ?steady=0.8          steadiness: calm vs quick to follow your head (0..1, also in Comfort)
//   ?fps=30              camera frame rate to ask for (default 60)
//   ?delegate=CPU · ?fov=60 · ?pxPerCm=50 · ?camX=0&camY=12 · ?minCutoff=1&beta=0.8

import './style.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Holopane, HolopaneControls } from '../lib/three.js';
import { describeCameraError, isInAppBrowser } from '../lib/tracking/faceTracker.js';
import { createRoom } from './roomScene.js';
import { analyzeModel, createModelScene, destroyModel } from './modelScene.js';
import { createModelLoader } from './modelLoader.js';
import { SCENES } from './config.js';

// ---------------------------------------------------------------- settings
const params = new URLSearchParams(location.search);
const num = (key) => {
  const value = params.get(key);
  return value === null || value === '' || !Number.isFinite(Number(value)) ? undefined : Number(value);
};
const defined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
const DEBUG = params.has('debug');
const isTouch = matchMedia('(pointer: coarse)').matches;
const BASE = import.meta.env.BASE_URL;
const local = (path) => new URL(`${BASE}${path.replace(/^\//, '')}`, location.href).href;

// ---------------------------------------------------------------- elements
const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $('scene'),
  video: $('video'),
  intro: $('intro'),
  start: $('start'),
  fallback: $('fallback'),
  error: $('error'),
  inApp: $('in-app-warning'),
  status: $('hud-status'),
  credit: $('credit'),
  picker: $('scene-picker'),
  file: $('file'),
  recenter: $('recenter'),
  resetView: $('reset-view'),
  view: $('view-mode'),
  comfortToggle: $('comfort-toggle'),
  comfort: $('comfort'),
  depth: $('depth'),
  depthValue: $('depth-value'),
  steady: $('steady'),
  steadyValue: $('steady-value'),
  installTip: $('install-tip'),
  installClose: $('install-close'),
  fullscreen: $('fullscreen'),
  drop: $('drop-hint'),
};
ui.fallback.textContent = isTouch ? 'Use tilt instead' : 'Use the mouse instead';

// ---------------------------------------------------------------- three.js
const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 20000); // Holopane controls its projection

// Soft studio lighting for downloaded models (most use physically based materials).
const environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

// ---------------------------------------------------------------- holopane + controls
const holopane = new Holopane({
  camera,
  element: ui.canvas,
  video: ui.video, // our own styled preview (see style.css)
  // This site serves the face model and runtime itself, so no third-party requests.
  assets: { wasmPath: local('mediapipe/wasm'), modelPath: local('models/face_landmarker.task') },
  delegate: params.get('delegate')?.toUpperCase() === 'CPU' ? 'CPU' : 'GPU',
  cameraFov: num('fov'),
  cameraFrameRate: num('fps'),
  headOn: params.get('headOn') !== '0',
  depthResponse: num('depth'),
  steadiness: num('steady'),
  screen: defined({ pxPerCm: num('pxPerCm'), cameraX: num('camX'), cameraY: num('camY') }),
  smoothing: { xy: defined({ minCutoff: num('minCutoff'), beta: num('beta') }) },
});
holopane.preload().catch(() => {}); // download the face model while the visitor reads the intro
holopane.onError = (error) => showIntro(`Face tracking stopped: ${error?.message || error}`);

// The window (with the camera inside) flies around the scene; the head moves within it.
const controls = new HolopaneControls(holopane, ui.canvas);
scene.add(controls.rig);

// ---------------------------------------------------------------- scenes
const loadModel = createModelLoader(renderer, local);
const sceneList = [...SCENES];
// ?scene= opens a scene from the list by file or name (e.g. ?scene=scenes/whale-of-the-veil.glb
// or ?scene=Whale%20of%20the%20Veil), or any other model in public/.
const fromUrl = params.get('scene');
let firstScene = sceneList[0];
if (fromUrl) {
  firstScene =
    sceneList.find((def) => def.url === fromUrl || def.name.toLowerCase() === fromUrl.toLowerCase()) ??
    sceneList[sceneList.push({ name: fromUrl.split('/').pop(), url: fromUrl }) - 1];
  if (params.get('view')) firstScene.view = params.get('view');
}

let active = null; // { def, gltf, info, instance, key }
let wanted = null; // { def, gltf, info } waiting to be shown
const VIEW_LABELS = { camera: 'Model camera', inside: 'Inside', outside: 'Outside' };
let loadToken = 0;
let loadingText = '';

function fillPicker(selected) {
  ui.picker.replaceChildren(
    ...sceneList.map((def, i) => new Option(def.name, String(i), false, def === selected)),
    new Option('Open a .glb file…', 'file'),
  );
}

async function showScene(def) {
  const token = ++loadToken;
  fillPicker(def);
  ui.credit.textContent = '';
  if (def.builtIn) {
    wanted = { def, gltf: null, info: null };
    return;
  }
  loadingText = `Loading ${def.name}…`;
  try {
    const gltf = await loadModel(def.file ? def.url : local(def.url), (fraction) => {
      loadingText = `Loading ${def.name}${fraction == null ? '…' : ` ${Math.round(fraction * 100)}%`}`;
    });
    if (token !== loadToken) return destroyModel(gltf); // the visitor picked something else meanwhile
    const info = analyzeModel(gltf);
    if (!info.views.includes(def.view)) def.view = info.defaultView;
    wanted = { def, gltf, info };
  } catch (error) {
    console.error(error);
    if (token === loadToken) {
      loadingText = '';
      ui.credit.textContent = `Couldn't load ${def.name}. Use a .glb file (not .gltf + separate files).`;
    }
  }
}

// Build (or rebuild, when the window's size changes) the active scene.
function ensureScene(win) {
  const next = wanted ?? active;
  if (!next) return;
  const key = `${win.widthCm.toFixed(1)}x${win.heightCm.toFixed(1)}`;
  if (!wanted && active && active.key === key) return;

  if (active) {
    scene.remove(active.instance.group);
    active.instance.dispose();
    if (wanted && active.gltf && active.gltf !== wanted.gltf) destroyModel(active.gltf);
  }
  const { def, gltf, info } = next;
  const instance = def.builtIn
    ? createRoom(win.widthCm, win.heightCm)
    : createModelScene(gltf, info, win.widthCm, win.heightCm, {
        view: def.view,
        size: def.size ?? 1,
        elevation: def.elevation ?? 0,
        eyeDistanceCm: holopane.restDistanceCm,
      });
  scene.add(instance.group);
  scene.background = new THREE.Color(instance.background);
  scene.environment = instance.lit ? environment : null;
  renderer.toneMapping = instance.lit ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  camera.near = instance.near ?? 0.5;
  camera.far = instance.far ?? 20000;
  controls.setAnchor(instance.anchor ?? 'window', instance.focusRoot ?? null);
  controls.setHome(instance.home.target, instance.home.position, instance.home.direction);
  ui.credit.textContent = def.credit ?? (gltf ? creditFromFile(gltf) : '');
  ui.view.hidden = !info;
  if (info) ui.view.textContent = `View: ${VIEW_LABELS[def.view]}`;
  active = { def, gltf, info, instance, key };
  wanted = null;
  loadingText = '';
}

// Sketchfab (and other exporters) embed title, author and license in the file.
// Show them for any model that doesn't have a credit in config.js.
function creditFromFile(gltf) {
  const extras = gltf.asset?.extras ?? gltf.parser?.json?.asset?.extras;
  if (!extras?.author && !extras?.title) return '';
  const clean = (text) => String(text ?? '').replace(/\s*\(https?:\/\/[^)]*\)/g, '').trim();
  const title = clean(extras.title);
  const author = clean(extras.author);
  const license = clean(extras.license);
  const via = /sketchfab/i.test(extras.source ?? '') ? ' via Sketchfab' : '';
  return [title && `"${title}"`, author && `by ${author}`, license && `(${license}${via})`].filter(Boolean).join(' ');
}

ui.picker.addEventListener('change', () => {
  if (ui.picker.value === 'file') {
    fillPicker(active?.def); // put the selection back until a file is chosen
    ui.file.click();
  } else {
    showScene(sceneList[Number(ui.picker.value)]);
  }
  ui.picker.blur(); // keep arrow keys for flying
});

function openFile(file) {
  if (!file) return;
  if (!/\.glb$/i.test(file.name)) {
    ui.credit.textContent = 'Please use a .glb file (Sketchfab: Download 3D Model → GLB).';
    return;
  }
  const def = { name: file.name.replace(/\.glb$/i, ''), url: URL.createObjectURL(file), file: true };
  sceneList.push(def);
  showScene(def);
}
ui.file.addEventListener('change', () => openFile(ui.file.files?.[0]));

// Cycle through the ways this model can be shown (model camera / inside / outside).
ui.view.addEventListener('click', () => {
  if (!active?.info) return;
  const views = active.info.views;
  active.def.view = views[(views.indexOf(active.def.view) + 1) % views.length];
  wanted = { def: active.def, gltf: active.gltf, info: active.info };
});

// Drag and drop a .glb anywhere on the page.
addEventListener('dragover', (event) => {
  event.preventDefault();
  ui.drop.hidden = false;
});
addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) ui.drop.hidden = true;
});
addEventListener('drop', (event) => {
  event.preventDefault();
  ui.drop.hidden = true;
  openFile(event.dataTransfer?.files?.[0]);
});

showScene(firstScene);

let canvasSize = '';
function ensureCanvasSize() {
  const key = `${innerWidth}x${innerHeight}`;
  if (key === canvasSize) return;
  renderer.setSize(innerWidth, innerHeight, false);
  canvasSize = key;
}

// ---------------------------------------------------------------- render loop
const timer = new THREE.Timer();
timer.connect(document); // pauses cleanly when the tab is hidden
const renderTimes = [];
const eyeWorld = new THREE.Vector3();
let state = null;
renderer.setAnimationLoop((now) => {
  ensureCanvasSize();
  timer.update(now);
  const dt = timer.getDelta();
  controls.update(dt); // move the window (drag, pinch, keys)
  // Inside views hide everything between your eye and the glass (e.g. the wall behind you).
  if (active?.instance.clipToGlass) camera.near = Math.max(0.5, holopane.eye.z - 1.5);
  state = holopane.update(now); // move the eye within it (head tracking, predicted for this frame)
  ensureScene(state.window);
  if (active) {
    camera.getWorldPosition(eyeWorld);
    active.instance.update(timer.getElapsed(), eyeWorld, dt);
  }
  renderer.render(scene, camera);
  renderTimes.push(now);
  while (renderTimes.length && now - renderTimes[0] > 1000) renderTimes.shift();
});

// ---------------------------------------------------------------- status bar
const fmt = (n) => (Number.isFinite(n) ? String(Math.round(n) || 0) : '–');
const LABELS = {
  face: 'Face tracking',
  tilt: 'Tilt to look around',
  pointer: 'Mouse',
  rest: isTouch ? 'Drag to fly around' : 'Move the mouse to look · drag to fly around',
};
setInterval(() => {
  if (!state) return;
  let text = loadingText || (holopane.searching ? 'Looking for your face…' : LABELS[state.source]);
  if (!loadingText && holopane.calibrating && state.source === 'face') text = 'Hold still: setting straight-on…';
  if (holopane.tracking) {
    const t = holopane.tracker.latest;
    text += ` · camera ${holopane.fps} fps · ${fmt(t.latencyMs)} ms · display ${renderTimes.length} fps`;
  }
  if (DEBUG) {
    const w = state.window;
    text += ` · eye ${fmt(state.eye.x)}, ${fmt(state.eye.y)}, ${fmt(state.eye.z)} cm`;
    text += ` · window ${w.widthCm.toFixed(1)}×${w.heightCm.toFixed(1)} cm`;
    text += ` · camera at ${w.camera.x.toFixed(1)}, ${w.camera.y.toFixed(1)} cm · ${w.kind}`;
  }
  if (ui.status.textContent !== text) ui.status.textContent = text;
  ui.recenter.hidden = !(holopane.tracking && holopane.headOn);
  ui.comfortToggle.hidden = !holopane.tracking;
  if (!holopane.tracking) ui.comfort.hidden = true;
  ui.resetView.hidden = !controls.moved;
}, 250);

// ---------------------------------------------------------------- intro card
function showIntro(message) {
  ui.intro.hidden = false;
  ui.start.disabled = false;
  ui.start.textContent = 'Try the camera again';
  ui.error.textContent = message;
  ui.error.hidden = !message;
}

ui.start.addEventListener('click', async () => {
  ui.start.disabled = true;
  ui.start.textContent = 'Starting camera…';
  ui.error.hidden = true;
  try {
    await holopane.start();
  } catch (error) {
    const fallback = isTouch ? 'Tap "Use tilt instead" to tilt your phone instead.' : 'You can use the mouse instead.';
    showIntro(`${error?.name ? describeCameraError(error) : `Couldn't load face tracking (${error})`} ${fallback}`);
    return;
  }
  ui.intro.hidden = true;
  requestWakeLock();
});

ui.fallback.addEventListener('click', async () => {
  if (isTouch) await holopane.enableTilt(); // iPhone shows a motion permission prompt here
  ui.intro.hidden = true;
});

// Comfort panel: Steadiness (calm vs quick) and Depth (how much leaning in/out counts).
function showComfort() {
  const depth = Math.round(holopane.depthResponse * 100);
  const steady = Math.round(holopane.steadiness * 100);
  ui.depth.value = String(depth);
  ui.depthValue.textContent = `${depth}%`;
  ui.steady.value = String(steady);
  ui.steadyValue.textContent = `${steady}%`;
}
ui.depth.addEventListener('input', () => {
  holopane.depthResponse = Number(ui.depth.value) / 100;
  showComfort();
});
ui.steady.addEventListener('input', () => {
  holopane.steadiness = Number(ui.steady.value) / 100;
  showComfort();
});
ui.comfortToggle.addEventListener('click', () => {
  ui.comfort.hidden = !ui.comfort.hidden;
  ui.comfortToggle.setAttribute('aria-expanded', String(!ui.comfort.hidden));
});
showComfort();

ui.recenter.addEventListener('click', () => holopane.recenter());
ui.resetView.addEventListener('click', () => controls.reset());
addEventListener('keydown', (event) => {
  if (event.target.closest?.('input, select')) return;
  if (event.code === 'KeyR') holopane.recenter();
});

// ---------------------------------------------------------------- extras
async function requestWakeLock() {
  try {
    await navigator.wakeLock?.request('screen');
  } catch {
    /* optional */
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && holopane.tracking) requestWakeLock();
});

// Full screen makes the canvas match the physical screen, which makes the
// window estimate (and the illusion) more accurate. Android and desktop
// browsers support it directly. iPhone browsers don't allow it for web pages,
// but a page added to the Home Screen opens without browser toolbars
// (see public/manifest.webmanifest), so there the button explains how.
const standalone =
  matchMedia('(display-mode: standalone)').matches ||
  matchMedia('(display-mode: fullscreen)').matches ||
  navigator.standalone === true;
if (document.fullscreenEnabled) {
  ui.fullscreen.hidden = false;
  ui.fullscreen.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  });
  document.addEventListener('fullscreenchange', () => {
    ui.fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  });
} else if (isTouch && !standalone) {
  ui.fullscreen.hidden = false;
  ui.fullscreen.addEventListener('click', () => (ui.installTip.hidden = false));
  ui.installClose.addEventListener('click', () => (ui.installTip.hidden = true));
}

if (isInAppBrowser()) ui.inApp.hidden = false;

// With ?debug=1, expose internals in the browser console (e.g. holopaneDebug.active.info).
if (DEBUG) window.holopaneDebug = { holopane, controls, scene, get active() { return active; } };
