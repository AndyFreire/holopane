// HolopaneView: the engine-agnostic core.
//
// Each frame it answers one question: where is the viewer's eye relative to
// the window (your canvas), in centimeters? It picks the best source
// available (face tracking → device tilt → pointer → resting position) and
// hands you an off-axis frustum you can apply in any 3D engine.
// For Three.js, use `Holopane` from 'holopane/three' instead; it wraps this.

import { HeadTracker } from './tracking/headTracker.js';
import { PointerFallback } from './fallback/pointer.js';
import { TiltFallback } from './fallback/tilt.js';
import { defaultViewingDistanceCm, describeWindow } from './display/screenModel.js';
import { offAxisFrustum } from './projection/frustum.js';

/** Where the face model and its WebAssembly runtime load from by default. */
export const DEFAULT_ASSETS = {
  wasmPath: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
  modelPath:
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
};

const HOLD_AFTER_FACE_LOST_MS = 1500;
// Head-on calibration: skip the first moments (people are still settling),
// then average the eye position over a short window.
const HEAD_ON_SETTLE_MS = 400;
const HEAD_ON_SAMPLE_MS = 800;

export class HolopaneView {
  /**
   * @param {object} [options]
   * @param {HTMLElement} [options.element]   The element that acts as the window, usually your canvas.
   *                                          Default: the whole browser viewport.
   * @param {{wasmPath?:string, modelPath?:string}} [options.assets]  Self-host these for full privacy (see README).
   * @param {HTMLVideoElement} [options.video]  Video element for the camera. Default: a small preview is created.
   * @param {boolean} [options.cameraPreview=true]  Show the small mirrored camera preview (when Holopane creates the video).
   * @param {'GPU'|'CPU'} [options.delegate='GPU']  Preferred ML backend (falls back to CPU automatically).
   * @param {number} [options.cameraFov=65]   Assumed webcam field of view, degrees, across the long side.
   * @param {number} [options.cameraFrameRate=60]  Camera frame rate to ask for (higher = less lag, more battery).
   * @param {boolean} [options.headOn=true]   Treat where the viewer sits when tracking starts as "straight on"
   *                                          (see recenter()). false = physically exact viewing angles, which
   *                                          need accurate screen calibration.
   * @param {number} [options.steadiness=0.8]  0..1: how calm the view is versus how quickly it follows your head.
   *                                          Higher hides more tracking noise (less shimmer) at a little lag.
   * @param {number} [options.depthResponse=0.3]  Head-on mode: how much leaning toward or away from the screen
   *                                          changes the view (0 = not at all, 1 = physically exact). See README:
   *                                          on a flat screen, exact forward/back response makes the scene seem to
   *                                          stretch away as you lean in, so it is damped by default.
   * @param {{xy?:object, z?:object}} [options.smoothing]  One Euro filter settings.
   * @param {{pxPerCm?:number, cameraX?:number, cameraY?:number}} [options.screen]  Calibration overrides.
   * @param {boolean} [options.pointer=true]  Mouse/drag fallback.
   * @param {boolean} [options.tilt=true]     Device-tilt fallback on phones (call enableTilt() from a tap).
   * @param {number} [options.viewingDistanceCm]  Resting eye distance when nobody is tracked.
   */
  constructor(options = {}) {
    this.options = options;
    this.element = options.element ?? null;
    this.screenOverrides = options.screen ?? {};
    this.restDistanceCm = options.viewingDistanceCm ?? defaultViewingDistanceCm();
    this.tracker = new HeadTracker({
      wasmPath: options.assets?.wasmPath ?? DEFAULT_ASSETS.wasmPath,
      modelPath: options.assets?.modelPath ?? DEFAULT_ASSETS.modelPath,
      delegate: options.delegate ?? 'GPU',
      fovDegrees: options.cameraFov ?? 65,
      frameRate: options.cameraFrameRate ?? 60,
      steadiness: options.steadiness ?? 0.8,
      smoothing: options.smoothing,
    });
    this.tracker.onFatalError = (error) => this.onError?.(error);
    this.pointer = options.pointer === false ? null : new PointerFallback();
    this.tilt = options.tilt === false || !TiltFallback.supported ? null : new TiltFallback();

    this.headOn = options.headOn !== false;
    /** Head-on mode: 0..1, how much leaning in/out changes the view. Can be changed at any time. */
    this.depthResponse = options.depthResponse ?? 0.3;
    this.neutral = null; // head-on mode: camera-relative eye position treated as straight on
    this.calibration = null; // { firstSeen, sum, count } while measuring it
    this.eye = { x: 0, y: 0, z: this.restDistanceCm };
    this.source = 'rest';
    this.window = null;
    this.sourceChangedAt = 0;
    this.lastUpdate = 0;

    /** Optional callback: (error) => void, when tracking stops working mid-session. */
    this.onError = null;
  }

