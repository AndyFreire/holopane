// The window projection. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { frameCorners } from 'three/addons/utils/CameraUtils.js';
import { offAxisFrustum } from '../lib/projection/frustum.js';

const W = 30;
const H = 19;
const EYES = [
  { x: 0, y: 0, z: 55 },
  { x: 12, y: -6, z: 40 },
  { x: -25, y: 15, z: 80 },
  { x: 3, y: 30, z: 25 },
];

// Project a world point with our frustum's matrices (WebGL clip space → NDC).
function project(f, [x, y, z]) {
  const p = new Matrix4().fromArray(f.projectionMatrix);
  const v = new Matrix4().fromArray(f.viewMatrix);
  return new Vector3(x, y, z).applyMatrix4(v).applyMatrix4(p);
}

test('screen corners land on the image corners from any eye position (the "window" property)', () => {
  for (const eye of EYES) {
    const f = offAxisFrustum(eye, W, H, 0.5, 5000);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = project(f, [(sx * W) / 2, (sy * H) / 2, 0]);
      assert.ok(Math.abs(p.x - sx) < 1e-5 && Math.abs(p.y - sy) < 1e-5, `eye ${JSON.stringify(eye)}`);
    }
  }
});

test('points on the glass never move; behind moves with the eye, in front moves against it', () => {
  const at = (eye, point) => project(offAxisFrustum(eye, W, H), point);
  const center = { x: 0, y: 0, z: 55 };
  const right = { x: 10, y: 0, z: 55 };
  assert.ok(Math.abs(at(center, [5, 3, 0]).x - at(right, [5, 3, 0]).x) < 1e-6);
  assert.ok(at(right, [0, 0, -30]).x > at(center, [0, 0, -30]).x);
  assert.ok(at(right, [0, 0, 10]).x < at(center, [0, 0, 10]).x);
});

test("matches Three.js's own Kooima implementation (CameraUtils.frameCorners)", () => {
  for (const eye of EYES) {
    const f = offAxisFrustum(eye, W, H, 0.5, 5000);
    const camera = new PerspectiveCamera(50, 1, 0.5, 5000);
    camera.position.set(eye.x, eye.y, eye.z);
    frameCorners(camera, new Vector3(-W / 2, -H / 2, 0), new Vector3(W / 2, -H / 2, 0), new Vector3(-W / 2, H / 2, 0));
    camera.projectionMatrix.elements.forEach((value, i) => {
      assert.ok(Math.abs(value - f.projectionMatrix[i]) < 1e-4, `element ${i}: ${value} vs ${f.projectionMatrix[i]}`);
    });
  }
});
