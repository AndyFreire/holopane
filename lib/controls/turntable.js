// Turntable: click-and-drag (or touch-and-drag) to spin an object, with a
// little momentum, like a product viewer.
//
// Why rotate the object and not the camera? With head-coupled perspective the
// camera belongs to the viewer's eyes. Orbiting it would break the window
// illusion, so instead you turn what's behind the glass.
//
// Engine-agnostic: it only produces two angles. In Three.js:
//   const spin = new Turntable(renderer.domElement);
//   // each frame:
//   spin.update(deltaSeconds);
//   model.rotation.set(spin.pitch, spin.yaw, 0);

const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));

export class Turntable {
  /**
   * @param {HTMLElement} element  where drags are captured (usually the canvas)
   * @param {object} [options]
   * @param {number} [options.speed=0.008]       radians per pixel dragged
   * @param {number} [options.friction=3]        how quickly a flick slows down (per second)
   * @param {number} [options.maxPitch=1.1]      how far it can tip forward/back (radians)
   * @param {number} [options.autoSpin=0.5]      idle spin speed (radians/second), 0 to disable
   * @param {number} [options.resumeAfter=3]     seconds after a drag before idle spin and level-out resume
   */
  constructor(element, { speed = 0.008, friction = 3, maxPitch = 1.1, autoSpin = 0.5, resumeAfter = 3 } = {}) {
    Object.assign(this, { element, speed, friction, maxPitch, autoSpin, resumeAfter });
    this.yaw = 0;
    this.pitch = 0;
    this.velocity = { yaw: 0, pitch: 0 };
    this.dragging = false;
    this.pointerId = null;
    this.last = null;
    this.idleFor = Infinity; // seconds since the last drag ended

    element.style.touchAction = 'none'; // keep the browser from scrolling or zooming during a drag
    element.style.cursor = 'grab';

    this.onDown = (event) => {
      if (this.dragging || (event.pointerType === 'mouse' && event.button !== 0)) return;
      this.dragging = true;
      this.pointerId = event.pointerId;
      this.last = { x: event.clientX, y: event.clientY, t: event.timeStamp };
      this.velocity.yaw = this.velocity.pitch = 0;
      element.setPointerCapture?.(event.pointerId);
      element.style.cursor = 'grabbing';
    };
    this.onMove = (event) => {
      if (!this.dragging || event.pointerId !== this.pointerId) return;
      const dx = event.clientX - this.last.x;
      const dy = event.clientY - this.last.y;
      const dt = Math.max(0.001, (event.timeStamp - this.last.t) / 1000);
      this.last = { x: event.clientX, y: event.clientY, t: event.timeStamp };
      this.yaw += dx * this.speed;
      this.pitch = clamp(this.pitch + dy * this.speed, this.maxPitch);
      // remember how fast it was moving, for momentum after release
      const k = Math.min(1, dt / 0.05);
      this.velocity.yaw += ((dx * this.speed) / dt - this.velocity.yaw) * k;
      this.velocity.pitch += ((dy * this.speed) / dt - this.velocity.pitch) * k;
    };
    this.onUp = (event) => {
      if (event.pointerId !== this.pointerId) return;
      this.dragging = false;
      this.pointerId = null;
      this.idleFor = 0;
      element.style.cursor = 'grab';
      // a pause before letting go means no flick
      if (event.timeStamp - this.last.t > 80) this.velocity.yaw = this.velocity.pitch = 0;
    };

    element.addEventListener('pointerdown', this.onDown);
    element.addEventListener('pointermove', this.onMove);
    element.addEventListener('pointerup', this.onUp);
    element.addEventListener('pointercancel', this.onUp);
  }

  /** Advance momentum and idle spin. Call once per frame. */
  update(dt) {
    if (this.dragging) return this;
    dt = Math.min(dt, 0.1);
    this.idleFor += dt;

    // momentum from a flick
    this.yaw += this.velocity.yaw * dt;
    this.pitch = clamp(this.pitch + this.velocity.pitch * dt, this.maxPitch);
    const decay = Math.exp(-this.friction * dt);
    this.velocity.yaw *= decay;
    this.velocity.pitch *= decay;

    // after a while, ease back to level and start spinning gently again
    if (this.idleFor > this.resumeAfter) {
      const ease = Math.min(1, (this.idleFor - this.resumeAfter) / 2);
      this.pitch *= Math.exp(-1.5 * dt);
      this.yaw += this.autoSpin * ease * dt;
    }
    return this;
  }

  dispose() {
    this.element.removeEventListener('pointerdown', this.onDown);
    this.element.removeEventListener('pointermove', this.onMove);
    this.element.removeEventListener('pointerup', this.onUp);
    this.element.removeEventListener('pointercancel', this.onUp);
  }
}
