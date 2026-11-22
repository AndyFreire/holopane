// Built-in demo scene: a box-shaped room behind the glass, in the spirit of
// Johnny Lee's 2007 demo. At the starting view, the room's open side lines up
// exactly with the edges of the window, so the screen reads as a window into
// the box. Fly around it and it becomes a dollhouse: any wall facing away from
// you (and its grid) disappears so you can always see inside.
//
// Units are centimeters: the screen starts as the plane z = 0, and the room
// extends to negative z. The room is rebuilt when the window's size changes.

import * as THREE from 'three';

const COLORS = {
  wall: '#0f1627',
  backWall: '#0a1020',
  grid: '#38e1d0',
  disc: '#f8fafc',
  ring: '#ef4444',
  stick: '#64748b',
  hero: '#f472b6',
  popout: '#5eead4',
};

// Target positions as fractions of the room (z: negative = behind the glass).
// Start a little way inside the room (as a fraction of its depth). The side
// walls then run past the screen edges, which sells the window better than
// seeing the room's front edges framed exactly by the screen.
const START_INSIDE = 0.15;

const TARGETS = [
  { x: -0.28, y: 0.22, z: -0.25 },
  { x: 0.3, y: 0.28, z: -0.6 },
  { x: 0.25, y: -0.25, z: -0.35 },
  { x: -0.22, y: -0.3, z: -0.8 },
  { x: -0.05, y: 0.36, z: -0.9 },
];

/**
 * @param {number} widthCm   physical window width
 * @param {number} heightCm  physical window height
 * @returns {{ group: THREE.Group, home: {position: THREE.Vector3, target: THREE.Vector3}, update(seconds:number, eyeWorld:THREE.Vector3):void, dispose():void }}
 */