  /** Start downloading the face model now, before the camera is requested. */
  preload() {
    return this.tracker.preload();
  }

  /**
   * Ask for the camera and start face tracking. Call this from a click or tap.
   * Throws the browser's camera error if access is refused (fallbacks keep working).
   */
  async start() {
    this.video ??= this.options.video ?? createPreviewVideo(this.options.cameraPreview !== false);
    this.video.hidden = false;
    this.recenter();
    try {
      await this.tracker.start(this.video);
    } catch (error) {
      if (!this.options.video) this.video.hidden = true;
      throw error;
    }
  }

  /**
   * Head-on mode: take the viewer's current position as "straight on" (the
   * view looks squarely into the scene from there). Happens automatically when
   * tracking starts; call again e.g. from a button if the viewer moves seats.
   */
  recenter() {
    this.neutral = null;
    this.calibration = { firstSeen: null, provisional: null, sum: { x: 0, y: 0, z: 0 }, count: 0 };
    this.sourceChangedAt = performance.now(); // ease, don't jump
  }

  /** Is head-on mode still measuring the viewer's straight-on position? */
  get calibrating() {
    return this.headOn && this.tracker.running && this.calibration !== null;
  }

  /** Turn on the tilt fallback. On iPhone this shows a prompt, so call it from a tap. */
  async enableTilt() {
    return this.tilt ? this.tilt.enable() : false;
  }

  /** Stop the camera (the camera light goes off). Fallbacks keep working. */
  stop() {
    this.tracker.stop();
    if (this.video && !this.options.video) this.video.hidden = true;
  }

  /** 0..1: how calm the view is versus how quickly it follows your head. Can be changed at any time. */
  get steadiness() {
    return this.tracker.smoother.steadiness;
  }

  set steadiness(value) {
    this.tracker.smoother.steadiness = value;
  }

  /** Is the camera running? */
  get tracking() {
    return this.tracker.running;
  }

  /** Camera running but no face in view right now. */
  get searching() {
    return this.tracker.running && this.source !== 'face';
  }

  /** Face-tracking frames per second (0 when not tracking). */
  get fps() {
    return this.tracker.running ? this.tracker.latest.fps : 0;
  }

  /**
   * Call once per frame, before rendering.
   * @param {number} [near=1]   near clip distance in cm
   * @param {number} [far=10000]
   * @returns {{ eye:{x:number,y:number,z:number}, source:string, window:{widthCm:number,heightCm:number}, frustum:ReturnType<typeof offAxisFrustum> }}
   */
  update(near = 1, far = 10000, now = performance.now()) {
    this.window = this.#measureWindow();
    this.#moveEye(now);
    const frustum = offAxisFrustum(this.eye, this.window.widthCm, this.window.heightCm, near, far);
    return { eye: this.eye, source: this.source, window: this.window, frustum };
  }

  dispose() {
    this.stop();
    this.pointer?.dispose();
    this.tilt?.disable();
    if (this.video && !this.options.video) this.video.remove();
  }

