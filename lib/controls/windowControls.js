// HolopaneControls: fly the window around your scene while head tracking keeps
// working inside it.
//
// Think of the screen as a pane of glass you can carry. Dragging orbits the
// pane around a target, zooming moves it forward and back (right through the
// scene if you keep going), and keys fly it. Meanwhile your head still moves
// the viewpoint behind the pane, so the depth effect never stops.
//
// How: the camera goes inside a "rig" (a THREE.Group) that is the glass.
// Holopane positions the camera relative to the rig (your eye relative to the
// glass); these controls move the rig through the world. Orbiting and touch
// panning come from Three's OrbitControls, driving an invisible stand-in camera
// that represents your eye at its usual distance from the screen; the glass is
// placed that far in front of it each frame. So orbiting walks your viewpoint
// around the target, even when the target sits right on the glass. Zoom and
// trackpad gestures are handled here.
//
//   Mouse:     drag orbit · right-drag or shift-drag pan · wheel zoom
//   Trackpad:  click-drag orbit · two-finger swipe pan · pinch zoom
//   Touch:     one finger orbit · two fingers pan + pinch zoom
//   Keys:      W/S or ↑/↓ forward/back · A/D or ←/→ strafe · Q/E down/up
//   Reset:     double-click / double-tap, or controls.reset()
//
// Anchoring. Whatever sits exactly at the glass stays put when you move your
// head; things behind it move with you, things in front move against you. Two
// modes decide where that anchor goes as you navigate:
//
//   'window' (default)  the glass is a window you carry: zoom flies it forward
//                       (right through the scene if you keep going). Right for
//                       rooms and scenes meant to be seen behind the glass.
//   'focus'             the glass stays on what you're looking at: zoom magnifies
//                       around it, and after a pan, zoom or flight the anchor
//                       moves to whatever is now in the middle of the screen
//                       (the scene is rescaled so the picture doesn't change).
//                       Right for objects and characters. Needs `focus`: the
//                       Object3D to look for things in.

