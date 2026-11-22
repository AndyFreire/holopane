// Glitch rejection and smoothing for head tracking. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { EyeSmoother, steadinessProfile } from '../lib/filters/eyeSmoother.js';

const still = (smoother, from, to, x = 0) => {
  for (let i = from; i < to; i++) smoother.push({ x, y: 0, z: 55 }, i * 33.3);
};

test('a one-frame glitch is ignored', () => {
  const s = new EyeSmoother();
  still(s, 0, 30);
  const before = s.value.x;
  s.push({ x: 7, y: 0, z: 55 }, 30 * 33.3); // a 7 cm jump in 1/30 s: a blink or a hand, not a head
  assert.equal(s.value.x, before, 'held');
  still(s, 31, 40); // next frames snap back
  assert.ok(Math.abs(s.value.x) < 0.01, `x ${s.value.x}`);
  assert.equal(s.rejected, 1);
});

test('a distance glitch is ignored', () => {
  const s = new EyeSmoother();
  still(s, 0, 30);
  s.push({ x: 0, y: 0, z: 70 }, 30 * 33.3); // eyes suddenly "27% farther"
  assert.ok(Math.abs(s.value.z - 55) < 0.01);
});

test('a real, very fast move is followed (two frames agree)', () => {
  const s = new EyeSmoother();
  still(s, 0, 30);
  let x = 0;
  for (let i = 30; i < 40; i++) {
    x += 200 / 30; // 200 cm/s, faster than the glitch threshold
    s.push({ x, y: 0, z: 55 }, i * 33.3);
  }
  still(s, 40, 70, x);
  assert.ok(Math.abs(s.value.x - x) < 0.1, `ended at ${s.value.x}, expected ${x}`);
});

test('steadiness trades smoothing for responsiveness', () => {
  const calm = steadinessProfile(1);
  const quick = steadinessProfile(0);
  assert.ok(calm.xy.minCutoff < quick.xy.minCutoff && calm.outputTauS > quick.outputTauS);
  const s = new EyeSmoother({ steadiness: 0.2 });
  s.steadiness = 0.9; // live change
  assert.equal(s.filter.x.minCutoff, steadinessProfile(0.9).xy.minCutoff);
});
