// Off-axis ("window") projection, engine-agnostic.
//
// This is Robert Kooima's "Generalized Perspective Projection" (2008),
// specialized to a screen that lies flat in the z = 0 plane, which is
// always true when coordinates are measured relative to the screen.
//
// Coordinates, in centimeters:
//   origin = center of the window (the canvas) on the physical screen
//   +x right, +y up, +z out of the screen toward the viewer
//
// The viewer's camera sits at the eye, looks straight down -z (no rotation),
// and uses an asymmetric frustum whose edges pass through the window's edges.

/**
 * @param {{x:number,y:number,z:number}} eye  eye position (z > 0, in front of the screen)
 * @param {number} width   window width, same units as eye
 * @param {number} height  window height, same units as eye
 * @param {number} [near=1]
 * @param {number} [far=10000]
 * @returns {{
 *   left:number, right:number, bottom:number, top:number, near:number, far:number,
 *   eye:{x:number,y:number,z:number},
 *   projectionMatrix: Float32Array,   // column-major, OpenGL/WebGL clip space (depth -1..1)
 *   viewMatrix: Float32Array          // column-major, a translation by -eye
 * }}
 */
export function offAxisFrustum(eye, width, height, near = 1, far = 10000) {
  const ez = Math.max(eye.z, near * 1.01); // the eye must stay in front of the near plane
  const scale = near / ez;
  const left = (-width / 2 - eye.x) * scale;
  const right = (width / 2 - eye.x) * scale;
  const bottom = (-height / 2 - eye.y) * scale;
  const top = (height / 2 - eye.y) * scale;

  // Same layout as glFrustum, column-major.
  const p = new Float32Array(16);
  p[0] = (2 * near) / (right - left);
  p[5] = (2 * near) / (top - bottom);
  p[8] = (right + left) / (right - left);
  p[9] = (top + bottom) / (top - bottom);
  p[10] = -(far + near) / (far - near);
  p[11] = -1;
  p[14] = (-2 * far * near) / (far - near);

  const v = new Float32Array(16);
  v[0] = v[5] = v[10] = v[15] = 1;
  v[12] = -eye.x;
  v[13] = -eye.y;
  v[14] = -ez;

  return { left, right, bottom, top, near, far, eye: { x: eye.x, y: eye.y, z: ez }, projectionMatrix: p, viewMatrix: v };
}