import { Group, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const FLY_KEYS = {
  KeyW: [0, 0, -1], ArrowUp: [0, 0, -1],
  KeyS: [0, 0, 1], ArrowDown: [0, 0, 1],
  KeyA: [-1, 0, 0], ArrowLeft: [-1, 0, 0],
  KeyD: [1, 0, 0], ArrowRight: [1, 0, 0],
  KeyQ: [0, -1, 0], KeyE: [0, 1, 0],
};

// Zoom sensitivities, in "home distances" (from the resting eye to the orbit
// target at the start: about 60–80 cm on a laptop) per unit of input.
const ZOOM = {
  wheel: 0.0006, // per pixel of mouse-wheel scroll (one notch ≈ 100 px ≈ 4 cm on a laptop)
  trackpadPinch: 0.0025, // per pixel of a trackpad pinch (Chrome, Edge, Firefox report it as ctrl+wheel)
  gesture: 0.5, // per unit of log(scale): Safari's trackpad pinch, and touch pinch
};
const MIN_ORBIT = 0.25; // closest the orbit target can be, in home distances; zooming further carries it along
const MAX_DISTANCE = 40; // farthest you can zoom out, in home distances
const ZOOM_SMOOTHING_S = 0.09;
const FOCUS_ZOOM_GAIN = 2; // focus mode: a two-finger pinch magnifies 1:1 with your fingers' spread

export class HolopaneControls {
  /**
   * @param {import('../three.js').Holopane} holopane
   * @param {HTMLElement} element  receives drags, wheel and taps (usually the canvas)
   * @param {object} [options]
   * @param {Vector3} [options.target]    point to orbit around at the start (default 0, 0, -30)
   * @param {Vector3} [options.position]  where the window (glass) starts (default: the origin)
   * @param {number} [options.zoomSpeed=1]  multiplies all zoom sensitivities
   * @param {number} [options.flySpeed]    scene units per second for keys (default: distance to target / 2)
   * @param {boolean} [options.keys=true]  enable keyboard flying
   * @param {'window'|'focus'} [options.anchor='window']  see "Anchoring" above
   * @param {import('three').Object3D | (() => import('three').Object3D)} [options.focus]  what to anchor on in focus mode
   */
  constructor(
    holopane,
    element,
    { target = new Vector3(0, 0, -30), position, zoomSpeed = 1, flySpeed, keys = true, anchor = 'window', focus = null } = {},
  ) {
    this.holopane = holopane;
    this.element = element;
    this.zoomSpeed = zoomSpeed;
    this.flySpeed = flySpeed;
    this.pendingZoom = 0;
    this.resetAnimation = null;
    this.anchor = anchor;
    this.focus = focus;
    this.baseUnits = holopane.unitsPerCm ?? 1; // focus mode rescales the scene; this is the starting scale
    this.scaleAnimation = null;
    this.reanchorAt = null;
    this.dragging = false;
    this.raycaster = new Raycaster();

    // The rig is the window. The camera (your eye) lives inside it.
    this.rig = new Group();
    this.rig.name = 'HolopaneWindow';
    this.rig.add(holopane.camera);

    // Invisible stand-in camera for OrbitControls to drive.
    this.proxy = new PerspectiveCamera(20, 1, 0.01, 1e7);
    this.orbit = new OrbitControls(this.proxy, element);
    Object.assign(this.orbit, {
      enableDamping: true,
      dampingFactor: 0.08,
      rotateSpeed: 0.6,
      enableZoom: false, // zoom is handled below (fly-through, trackpad-aware)
      screenSpacePanning: true,
      minDistance: 0,
      maxDistance: Infinity,
    });
    this.orbit.addEventListener('start', () => {
      this.resetAnimation = null; // grabbing the view cancels a reset
      this.dragging = true;
    });
    this.orbit.addEventListener('end', () => {
      this.dragging = false;
      // Re-anchor after a pan (mouse or touch), not after orbiting: orbiting
      // already circles the current anchor.
      if ([2, 4, 5].includes(this.orbit.state)) this.#scheduleReanchor();
    });
    this.setHome(target, position);

    // ---- wheel: mouse wheel zooms; trackpad swipe pans; trackpad pinch zooms
    this.onWheel = (event) => {
      event.preventDefault(); // no page scroll, no browser zoom
      this.resetAnimation = null;
      const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 800 : 1; // lines/pages → pixels
      const dx = event.deltaX * unit;
      const dy = event.deltaY * unit;
      if (event.ctrlKey) this.zoom(-dy * ZOOM.trackpadPinch);
      else if (looksLikeMouseWheel(event) || event.altKey) this.zoom(-dy * ZOOM.wheel);
      else this.pan(dx, dy);
      this.#scheduleReanchor();
    };
    element.addEventListener('wheel', this.onWheel, { passive: false });

    // ---- Safari's trackpad pinch arrives as gesture events (desktop only;
    // on iPhone the touch pinch below handles it)
    this.gestureScale = 1;
    this.onGestureStart = (event) => {
      event.preventDefault();
      this.gestureScale = 1;
    };
    this.onGestureChange = (event) => {
      event.preventDefault();
      this.zoom(Math.log(event.scale / this.gestureScale) * ZOOM.gesture);
      this.gestureScale = event.scale;
      this.#scheduleReanchor();
    };
    if (!matchMedia('(pointer: coarse)').matches) {
      element.addEventListener('gesturestart', this.onGestureStart);
      element.addEventListener('gesturechange', this.onGestureChange);
    }

    // ---- touch pinch (two fingers); OrbitControls handles the two-finger pan
    this.touches = new Map();
    this.pinchDistance = null;
    this.onPointerDown = (event) => {
      if (event.pointerType !== 'touch') return;
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.pinchDistance = this.touches.size === 2 ? this.#touchSpread() : null;
    };
    this.onPointerMove = (event) => {
      if (!this.touches.has(event.pointerId)) return;
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.touches.size !== 2 || !this.pinchDistance) return;
      const spread = this.#touchSpread();
      this.zoom(Math.log(spread / this.pinchDistance) * ZOOM.gesture);
      this.pinchDistance = spread;
      this.#scheduleReanchor();
    };
    this.onPointerUp = (event) => {
      this.touches.delete(event.pointerId);
      this.pinchDistance = this.touches.size === 2 ? this.#touchSpread() : null;
    };
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerUp);

    // ---- double-click / double-tap: glide back to the starting view
    this.onDoubleClick = () => this.reset();
    element.addEventListener('dblclick', this.onDoubleClick);
    this.lastTap = 0;
    this.onTouchEnd = (event) => {
      if (event.touches.length) return;
      const now = performance.now();
      if (now - this.lastTap < 300) this.reset();
      this.lastTap = now;
    };
    element.addEventListener('touchend', this.onTouchEnd);

    // ---- keyboard flying
    this.pressed = new Set();
    if (keys) {
      this.onKeyDown = (event) => {
        if (event.target?.closest?.('input, select, textarea')) return;
        if (FLY_KEYS[event.code]) {
          this.pressed.add(event.code);
          this.resetAnimation = null;
          event.preventDefault();
        }
      };
      this.onKeyUp = (event) => {
        this.pressed.delete(event.code);
        if (!this.pressed.size) this.#scheduleReanchor();
      };
      this.onBlur = () => this.pressed.clear();
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.onBlur);
    }
  }

  /**
   * Set the starting view and jump there: the window (glass) at `position`
   * (default: the world origin) facing `target`, which is the orbit center.
   * The target may sit on the glass itself (e.g. a model anchored at the
   * screen); then pass `direction` for which way the window faces.
   */
  setHome(target, position = new Vector3(0, 0, 0), direction) {
    // Back to the starting scale; near/far clip planes follow it in focus mode.
    this.scaleAnimation = null;
    this.reanchorAt = null;
    this.holopane.unitsPerCm = this.baseUnits;
    this.clipPerUnit = { near: this.holopane.camera.near / this.baseUnits, far: this.holopane.camera.far / this.baseUnits };
    const facing = direction?.clone() ?? target.clone().sub(position);
    if (facing.lengthSq() < 1e-12) facing.set(0, 0, -1);
    facing.normalize();
    // The stand-in camera is your eye at rest, behind the glass.
    const eye = position.clone().addScaledVector(facing, -this.#eyeDistance());
    this.home = { target: target.clone(), position: eye };
    this.homeDistance = Math.max(1e-3, eye.distanceTo(target));
    this.resetAnimation = null;
    this.pendingZoom = 0;
    this.proxy.position.copy(this.home.position);
    this.orbit.target.copy(this.home.target);
    this.proxy.lookAt(this.orbit.target);
    this.#settle();
  }

  /**
   * Choose how the anchor behaves (see "Anchoring" above). Call before setHome().
   * @param {'window'|'focus'} anchor
   * @param {import('three').Object3D | (() => import('three').Object3D)} [focus]
   */
  setAnchor(anchor, focus = null) {
    this.anchor = anchor;
    this.focus = focus;
  }

  /** Glide back to the starting view. */
  reset(seconds = 0.6) {
    this.pendingZoom = 0;
    this.reanchorAt = null;
    if (this.holopane.unitsPerCm !== this.baseUnits) this.#animateScale(this.baseUnits, seconds);
    this.#settle(); // apply leftover momentum now, so nothing nudges the view after the glide
    this.resetAnimation = {
      from: { position: this.proxy.position.clone(), target: this.orbit.target.clone() },
      start: performance.now(),
      duration: seconds * 1000,
    };
  }

  /** Has the view been moved noticeably away from home? */
  get moved() {
    const tolerance = this.homeDistance * 0.01;
    if (Math.abs(this.holopane.unitsPerCm / this.baseUnits - 1) > 0.01) return true;
    return (
      this.proxy.position.distanceTo(this.home.position) > tolerance ||
      this.orbit.target.distanceTo(this.home.target) > tolerance
    );
  }

  /**
   * Zoom: move the window forward (positive) or back (negative).
   * @param {number} amount  in home distances; applied smoothly over a few frames
   */
  zoom(amount) {
    this.resetAnimation = null;
    this.pendingZoom += amount * this.zoomSpeed;
  }

  /** Pan by a screen-space drag of (dx, dy) pixels, like a trackpad swipe. */
  pan(dx, dy) {
    this.resetAnimation = null;
    const distance = this.proxy.position.distanceTo(this.orbit.target);
    const height = this.element.clientHeight || window.innerHeight;
    const perPixel = (2 * distance * Math.tan((this.proxy.fov * Math.PI) / 360)) / height;
    const offset = new Vector3(dx * perPixel, -dy * perPixel, 0).applyQuaternion(this.proxy.quaternion);
    this.proxy.position.add(offset);
    this.orbit.target.add(offset);
  }

  /** Call once per frame, before holopane.update(). */
  update(dt = 1 / 60) {
    dt = Math.min(dt, 0.1);

    // Give the stand-in eye the window's field of view, so panning moves the
    // scene as fast as your fingers.
    const win = this.holopane.window;
    if (win) {
      this.proxy.fov = (2 * Math.atan(win.heightCm / 2 / this.holopane.restDistanceCm) * 180) / Math.PI;
      this.proxy.aspect = win.widthCm / win.heightCm;
      this.proxy.updateProjectionMatrix();
    }

    this.#stepScale();

    if (this.resetAnimation) {
      const a = this.resetAnimation;
      const t = Math.min(1, (performance.now() - a.start) / a.duration);
      const ease = t * t * (3 - 2 * t);
      this.proxy.position.lerpVectors(a.from.position, this.home.position, ease);
      this.orbit.target.lerpVectors(a.from.target, this.home.target, ease);
      this.proxy.lookAt(this.orbit.target);
      if (t >= 1) this.resetAnimation = null;
      this.#syncRig();
      return;
    }

    if (this.pendingZoom) {
      const step = this.pendingZoom * (1 - Math.exp(-dt / ZOOM_SMOOTHING_S));
      this.pendingZoom = Math.abs(this.pendingZoom - step) < 1e-5 ? 0 : this.pendingZoom - step;
      this.#dolly(step);
    }
    if (this.pressed.size) this.#fly(dt);

    this.orbit.update();
    if (
      this.reanchorAt !== null &&
      performance.now() >= this.reanchorAt &&
      !this.dragging &&
      !this.pendingZoom &&
      !this.pressed.size
    ) {
      this.reanchorAt = null;
      this.#reanchor();
    }
    this.#syncRig();
  }

  #scheduleReanchor() {
    if (this.anchor === 'focus') this.reanchorAt = performance.now() + 250;
  }

  // Focus mode: put the anchor (the glass) on whatever is in the middle of the
  // screen. Moving the glass to that depth while scaling the scene by the same
  // ratio leaves the picture unchanged; only the pivot for head movement moves.
  #reanchor() {
    const root = typeof this.focus === 'function' ? this.focus() : this.focus;
    if (!root) return;
    // Animated characters cache their bounds from one pose; refresh them so
    // the ray finds them where they are now.
    root.traverse((node) => {
      if (node.isSkinnedMesh) node.boundingSphere = node.boundingBox = null;
    });
    const eyeDistance = this.#eyeDistance();
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.proxy.quaternion);
    this.raycaster.set(this.proxy.position, forward);
    this.raycaster.near = eyeDistance * 0.2;
    this.raycaster.far = Infinity;
    const hit = this.raycaster.intersectObject(root, true)[0];
    if (!hit) return; // nothing in the middle: keep the current anchor
    this.orbit.target.copy(hit.point); // orbit around it too (same direction, so the view doesn't turn)
    this.#animateScale(this.holopane.unitsPerCm * (hit.distance / eyeDistance));
  }

  #animateScale(to, seconds = 0.35) {
    this.scaleAnimation = { from: this.holopane.unitsPerCm, to, start: performance.now(), duration: seconds * 1000 };
  }

  #stepScale() {
    const a = this.scaleAnimation;
    if (!a) return;
    const t = Math.min(1, (performance.now() - a.start) / a.duration);
    const ease = t * t * (3 - 2 * t);
    this.#setScale(a.from * Math.pow(a.to / a.from, ease));
    if (t >= 1) this.scaleAnimation = null;
  }

  // Scene units per physical cm. Clip planes scale with it so nothing near the
  // eye gets cut off when zoomed in.
  #setScale(units) {
    this.holopane.unitsPerCm = units;
    this.holopane.camera.near = this.clipPerUnit.near * units;
    this.holopane.camera.far = this.clipPerUnit.far * units;
  }

  // Move along the view direction. Speed grows with distance when far away;
  // up close it stays steady, and the orbit target is pushed ahead so you can
  // keep going right through the scene instead of stalling at its center.
  #dolly(amount) {
    const forward = this.orbit.target.clone().sub(this.proxy.position);
    const distance = forward.length();
    if (distance < 1e-9) return;
    forward.divideScalar(distance);
    if (this.anchor === 'focus') {
      // Magnify around the anchor: move the eye toward it and shrink the scale
      // by the same ratio, so the anchor stays on the glass.
      const units = this.holopane.unitsPerCm;
      const next = Math.min(this.baseUnits * 200, Math.max(this.baseUnits / 200, units * Math.exp(-amount * FOCUS_ZOOM_GAIN)));
      const ratio = next / units;
      this.scaleAnimation = null;
      this.proxy.position.copy(this.orbit.target).addScaledVector(forward, -distance * ratio);
      this.#setScale(next);
      return;
    }
    let step = amount * Math.max(distance, this.homeDistance * 0.5);
    if (step < 0) step = Math.max(step, distance - this.homeDistance * MAX_DISTANCE); // zoom-out limit
    this.proxy.position.addScaledVector(forward, step);
    const minimum = this.homeDistance * MIN_ORBIT;
    const left = distance - step;
    if (left < minimum) this.orbit.target.addScaledVector(forward, minimum - left);
  }

  #fly(dt) {
    const move = new Vector3();
    for (const code of this.pressed) move.add(new Vector3(...FLY_KEYS[code]));
    if (!move.lengthSq()) return;
    const speed = this.flySpeed ?? Math.max(this.proxy.position.distanceTo(this.orbit.target), this.homeDistance * 0.5) / 2;
    move.normalize().multiplyScalar(speed * dt).applyQuaternion(this.proxy.quaternion);
    this.proxy.position.add(move);
    this.orbit.target.add(move);
  }

  #touchSpread() {
    const [a, b] = [...this.touches.values()];
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  }

  // Apply any pending orbit momentum immediately.
  #settle() {
    const damping = this.orbit.enableDamping;
    this.orbit.enableDamping = false;
    this.orbit.update();
    this.orbit.enableDamping = damping;
    this.#syncRig();
  }

  // The glass sits the viewer's usual eye distance in front of the stand-in eye.
  #syncRig() {
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.proxy.quaternion);
    this.rig.position.copy(this.proxy.position).addScaledVector(forward, this.#eyeDistance());
    this.rig.quaternion.copy(this.proxy.quaternion);
  }

  // Usual eye-to-screen distance, in scene units.
  #eyeDistance() {
    return this.holopane.restDistanceCm * (this.holopane.unitsPerCm ?? 1);
  }

  dispose() {
    this.orbit.dispose();
    const el = this.element;
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('gesturestart', this.onGestureStart);
    el.removeEventListener('gesturechange', this.onGestureChange);
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointercancel', this.onPointerUp);
    el.removeEventListener('dblclick', this.onDoubleClick);
    el.removeEventListener('touchend', this.onTouchEnd);
    if (this.onKeyDown) {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
    }
  }
}

// Trackpads send small, often fractional, two-axis deltas; classic mouse
// wheels send larger whole-number vertical steps. Hold Option/Alt while
// scrolling to force zoom.
function looksLikeMouseWheel(event) {
  if (event.deltaMode !== 0) return true;
  return event.deltaX === 0 && Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 40;
}
