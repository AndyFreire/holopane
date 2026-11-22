// Holopane for Three.js: turns a PerspectiveCamera into a window.
//
//   import { Holopane } from 'holopane/three';
//   const holopane = new Holopane({ camera, element: renderer.domElement });
//   button.onclick = () => holopane.start();          // asks for the camera
//   renderer.setAnimationLoop(() => {
//     holopane.update();                               // moves + reprojects the camera
//     renderer.render(scene, camera);
//   });
//
// Scene layout: the screen is the plane z = 0, centered on the origin.
// Build things at z < 0 to put them behind the glass, z > 0 to float them in
// front. By default 1 scene unit = 1 cm; set unitsPerCm for other scales
// (e.g. 0.01 for a scene modeled in meters). To place the window somewhere
// else in your world, put the camera inside a Group and move the Group.

import { HolopaneView } from './HolopaneView.js';

export class Holopane extends HolopaneView {
  /**
   * @param {object} options  everything HolopaneView accepts, plus:
   * @param {import('three').PerspectiveCamera} options.camera
   * @param {number} [options.unitsPerCm=1]  scene units per physical centimeter
   */
  constructor({ camera, unitsPerCm = 1, ...options }) {
    if (!camera?.isPerspectiveCamera) throw new Error('Holopane needs a THREE.PerspectiveCamera as `camera`.');
    super(options);
    this.camera = camera;
    this.unitsPerCm = unitsPerCm;
  }

  /**
   * Call once per frame, before renderer.render(). Positions the camera at the
   * viewer's eye and replaces its projection with the window frustum.
   * (Calling camera.updateProjectionMatrix() elsewhere is harmless: this
   * overwrites it again every frame.)
   */
  update(now = performance.now()) {
    const camera = this.camera;
    const s = this.unitsPerCm;
    // The core works in cm; convert the camera's clip planes to cm for it.
    const state = super.update(camera.near / s, camera.far / s, now);
    const f = state.frustum;

    camera.position.set(f.eye.x * s, f.eye.y * s, f.eye.z * s);
    camera.quaternion.identity(); // looks straight into the screen (down -z)
    camera.projectionMatrix.makePerspective(
      f.left * s,
      f.right * s,
      f.top * s,
      f.bottom * s,
      camera.near,
      camera.far,
      camera.coordinateSystem, // works with WebGLRenderer and WebGPURenderer
      camera.reversedDepth,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    return state;
  }
}

export { HolopaneView };
export { Turntable } from './controls/turntable.js';
export { HolopaneControls } from './controls/windowControls.js';
