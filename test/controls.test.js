// Drag-to-spin and head-motion prediction. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Turntable } from '../lib/controls/turntable.js';
import { HeadTracker } from '../lib/tracking/headTracker.js';

function fakeElement() {
  const handlers = {};
  return {
    style: {},
    addEventListener: (type, fn) => (handlers[type] = fn),
    removeEventListener: () => {},
    setPointerCapture: () => {},
    fire: (type, e) => handlers[type]({ pointerType: 'mouse', button: 0, pointerId: 1, ...e }),
  };
}

test('Turntable: dragging right spins, vertical drag tips (clamped), a flick keeps going', () => {
  const el = fakeElement();
  const spin = new Turntable(el, { speed: 0.01, maxPitch: 1, autoSpin: 0 });
  el.fire('pointerdown', { clientX: 0, clientY: 0, timeStamp: 0 });
  for (let i = 1; i <= 10; i++) el.fire('pointermove', { clientX: i * 10, clientY: i * 30, timeStamp: i * 16 });
  assert.ok(Math.abs(spin.yaw - 1) < 1e-9, `yaw ${spin.yaw}`); // 100 px × 0.01
  assert.equal(spin.pitch, 1); // 300 px would be 3 rad; clamped to 1
  el.fire('pointerup', { clientX: 100, clientY: 300, timeStamp: 170 });
  const before = spin.yaw;
  spin.update(0.1);
  assert.ok(spin.yaw > before, 'momentum after a flick');
  assert.equal(el.style.touchAction, 'none');
});

test('Turntable: idle spin resumes after a pause', () => {
  const spin = new Turntable(fakeElement(), { autoSpin: 1, resumeAfter: 0.5 });
  for (let i = 0; i < 60; i++) spin.update(1 / 30); // 2 seconds
  assert.ok(spin.yaw > 0.3, `yaw ${spin.yaw}`);
});

test('HeadTracker.predict: extrapolates real movement, never distance, not when the face is lost', () => {
  const tracker = new HeadTracker({ wasmPath: '', modelPath: '', steadiness: 0.5 });
  Object.assign(tracker.latest, {
    eyeCm: { x: 1, y: 2, z: 50 },
    velocity: { x: 20, y: 0, z: 30 }, // moving right at 20 cm/s (and "closer" at 30 cm/s)
    sampleTime: 1000,
    lastSeen: 1020,
  });
  const maxLead = tracker.smoother.profile.maxLeadS;
  const p = tracker.predict(1040); // 40 ms after capture + ~8 ms display, capped
  assert.ok(Math.abs(p.x - (1 + 20 * Math.min(0.048, maxLead))) < 1e-9, `x ${p.x}`);
  assert.equal(p.y, 2);
  assert.equal(p.z, 50, 'distance is never extrapolated');
  assert.ok(tracker.predict(1500).x === 1, 'no extrapolation once the face is gone');
  tracker.latest.velocity = { x: 0.5, y: 0, z: 0 }; // slow drift = noise
  assert.equal(tracker.predict(1040).x, 1, 'noise-level drift is not extrapolated');
});
