// Eye measurements from landmarks. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { measureEyes, estimateEyePosition, EYE_LANDMARKS } from '../lib/tracking/eyeGeometry.js';

const W = 640;
const H = 480;

// A synthetic face: only the four eye corners matter.
function face({ cx = 0.5, cy = 0.5, spacing = 0.1, dz = 0 }) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const half = 0.015;
  const r = cx - spacing / 2;
  const l = cx + spacing / 2;
  lm[EYE_LANDMARKS.rightOuter] = { x: r - half, y: cy, z: -dz / 2 };
  lm[EYE_LANDMARKS.rightInner] = { x: r + half, y: cy, z: -dz / 2 };
  lm[EYE_LANDMARKS.leftInner] = { x: l - half, y: cy, z: dz / 2 };
  lm[EYE_LANDMARKS.leftOuter] = { x: l + half, y: cy, z: dz / 2 };
  return lm;
}

test('distance follows the pinhole model', () => {
  const eyes = measureEyes(face({}), W, H);
  assert.ok(Math.abs(eyes.spacing2d - 64) < 1e-9);
  const pos = estimateEyePosition(eyes, W, H, { fovDegrees: 65 });
  assert.ok(Math.abs(pos.z - 494.6) < 0.5, `z = ${pos.z}`); // 502.4 px focal × 63 mm / 64 px
  assert.ok(Math.abs(pos.x) < 1e-9 && Math.abs(pos.y) < 1e-9);
});

test('moving right and up gives +x and +y (raw camera image is not mirrored)', () => {
  assert.ok(estimateEyePosition(measureEyes(face({ cx: 0.4 }), W, H), W, H).x > 0);
  assert.ok(estimateEyePosition(measureEyes(face({ cy: 0.4 }), W, H), W, H).y > 0);
});

test('half the eye spacing means twice the distance', () => {
  const near = estimateEyePosition(measureEyes(face({ spacing: 0.1 }), W, H), W, H).z;
  const far = estimateEyePosition(measureEyes(face({ spacing: 0.05 }), W, H), W, H).z;
  assert.ok(Math.abs(far / near - 2) < 1e-9);
});

test('turning the head 30° does not read as moving away', () => {
  const a = Math.PI / 6;
  const eyes = measureEyes(face({ spacing: 0.1 * Math.cos(a), dz: 0.1 * Math.sin(a) }), W, H);
  const flat = estimateEyePosition(eyes, W, H, { correctForYaw: false }).z;
  const corrected = estimateEyePosition(eyes, W, H).z;
  assert.ok(flat > 494.6 * 1.14, 'uncorrected estimate is ~15% too far');
  assert.ok(Math.abs(corrected - 494.6) < 0.5, `corrected z = ${corrected}`);
  assert.ok(Math.abs(Math.abs(eyes.yawDegrees) - 30) < 1e-6);
});
