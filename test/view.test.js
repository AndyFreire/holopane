// HolopaneView with a simulated tracker and a minimal fake browser. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

// Just enough browser for HolopaneView: a MacBook-like screen with Chrome
// not maximized, like a typical laptop setup.
globalThis.window = {
  innerWidth: 1200, innerHeight: 760, outerWidth: 1220, outerHeight: 860, screenX: 200, screenY: 40,
  addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }),
};
globalThis.screen = { width: 1512, height: 982 };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Macintosh', maxTouchPoints: 0 }, configurable: true });

const { HolopaneView } = await import('../lib/HolopaneView.js');

// Pretend the camera is running and sees eyes at a fixed camera-relative position.
function simulate(view, eyeCm) {
  view.tracker.stream = {}; // "running"
  Object.assign(view.tracker.latest, {
    eyeCm: { ...eyeCm }, velocity: { x: 0, y: 0, z: 0 }, hasFace: true,
  });
}
function step(view, eyeCm, from, to) {
  let state;
  for (let t = from; t <= to; t += 16) {
    view.tracker.latest.eyeCm = { ...eyeCm };
    view.tracker.latest.sampleTime = t - 20;
    view.tracker.latest.lastSeen = t;
    state = view.update(1, 10000, t);
  }
  return state;
}

test('physically exact mode: eyes 7 cm above the camera are far above the window center', () => {
  const view = new HolopaneView({ headOn: false });
  simulate(view, { x: -3, y: 7, z: 55 });
  const s = step(view, { x: -3, y: 7, z: 55 }, 1000, 1500);
  assert.ok(s.eye.y > 15, `eye y ${s.eye.y.toFixed(1)} cm above the window center → looking down into the room`);
});

test('head-on mode: where you sit becomes straight on, and motion still maps 1:1', () => {
  const view = new HolopaneView({ depthResponse: 1 }); // headOn defaults to true
  simulate(view, { x: -3, y: 7, z: 55 });
  view.recenter();
  const settled = step(view, { x: -3, y: 7, z: 55 }, 1000, 3000);
  assert.ok(!view.calibrating, 'calibration finished');
  assert.ok(Math.abs(settled.eye.x) < 0.01 && Math.abs(settled.eye.y) < 0.01, 'straight on');
  assert.equal(settled.eye.z, 55, 'distance is untouched');
  const moved = step(view, { x: 2, y: 7, z: 55 }, 3016, 3600); // lean 5 cm to the right
  assert.ok(Math.abs(moved.eye.x - 5) < 0.01, `eye x ${moved.eye.x}`);
});

test('head-on mode responds during calibration (no frozen view)', () => {
  const view = new HolopaneView();
  simulate(view, { x: 0, y: 7, z: 55 });
  view.recenter();
  step(view, { x: 0, y: 7, z: 55 }, 1000, 1100);
  const s = step(view, { x: 4, y: 7, z: 55 }, 1116, 1600); // past the 400 ms ease-in, still calibrating
  assert.ok(view.calibrating);
  assert.ok(s.eye.x > 3.9, `eye x ${s.eye.x}`);
});

test('depthResponse damps leaning in, around the straight-on distance', () => {
  for (const [response, expected] of [[0, 55], [0.3, 49], [1, 35]]) {
    const view = new HolopaneView({ depthResponse: response });
    simulate(view, { x: 0, y: 0, z: 55 });
    view.recenter();
    step(view, { x: 0, y: 0, z: 55 }, 1000, 3000); // calibrate at 55 cm
    const leaned = step(view, { x: 0, y: 0, z: 35 }, 3016, 3600); // lean 20 cm closer
    assert.ok(Math.abs(leaned.eye.z - expected) < 0.01, `response ${response}: z ${leaned.eye.z}`);
  }
});
