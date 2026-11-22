// HeadTracker: camera → face landmarks → smoothed eye position, in one object.
//
// Latency matters more than anything for this effect: if the picture lags
// your head, the scene seems to swim. So the tracker:
//   - asks the camera for 60 fps (falls back to whatever the camera supports)
//   - timestamps each result with when the frame was CAPTURED, not processed
//   - rejects glitch frames, smooths with a One Euro filter (steady when
//     still, fast when moving) and predicts where your head will be when the
//     next picture reaches your eyes (see filters/eyeSmoother.js).

import { loadFaceLandmarker, onEachVideoFrame, startCamera, stopCamera } from './faceTracker.js';
import { estimateEyePosition, measureEyes } from './eyeGeometry.js';
import { EyeSmoother, predictEye } from '../filters/eyeSmoother.js';

export class HeadTracker {
  /**
   * @param {object} options
   * @param {string} options.wasmPath
   * @param {string} options.modelPath
   * @param {'GPU'|'CPU'} [options.delegate='GPU']
   * @param {number} [options.fovDegrees=65]  assumed camera field of view (long side)
   * @param {number} [options.frameRate=60]   camera frame rate to ask for
   * @param {number} [options.steadiness=0.8]  0 = quickest response, 1 = steadiest
   * @param {{xy?:object, z?:object}} [options.smoothing]  explicit One Euro settings (override steadiness)
   */
  constructor({ wasmPath, modelPath, delegate = 'GPU', fovDegrees = 65, frameRate = 60, steadiness = 0.8, smoothing = {} }) {
    this.wasmPath = wasmPath;
    this.modelPath = modelPath;
    this.preferredDelegate = delegate;
    this.fovDegrees = fovDegrees;
    this.frameRate = frameRate;
    this.smoother = new EyeSmoother({ steadiness, smoothing });

    this.landmarker = null;
    this.delegate = null;
    this.stream = null;
    this.stopLoop = null;
    this.lastTimestamp = 0;
    this.recovering = false;
    this.frameTimes = [];

    /** Latest result. Eye positions are in cm relative to the CAMERA: +x viewer's right, +y up, +z distance. */
    this.latest = {
      hasFace: false,
      lastSeen: 0, // performance.now() when the last face result arrived
      sampleTime: 0, // performance.now() clock: when that frame was captured
      eyeCm: null, // smoothed
      rawEyeCm: null,
      velocity: { x: 0, y: 0, z: 0 }, // cm/s, of the smoothed position
      fps: 0,
      inferenceMs: 0,
      latencyMs: 0, // capture → result
    };
  }

  /** Start downloading the model now (call on page load). Safe to call twice. */
  preload() {
    this.modelPromise ??= this.#load(this.preferredDelegate);
    return this.modelPromise;
  }

  async #load(delegate) {
    const { landmarker, delegate: used } = await loadFaceLandmarker({
      wasmPath: this.wasmPath,
      modelPath: this.modelPath,
      delegate,
    });
    this.landmarker = landmarker;
    this.delegate = used;
    return landmarker;
  }

  /** Open the camera on `video` and start tracking. Throws camera errors to the caller. */
  async start(video) {
    this.video = video;
    const { stream } = await startCamera(video, { frameRate: this.frameRate });
    this.stream = stream;
    await this.preload();
    this.stopLoop = onEachVideoFrame(video, (now, metadata) => this.#onFrame(metadata));
  }

  stop() {
    this.stopLoop?.();
    this.stopLoop = null;
    stopCamera(this.stream);
    this.stream = null;
    this.latest.hasFace = false;
  }

  get running() {
    return Boolean(this.stream);
  }

  /** Camera frame rate actually delivered (may be lower than requested). */
  get cameraFrameRate() {
    return this.stream?.getVideoTracks()[0]?.getSettings().frameRate ?? 0;
  }

  /**
   * Where the eye will be when a frame rendered now reaches the viewer:
   * the smoothed position, moved forward along its velocity by the time since
   * the camera captured it. This hides most of the camera + processing delay.
   * @returns {{x:number,y:number,z:number}|null} cm, camera-relative
   */
  predict(now = performance.now()) {
    const { eyeCm, velocity, sampleTime, lastSeen } = this.latest;
    if (!eyeCm) return null;
    if (now - lastSeen > 150) return { ...eyeCm }; // face lost: don't extrapolate into the void
    return predictEye(eyeCm, velocity, sampleTime, now, this.smoother.profile.maxLeadS);
  }

  #onFrame(metadata) {
    const video = this.video;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height || !this.landmarker || document.hidden) return;

    const timestamp = Math.max(performance.now(), this.lastTimestamp + 1);
    this.lastTimestamp = timestamp;

    let result;
    const t0 = performance.now();
    try {
      result = this.landmarker.detectForVideo(video, timestamp);
    } catch (error) {
      this.#recover(error);
      return;
    }
    const t1 = performance.now();

    // When was this frame captured? Chrome and Safari report it; otherwise
    // assume it arrived about half a frame before we started processing.
    const captureTime = metadata?.captureTime;
    const sampleTime =
      captureTime && t1 - captureTime > 0 && t1 - captureTime < 250 ? captureTime : t0 - 500 / (this.cameraFrameRate || 30);

    this.latest.inferenceMs = t1 - t0;
    this.latest.latencyMs = t1 - sampleTime;
    this.frameTimes.push(t1);
    while (this.frameTimes.length && t1 - this.frameTimes[0] > 1000) this.frameTimes.shift();
    this.latest.fps = this.frameTimes.length;

    const face = result.faceLandmarks?.[0];
    if (!face) {
      this.latest.hasFace = false;
      return;
    }

    const eyes = measureEyes(face, width, height);
    const mm = estimateEyePosition(eyes, width, height, { fovDegrees: this.fovDegrees });
    const raw = { x: mm.x / 10, y: mm.y / 10, z: mm.z / 10 };

    // After losing the face for a while, start fresh so the jump back isn't
    // treated as a fast movement (or a glitch).
    if (t1 - this.latest.lastSeen > 500) this.smoother.reset();
    this.smoother.push(raw, sampleTime); // glitch rejection + smoothing + velocity

    this.latest.rawEyeCm = raw;
    if (this.smoother.value) {
      this.latest.eyeCm = this.smoother.value;
      this.latest.velocity = this.smoother.velocity;
      this.latest.sampleTime = this.smoother.time;
    }
    this.latest.hasFace = true;
    this.latest.lastSeen = t1;
  }

  // Some GPUs fail mid-stream (seen on some iPhones). Switch to CPU once.
  async #recover(error) {
    console.error('[holopane] detectForVideo failed', error);
    if (this.recovering) return;
    if (this.delegate !== 'GPU') {
      this.stop();
      this.onFatalError?.(error);
      return;
    }
    this.recovering = true;
    const broken = this.landmarker;
    this.landmarker = null;
    try {
      broken.close();
    } catch {
      /* already broken */
    }
    try {
      await this.#load('CPU');
    } catch (loadError) {
      this.stop();
      this.onFatalError?.(loadError);
    }
    this.recovering = false;
  }
}
