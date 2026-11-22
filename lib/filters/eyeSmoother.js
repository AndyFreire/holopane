// EyeSmoother: turns noisy eye positions from the camera (30–60 per second)
// into a steady, low-latency position you can sample at any time.
//
// Three jobs, in order:
//   1. Reject glitches. A face tracker occasionally returns a frame that's
//      several centimeters off (a blink, a hand, motion blur). Heads can't
//      jump like that in 1/30 s, so a jump is ignored unless the next frame
//      confirms it.
//   2. Smooth. A One Euro filter per axis: heavy smoothing when still, light
//      when moving. Distance (z) is the noisiest axis (it comes from how far
//      apart the eyes look), so it gets more.
//   3. Predict. Each result is moved forward along its velocity by the time
//      since the frame was captured, hiding camera + processing delay. Slow
//      drift (noise) isn't extrapolated, and distance isn't predicted at all,
//      because extrapolating noise is what makes a view shimmer.
//
// `steadiness` (0..1) trades responsiveness for calm: 0 = quickest response,
// 1 = steadiest. It can be changed at any time.

import { OneEuroFilter3 } from './oneEuro.js';

const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Filter settings for a steadiness from 0 (responsive) to 1 (steady). */
export function steadinessProfile(steadiness) {
  const s = Math.min(1, Math.max(0, steadiness));
  return {
    xy: { minCutoff: lerp(1.6, 0.45, s), beta: lerp(1.0, 0.35, s), dCutoff: 1 },
    z: { minCutoff: lerp(0.8, 0.2, s), beta: lerp(0.4, 0.06, s), dCutoff: 1 },
    maxLeadS: lerp(0.06, 0.035, s), // longest look-ahead
    outputTauS: lerp(0.012, 0.06, s), // final smoothing at display rate (used by HolopaneView)
  };
}

const MAX_HEAD_SPEED_CM_S = 80; // faster than this between two frames looks like a glitch…
const GLITCH_SLACK_CM = 1;
const MAX_DISTANCE_JUMP = 0.08; // …and so does an 8% jump in distance
// …unless the next frame agrees: a real fast move keeps going the same way,
// a glitch snaps back.
const VELOCITY_SMOOTHING_S = 0.06;
const DISPLAY_LATENCY_S = 0.008;

export class EyeSmoother {
  /**
   * @param {object} [options]
   * @param {number} [options.steadiness=0.8]
   * @param {{xy?:object, z?:object}} [options.smoothing]  explicit One Euro settings (override steadiness)
   */
  constructor({ steadiness = 0.8, smoothing = {} } = {}) {
    this.overrides = smoothing;
    this.filter = new OneEuroFilter3({}, {});
    this.steadiness = steadiness;
    this.reset();
  }

  get steadiness() {
    return this._steadiness;
  }

  set steadiness(value) {
    this._steadiness = Math.min(1, Math.max(0, value));
    this.profile = steadinessProfile(this._steadiness);
    const xy = { ...this.profile.xy, ...this.overrides.xy };
    const z = { ...this.profile.z, ...this.overrides.z };
    Object.assign(this.filter.x, xy);
    Object.assign(this.filter.y, xy);
    Object.assign(this.filter.z, z);
  }

  reset() {
    this.filter.reset();
    this.value = null; // smoothed position
    this.velocity = { x: 0, y: 0, z: 0 };
    this.time = 0; // capture time of the last accepted sample (ms)
    this.lastRaw = null;
    this.suspect = null;
    this.rejected = 0; // count, for diagnostics
  }

  /**
   * Add a measurement.
   * @param {{x:number,y:number,z:number}} raw  cm
   * @param {number} timeMs  when the frame was captured (performance.now() clock)
   * @returns {{x:number,y:number,z:number}} the smoothed position
   */
  push(raw, timeMs) {
    if (this.lastRaw) {
      const dt = Math.max(0.001, (timeMs - this.lastRaw.time) / 1000);
      const jump = Math.hypot(raw.x - this.lastRaw.x, raw.y - this.lastRaw.y);
      const zJump = Math.abs(raw.z - this.lastRaw.z) / Math.max(1, this.lastRaw.z);
      const glitch = dt < 0.25 && (jump > MAX_HEAD_SPEED_CM_S * dt + GLITCH_SLACK_CM || zJump > MAX_DISTANCE_JUMP);
      if (glitch) {
        const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.3);
        const confirmed = this.suspect && distance(raw, this.suspect) < distance(raw, this.lastRaw);
        if (!confirmed) {
          this.suspect = { ...raw };
          this.rejected++;
          return this.value; // hold until the next frame says otherwise
        }
      }
    }
    this.suspect = null;
    this.lastRaw = { ...raw, time: timeMs };

    const previous = this.value;
    const previousTime = this.time;
    this.value = this.filter.filter(raw, timeMs);
    this.time = timeMs;

    const dt = (timeMs - previousTime) / 1000;
    const v = this.velocity;
    if (!previous || dt <= 0 || dt > 0.25) {
      v.x = v.y = v.z = 0;
    } else {
      const k = 1 - Math.exp(-dt / VELOCITY_SMOOTHING_S);
      v.x += ((this.value.x - previous.x) / dt - v.x) * k;
      v.y += ((this.value.y - previous.y) / dt - v.y) * k;
      v.z += ((this.value.z - previous.z) / dt - v.z) * k;
    }
    return this.value;
  }

  /**
   * Where the eye will be when a frame rendered at `nowMs` reaches the viewer.
   * @returns {{x:number,y:number,z:number}|null}
   */
  predict(nowMs) {
    return predictEye(this.value, this.velocity, this.time, nowMs, this.profile.maxLeadS);
  }
}

/**
 * Move a smoothed position forward along its velocity to `nowMs`.
 * Slow drift (noise) isn't extrapolated, and distance (z) never is.
 */
export function predictEye(value, velocity, timeMs, nowMs, maxLeadS) {
  if (!value) return null;
  const lead = Math.min(maxLeadS, Math.max(0, (nowMs - timeMs) / 1000 + DISPLAY_LATENCY_S));
  // Only extrapolate real movement: below ~1.5 cm/s it's noise, fully on by ~5 cm/s.
  const gate = smoothstep(1.5, 5, Math.hypot(velocity.x, velocity.y));
  return {
    x: value.x + velocity.x * lead * gate,
    y: value.y + velocity.y * lead * gate,
    z: value.z,
  };
}
