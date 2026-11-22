// Tilt fallback for phones and tablets: when the camera isn't available
// (permission denied, in-app browsers like LinkedIn's), tilting the device
// moves the virtual eye. Physically this is the right model: if your head
// stays still and the phone rotates, your eye moves relative to the screen.
//
// Whatever angle you naturally hold the phone at slowly becomes "straight on",
// so it works sitting, standing or lying down.

const DEG = Math.PI / 180;
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

export class TiltFallback {
  /** True on touch devices that expose orientation events. */
  static get supported() {
    return (
      typeof window !== 'undefined' &&
      'DeviceOrientationEvent' in window &&
      window.matchMedia?.('(pointer: coarse)').matches === true
    );
  }

  constructor({ maxAngleDegrees = 35, recenterSeconds = 6 } = {}) {
    this.maxAngle = maxAngleDegrees * DEG;
    this.recenterSeconds = recenterSeconds;
    this.enabled = false;
    this.reading = null; // latest { beta, gamma } in degrees
    this.neutral = null; // the angle treated as "straight on"
    this.lastEventAt = 0;
    this.lastEyeAt = 0;
    this.onOrientation = (event) => {
      if (event.beta == null || event.gamma == null) return;
      this.reading = { beta: event.beta, gamma: event.gamma };
      this.neutral ??= { ...this.reading };
      this.lastEventAt = performance.now();
    };
  }

  /**
   * Start listening. On iPhone/iPad this shows a permission prompt, so it must
   * be called from a tap or click handler.
   * @returns {Promise<boolean>} whether tilt is now enabled
   */
  async enable() {
    if (!TiltFallback.supported) return false;
    const DOE = window.DeviceOrientationEvent;
    if (typeof DOE.requestPermission === 'function') {
      try {
        if ((await DOE.requestPermission()) !== 'granted') return false;
      } catch {
        return false;
      }
    }
    window.addEventListener('deviceorientation', this.onOrientation);
    this.enabled = true;
    return true;
  }

  disable() {
    window.removeEventListener('deviceorientation', this.onOrientation);
    this.enabled = false;
  }

  /** Has the device reported its orientation recently? */
  active(now = performance.now()) {
    return this.enabled && this.reading !== null && now - this.lastEventAt < 1000;
  }

  /** Virtual eye position (cm, screen coordinates) for a viewer at distanceCm. */
  eye(distanceCm, now = performance.now()) {
    const dt = this.lastEyeAt ? Math.min(0.2, (now - this.lastEyeAt) / 1000) : 0;
    this.lastEyeAt = now;

    // Let the neutral angle drift toward the current one.
    const drift = 1 - Math.exp(-dt / this.recenterSeconds);
    this.neutral.beta += (this.reading.beta - this.neutral.beta) * drift;
    this.neutral.gamma += (this.reading.gamma - this.neutral.gamma) * drift;

    const pitch = clamp((this.reading.beta - this.neutral.beta) * DEG, this.maxAngle);
    const roll = clamp((this.reading.gamma - this.neutral.gamma) * DEG, this.maxAngle);
    return tiltToEye(pitch, roll, distanceCm, screenAngle());
  }
}

/**
 * Where a fixed eye ends up, relative to a device that has rotated.
 * In the device's own frame (portrait): rolling the right edge away from you
 * (positive gamma) puts your eye to the left; tipping the top edge toward you
 * (positive beta) puts your eye above. Then rotate into the current screen
 * orientation.
 * @param {number} pitch  change in beta, radians
 * @param {number} roll   change in gamma, radians
 * @param {number} distance
 * @param {number} angle  screen orientation angle: 0, 90, 180 or 270
 */
export function tiltToEye(pitch, roll, distance, angle) {
  const dx = -distance * Math.sin(roll);
  const dy = distance * Math.sin(pitch);
  const z = distance * Math.cos(roll) * Math.cos(pitch);
  switch (angle) {
    case 90: // device turned counter-clockwise: its top is on the left
      return { x: -dy, y: dx, z };
    case 180:
      return { x: -dx, y: -dy, z };
    case 270: // device turned clockwise: its top is on the right
      return { x: dy, y: -dx, z };
    default:
      return { x: dx, y: dy, z };
  }
}

function screenAngle() {
  const raw = screen.orientation?.angle ?? (typeof window.orientation === 'number' ? window.orientation : 0);
  return ((Math.round(raw / 90) * 90) % 360 + 360) % 360;
}