export function createRoom(widthCm, heightCm) {
  const w = widthCm;
  const h = heightCm;
  const unit = Math.min(w, h); // scales details so phones and laptops both look right
  const depth = Math.max(w, h); // how far the room extends behind the glass
  const group = new THREE.Group();
  const disposables = [];
  const keep = (thing) => (disposables.push(thing), thing);

  // ---- walls, each with its own grid, so a wall and its grid hide together
  const wallMaterial = keep(new THREE.MeshStandardMaterial({ color: COLORS.wall, roughness: 0.95 }));
  const backMaterial = keep(new THREE.MeshStandardMaterial({ color: COLORS.backWall, roughness: 0.95 }));
  const gridMaterial = keep(new THREE.LineBasicMaterial({ color: COLORS.grid, transparent: true, opacity: 0.35 }));
  const step = unit / 6;
  const lift = unit * 0.002; // grid floats just off its wall to avoid flicker
  const walls = [];

  // Each wall is described in its own 2D coordinates (u across, v up), then
  // placed in the room. Grid lines run every `step` across both directions.
  function addWall({ width, height, position, rotation, material }) {
    const wall = new THREE.Group();
    wall.position.set(...position);
    wall.rotation.set(...rotation);
    wall.add(new THREE.Mesh(keep(new THREE.PlaneGeometry(width, height)), material));

    const points = [];
    const hu = width / 2;
    const hv = height / 2;
    for (let u = -hu; u <= hu + 1e-6; u += step) points.push(u, -hv, lift, u, hv, lift);
    for (let v = -hv; v <= hv + 1e-6; v += step) points.push(-hu, v, lift, hu, v, lift);
    const geometry = keep(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    const grid = new THREE.LineSegments(geometry, gridMaterial);
    wall.add(grid);

    group.add(wall);
    walls.push(wall);
  }

  addWall({ width: w, height: h, position: [0, 0, -depth], rotation: [0, 0, 0], material: backMaterial });
  addWall({ width: depth, height: h, position: [-w / 2, 0, -depth / 2], rotation: [0, Math.PI / 2, 0], material: wallMaterial });
  addWall({ width: depth, height: h, position: [w / 2, 0, -depth / 2], rotation: [0, -Math.PI / 2, 0], material: wallMaterial });
  addWall({ width: w, height: depth, position: [0, -h / 2, -depth / 2], rotation: [-Math.PI / 2, 0, 0], material: wallMaterial });
  addWall({ width: w, height: depth, position: [0, h / 2, -depth / 2], rotation: [Math.PI / 2, 0, 0], material: wallMaterial });

  // ---- targets on sticks (a nod to the Wii demo); visible from both sides
  const r = unit * 0.06;
  const discGeometry = keep(new THREE.CircleGeometry(r, 40));
  const ringGeometry = keep(new THREE.RingGeometry(r * 0.45, r * 0.72, 40));
  const dotGeometry = keep(new THREE.CircleGeometry(r * 0.2, 24));
  const discMaterial = keep(new THREE.MeshStandardMaterial({ color: COLORS.disc, roughness: 0.6, side: THREE.DoubleSide }));
  const ringMaterial = keep(new THREE.MeshStandardMaterial({ color: COLORS.ring, roughness: 0.5, side: THREE.DoubleSide }));
  const stickMaterial = keep(new THREE.MeshStandardMaterial({ color: COLORS.stick, roughness: 0.7 }));

  const addStick = (x, y, z) => {
    const length = z + depth; // from the object back to the back wall
    const stick = new THREE.Mesh(keep(new THREE.CylinderGeometry(r * 0.06, r * 0.06, length, 8)), stickMaterial);
    stick.rotation.x = Math.PI / 2;
    stick.position.set(x, y, z - length / 2);
    group.add(stick);
  };

  for (const t of TARGETS) {
    const target = new THREE.Group();
    target.add(new THREE.Mesh(discGeometry, discMaterial));
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.position.z = r * 0.01;
    target.add(ring);
    const dot = new THREE.Mesh(dotGeometry, ringMaterial);
    dot.position.z = r * 0.02;
    target.add(dot);
    target.position.set(t.x * w, t.y * h, t.z * depth);
    group.add(target);
    addStick(target.position.x, target.position.y, target.position.z - r * 0.05);
  }

  // ---- centerpiece
  const heroHome = new THREE.Vector3(0, 0, -depth * 0.45);
  const hero = new THREE.Mesh(
    keep(new THREE.TorusKnotGeometry(unit * 0.11, unit * 0.032, 180, 24)),
    keep(new THREE.MeshStandardMaterial({ color: COLORS.hero, metalness: 0.35, roughness: 0.25, emissive: '#3b0a24' })),
  );
  hero.position.copy(heroHome);
  group.add(hero);

  // ---- one object in FRONT of the glass, kept small and central so the
  // screen edges never cut it off at the starting view
  const popoutRadius = unit * 0.045;
  const popout = new THREE.Mesh(
    keep(new THREE.SphereGeometry(popoutRadius, 32, 16)),
    keep(new THREE.MeshStandardMaterial({ color: COLORS.popout, metalness: 0.2, roughness: 0.3, emissive: '#06302b' })),
  );
  popout.position.set(0, -h * 0.12, unit * 0.18);
  group.add(popout);
  addStick(popout.position.x, popout.position.y, popout.position.z - popoutRadius);

  // ---- light
  group.add(new THREE.HemisphereLight('#c7d2fe', '#0b1120', 1.1));
  const key = new THREE.DirectionalLight('#ffffff', 1.6);
  key.position.set(w * 0.3, h, unit * 2);
  key.target.position.set(0, 0, -depth / 2);
  group.add(key, key.target);
  const glow = new THREE.PointLight('#5eead4', 1.2, 0, 0); // no falloff: avoids unit tuning
  glow.position.set(0, h * 0.35, -depth * 0.3);
  group.add(glow);

  const normal = new THREE.Vector3();
  const toEye = new THREE.Vector3();

  return {
    group,
    // Start slightly inside the room; orbit around its middle.
    home: { position: new THREE.Vector3(0, 0, -depth * START_INSIDE), target: new THREE.Vector3(0, 0, -depth / 2) },
    background: '#05070c',
    update(seconds, eyeWorld) {
      hero.rotation.x = seconds * 0.35;
      hero.rotation.y = seconds * 0.5;
      hero.position.y = heroHome.y + Math.sin(seconds * 1.1) * unit * 0.025;
      // Dollhouse: hide walls (and their grids) that face away from the viewer.
      for (const wall of walls) {
        normal.set(0, 0, 1).applyQuaternion(wall.quaternion);
        toEye.copy(eyeWorld).sub(wall.position);
        wall.visible = normal.dot(toEye) > 0;
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}