  // The window is the element's rectangle; the camera position comes from
  // the device model, shifted from the viewport center to the element center.
  #measureWindow() {
    const base = describeWindow(this.screenOverrides);
    if (!this.element) return base;
    const rect = this.element.getBoundingClientRect();
    if (!rect.width || !rect.height) return base;
    const offsetX = (rect.left + rect.width / 2 - window.innerWidth / 2) / base.pxPerCm;
    const offsetY = -(rect.top + rect.height / 2 - window.innerHeight / 2) / base.pxPerCm;
    return {
      ...base,
      widthCm: rect.width / base.pxPerCm,
      heightCm: rect.height / base.pxPerCm,
      camera: { x: base.camera.x - offsetX, y: base.camera.y - offsetY },
    };
  }

  #target(now) {
    const win = this.window;
    const latest = this.tracker.latest;
    if (this.tracker.running && latest.eyeCm && now - latest.lastSeen < HOLD_AFTER_FACE_LOST_MS) {
      const e = this.tracker.predict(now); // camera-relative, moved forward to hide latency
      if (!this.headOn) {
        // physically exact: camera-relative → window-relative
        return { source: 'face', eye: { x: e.x + win.camera.x, y: e.y + win.camera.y, z: e.z } };
      }
      if (this.calibration) this.#calibrate(latest.eyeCm, now);
      // While measuring, the first position seen stands in, so motion responds right away.
      const neutral = this.neutral ?? this.calibration.provisional;
      // Side to side and up/down map 1:1; forward/back is damped around the
      // straight-on distance (see depthResponse).
      const z = neutral.z + this.depthResponse * (e.z - neutral.z);
      return { source: 'face', eye: { x: e.x - neutral.x, y: e.y - neutral.y, z } };
    }
    if (this.tilt?.active(now)) return { source: 'tilt', eye: this.tilt.eye(this.restDistanceCm, now) };
    if (this.pointer?.active) {
      return { source: 'pointer', eye: this.pointer.eye(win.widthCm, win.heightCm, this.restDistanceCm) };
    }
    return { source: 'rest', eye: { x: 0, y: 0, z: this.restDistanceCm } };
  }

  #calibrate(eyeCm, now) {
    const c = this.calibration;
    c.firstSeen ??= now;
    c.provisional ??= { x: eyeCm.x, y: eyeCm.y, z: eyeCm.z };
    const elapsed = now - c.firstSeen;
    if (elapsed < HEAD_ON_SETTLE_MS) return;
    c.sum.x += eyeCm.x;
    c.sum.y += eyeCm.y;
    c.sum.z += eyeCm.z;
    c.count += 1;
    if (elapsed >= HEAD_ON_SETTLE_MS + HEAD_ON_SAMPLE_MS && c.count > 0) {
      this.neutral = { x: c.sum.x / c.count, y: c.sum.y / c.count, z: c.sum.z / c.count };
      this.calibration = null;
      this.sourceChangedAt = now; // ease into the calibrated view
    }
  }

  #moveEye(now) {
    const dt = this.lastUpdate ? Math.min(0.1, (now - this.lastUpdate) / 1000) : 0;
    this.lastUpdate = now;
    const next = this.#target(now);
    if (next.source !== this.source) {
      this.source = next.source;
      this.sourceChangedAt = now;
    }
    // Face tracking is already smoothed; a final light smoothing at display
    // rate blends the 30–60 camera updates per second into continuous motion.
    // Switching sources eases a little more, to avoid a jump.
    const easing = now - this.sourceChangedAt < 400;
    const tau = this.source === 'face' && !easing ? this.tracker.smoother.profile.outputTauS : 0.12;
    const blend = tau === 0 || dt === 0 ? 1 : 1 - Math.exp(-dt / tau);
    this.eye.x += (next.eye.x - this.eye.x) * blend;
    this.eye.y += (next.eye.y - this.eye.y) * blend;
    this.eye.z += (next.eye.z - this.eye.z) * blend;
  }
}

// A small mirrored preview in the corner. It also keeps iPhones happy: iOS
// only delivers camera frames to a video that is actually on the page.
function createPreviewVideo(visible) {
  const video = document.createElement('video');
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  video.muted = true;
  video.autoplay = true;
  video.hidden = true;
  Object.assign(video.style, {
    position: 'fixed',
    right: '10px',
    bottom: '10px',
    width: visible ? '72px' : '2px',
    opacity: visible ? '0.85' : '0.01',
    borderRadius: '10px',
    transform: 'scaleX(-1)',
    zIndex: '10',
    pointerEvents: 'none',
  });
  document.body.append(video);
  return video;
}
