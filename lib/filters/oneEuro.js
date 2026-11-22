// One Euro filter: Casiez, Roussel & Vogel, "1€ Filter: A Simple Speed-based
// Low-pass Filter for Noisy Input in Interactive Systems" (CHI 2012).
//
// The idea in one line: smooth heavily when the signal is still (kills
// jitter), smooth lightly when it moves fast (kills lag).
//
//   minCutoff (Hz): smoothing at rest. Lower = steadier, but laggier.
//   beta:           how quickly smoothing relaxes as speed rises.
//                   Higher = more responsive during fast moves.
//   dCutoff (Hz):   smoothing of the speed estimate itself. Rarely changed.

function smoothingFactor(cutoffHz, dtSeconds) {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSeconds);
}

export class OneEuroFilter {
  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset() {
    this.value = null;
    this.speed = 0;
    this.lastTime = null;
  }

  /** @param {number} value  @param {number} timeMs  @returns {number} smoothed value */
  filter(value, timeMs) {
    if (this.value === null) {
      this.value = value;
      this.lastTime = timeMs;
      return value;
    }
    const dt = Math.max(0.001, (timeMs - this.lastTime) / 1000);
    this.lastTime = timeMs;

    const rawSpeed = (value - this.value) / dt;
    this.speed += smoothingFactor(this.dCutoff, dt) * (rawSpeed - this.speed);

    const cutoff = this.minCutoff + this.beta * Math.abs(this.speed);
    this.value += smoothingFactor(cutoff, dt) * (value - this.value);
    return this.value;
  }
}

/** Three independent One Euro filters for an {x, y, z} point. */
export class OneEuroFilter3 {
  constructor(xyOptions, zOptions = xyOptions) {
    this.x = new OneEuroFilter(xyOptions);
    this.y = new OneEuroFilter(xyOptions);
    this.z = new OneEuroFilter(zOptions);
  }

  reset() {
    this.x.reset();
    this.y.reset();
    this.z.reset();
  }

  filter(point, timeMs) {
    return {
      x: this.x.filter(point.x, timeMs),
      y: this.y.filter(point.y, timeMs),
      z: this.z.filter(point.z, timeMs),
    };
  }
}
