// The smallest complete Holopane scene: a cube floating behind your screen.
// In your own project, install the package and import it like this:
//   npm install holopane three
//   import { Holopane } from 'holopane/three';
import * as THREE from 'three';
import { Holopane } from '../lib/three.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
addEventListener('resize', () => renderer.setSize(innerWidth, innerHeight));

// Units are centimeters. The screen is the plane z = 0; negative z is behind the glass.
const scene = new THREE.Scene();
const cube = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), new THREE.MeshNormalMaterial());
cube.position.z = -12; // 12 cm behind the screen
scene.add(cube);
scene.add(new THREE.GridHelper(60, 30, 0x335566, 0x223344).translateY(-8).translateZ(-20)); // a floor

const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 1000);
const holopane = new Holopane({
  camera,
  element: renderer.domElement,
  // This demo site hosts the face model itself. Leave `assets` out to load
  // the defaults from public CDNs instead.
  assets: {
    wasmPath: new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, location.href).href,
    modelPath: new URL(`${import.meta.env.BASE_URL}models/face_landmarker.task`, location.href).href,
  },
});

document.getElementById('start').onclick = async (event) => {
  event.target.remove();
  try {
    await holopane.start(); // asks for the camera
  } catch {
    await holopane.enableTilt(); // no camera: tilt the phone (or move the mouse) instead
  }
};

renderer.setAnimationLoop(() => {
  holopane.update(); // put the camera at the viewer's eye, looking through the screen
  cube.rotation.y += 0.01;
  renderer.render(scene, camera);
});
