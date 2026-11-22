// Pointer fallback: when there's no camera (or no face), hovering the mouse
// moves a virtual eye, so the effect still does something. Moving the mouse
// right moves the eye right.
//
// Only plain hover counts: dragging (mouse button held, or a finger on a touch
// screen) is left free for other controls, such as spinning the model with
// Turntable.

export class PointerFallback {
  constructor() {
    this.x = 0; // -1..1 across the viewport
    this.y = 0; // -1..1, +1 at the top
    this.moved = false;
    this.onMove = (event) => {
      if (event.pointerType === 'touch' || event.buttons !== 0) return;
      this.x = (event.clientX / window.innerWidth) * 2 - 1;
      this.y = -((event.clientY / window.innerHeight) * 2 - 1);
      this.moved = true;
    };
    window.addEventListener('pointermove', this.onMove, { passive: true });
  }

  get active() {
    return this.moved;
  }

  /** Virtual eye position for a window of widthCm × heightCm. */
  eye(widthCm, heightCm, distanceCm, reach = 0.6) {
    return { x: this.x * widthCm * reach, y: this.y * heightCm * reach, z: distanceCm };
  }

  dispose() {
    window.removeEventListener('pointermove', this.onMove);
  }
}
