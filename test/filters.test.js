// Smoothing and tilt math. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { OneEuroFilter } from '../lib/filters/oneEuro.js';
import { tiltToEye } from '../lib/fallback/tilt.js';

function noise(seed = 7) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2; // ±0.1 cm
}

test('One Euro: cuts jitter when still, stays close when moving fast', () => {
  const rand = noise();
  const filter = new OneEuroFilter({ minCutoff: 1, beta: 0.4 });
  const raw = [];
  const out = [];
  for (let i = 0; i < 90; i++) {
    const v = rand();
    raw.push(v);
    out.push(filter.filter(v, i * 33.3));
  }
  const spread = (a) => Math.max(...a.slice(30)) - Math.min(...a.slice(30));
  assert.ok(spread(out) < spread(raw) * 0.5, `jitter ${spread(raw).toFixed(2)} → ${spread(out).toFixed(2)} cm`);

  let t = 90 * 33.3;
  let v = 0;
  let lag = 0;
  for (let i = 0; i < 15; i++) {
    v += 40 * 0.0333; // a fast head move: 40 cm/s
    t += 33.3;
    lag = v - filter.filter(v, t);
  }
  assert.ok(lag < 1, `lags ${lag.toFixed(2)} cm behind at 40 cm/s`);
});

test('tilt: right edge away → eye to the left; top toward you → eye above', () => {
  const d = 35;
  const roll = tiltToEye(0, 0.3, d, 0);
  assert.ok(roll.x < 0 && Math.abs(roll.y) < 1e-9);
  const pitch = tiltToEye(0.3, 0, d, 0);
  assert.ok(pitch.y > 0 && Math.abs(pitch.x) < 1e-9);
  const still = tiltToEye(0, 0, d, 0);
  assert.deepEqual([still.x, still.y, still.z], [-0, 0, d]);
});

test('tilt: landscape orientations rotate the offset with the screen', () => {
  const portrait = tiltToEye(0.2, 0.3, 35, 0);
  for (const angle of [90, 180, 270]) {
    const turned = tiltToEye(0.2, 0.3, 35, angle);
    assert.ok(Math.abs(Math.hypot(turned.x, turned.y) - Math.hypot(portrait.x, portrait.y)) < 1e-9);
  }
  assert.ok(Math.abs(tiltToEye(0, 0.3, 35, 90).y - tiltToEye(0, 0.3, 35, 0).x) < 1e-9);
});
