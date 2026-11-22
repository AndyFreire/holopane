// Shows any glTF/GLB scene (e.g. from Sketchfab) through the window.
//
// Downloaded models come in every size and layout, so each one is measured
// once when it loads, then shown in one of three views:
//
//   camera   the model has a camera of its own: look from where its author
//            looked, framing what they framed
//   inside   a room (or hall, or cave): framed like the built-in Room demo,
//            with its walls starting at the screen edges, looking down its
//            longest direction
//   outside  an object, character or diorama, anchored at the glass like a
//            hologram: its middle stays put in the frame while you look around
//            it (anything at the glass stays still; behind it moves with you;
//            in front of it moves against you)
//
// How a model is measured (the part that makes arbitrary downloads work):
//
// 1. Pose: animated characters can be posed very differently from their rest
//    pose, so they're measured across the animation the demo will play.
// 2. Sky: sky domes and backdrops (by name, e.g. "Sky", "Skybox", "Background",
//    or a mesh far bigger than everything else and surrounding it) become a
//    real sky that always surrounds the viewer and doesn't move with parallax.
// 3. Detail: the model is framed around where its detail is, the meshes that
//    hold most of its vertices, so big simple scenery (sea, ground, backdrop
//    boxes) doesn't shrink the subject to a speck.
// 4. Room or object: it's a room only if, from its middle, you see inward-facing
//    surfaces on all four sides and above, out near the model's outer edges
//    (walls bound a room). Inside a solid object (the middle of a character)
//    you'd only see the backs of its surfaces; in the middle of an outdoor
//    scene (between rocks and trees) the nearest surfaces are close by.
//
// The default view is camera if the file has one, inside if it's a room,
// otherwise outside. The demo's View button switches between them.
//
// The camera and inside views scale the model so the interesting part sits
// about a screen's width behind the glass. That's where head-coupled depth is
// strongest: at real-world scale your screen is a small window, things meters
// away barely shift as you move, and an interior shows little more than a
// patch of wall.

import * as THREE from 'three';

// How far behind the glass the focus of the view sits, in screen sizes
// (the screen's longer side). The built-in Room is about 1 deep.
const FOCUS_DEPTH = 0.6;
const START_INSIDE = 0.15; // inside view: the glass starts this far into the room (as in the Room demo)
const FIT = 0.8; // outside view: the model fills this much of the window's width or height
const MAX_POP_OUT = 0.3; // outside view: how far it may come out of the screen, in screen sizes (shorter side)
const DETAIL_SHARE = 0.9; // frame the meshes holding this share of all vertices
const SKY_NAMES = /sky|background|backdrop|hdri/i;
const WALL_REACH = 0.3; // room test: walls must be at least this far out, as a share of the model's size (rooms measure 0.44–0.5)

/** Inspect a freshly loaded model once, in its own units. */
export function analyzeModel(gltf) {
  const model = gltf.scene;
  resetTransform(model);

  const meshes = [];
  model.traverse((node) => node.isMesh && meshes.push(node));

  // 1. Measure across the animation (a few moments of the first clip).
  const clip = gltf.animations?.[0];
  const mixer = clip ? new THREE.AnimationMixer(model) : null;
  mixer?.clipAction(clip).play();
  const moments = clip ? [0, 0.25, 0.5, 0.75].map((f) => f * clip.duration) : [0];
  const entries = meshes.map((mesh) => ({
    mesh,
    box: new THREE.Box3(),
    vertices: mesh.geometry.attributes.position?.count ?? 0,
  }));
  for (const time of moments) {
    mixer?.setTime(time);
    model.updateMatrixWorld(true);
    for (const e of entries) e.box.union(new THREE.Box3().setFromObject(e.mesh, e.mesh.isSkinnedMesh === true));
  }
  mixer?.setTime(0); // cast rays in the starting pose
  model.updateMatrixWorld(true);

  const diagonal = (box) => (box.isEmpty() ? 0 : box.getSize(new THREE.Vector3()).length());
  const union = (list) => list.reduce((box, e) => box.union(e.box), new THREE.Box3());

  // 2. Sky: named like one, or far bigger than everything else and around it.
  const named = (mesh) => {
    for (let node = mesh; node && node !== model; node = node.parent) if (SKY_NAMES.test(node.name)) return true;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    return materials.some((m) => SKY_NAMES.test(m?.name ?? ''));
  };
  const sky = new Set(entries.filter((e) => named(e.mesh)));
  const rest = entries.filter((e) => !sky.has(e));
  if (rest.length > 1) {
    const largest = rest.reduce((a, b) => (diagonal(b.box) > diagonal(a.box) ? b : a));
    const others = union(rest.filter((e) => e !== largest));
    if (diagonal(largest.box) > 4 * diagonal(others) && largest.box.containsBox(others)) sky.add(largest);
  }
  const solid = entries.filter((e) => !sky.has(e));
  const everything = solid.length ? solid : entries;

  // 3. Detail: frame the meshes holding most of the vertices.
  const byDetail = [...everything].sort((a, b) => b.vertices - a.vertices);
  const totalVertices = byDetail.reduce((sum, e) => sum + e.vertices, 0);
  const detailed = [];
  let counted = 0;
  for (const e of byDetail) {
    if (detailed.length && counted >= DETAIL_SHARE * totalVertices) break;
    detailed.push(e);
    counted += e.vertices;
  }
  let content = union(detailed);
  if (content.isEmpty()) content = union(everything);

  const center = content.getCenter(new THREE.Vector3());
  const size = content.getSize(new THREE.Vector3());
  const radius = Math.max(content.getBoundingSphere(new THREE.Sphere()).radius, 1e-6);
  const fullSphere = union(everything).getBoundingSphere(new THREE.Sphere());

  // 4. Room or object? Look out from the middle: a room shows inward-facing
  //    surfaces all around; the inside of a solid shows the backs of its surfaces.
  const solidMeshes = everything.map((e) => e.mesh);
  const raycaster = new THREE.Raycaster();
  const normal = new THREE.Vector3();
  const look = (origin, direction, { inwardOnly = true } = {}) => {
    raycaster.set(origin, direction);
    raycaster.far = radius * 4;
    const hit = raycaster.intersectObjects(solidMeshes, false)[0];
    if (!hit) return Infinity;
    if (inwardOnly && hit.face) {
      normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (normal.dot(direction) > 0) return Infinity; // the back of a surface: we're inside a solid
    }
    return hit.distance;
  };
  const sides = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
  ].map((direction) => ({ direction, distance: look(center, direction) }));
  const ceiling = look(center, new THREE.Vector3(0, 1, 0));
  const floor = look(center, new THREE.Vector3(0, -1, 0));
  const reach = (distance, extent) => Number.isFinite(distance) && distance >= WALL_REACH * extent;
  const enclosed =
    sides.every((side) => reach(side.distance, Math.abs(side.direction.x) ? size.x : size.z)) &&
    reach(ceiling, size.y);

  // The model's own camera, if it has one.
  let camera = null;
  const source = gltf.cameras?.find((c) => c.isPerspectiveCamera);
  if (source) {
    source.updateMatrixWorld(true);
    const position = source.getWorldPosition(new THREE.Vector3());
    const direction = source.getWorldDirection(new THREE.Vector3());
    camera = {
      position,
      direction,
      fov: source.fov,
      aspect: source.aspect && source.aspect !== 1 ? source.aspect : 16 / 9,
      clearanceBehind: look(position, direction.clone().negate(), { inwardOnly: false }),
    };
  }

  if (mixer) {
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
  }

  // Remember where each sky mesh sits in the model, to rebuild it as a sky.
  const skyBox = union([...sky]);
  const skies = [...sky].map((e) => ({ mesh: e.mesh, matrix: e.mesh.matrixWorld.clone() }));
  gltf.userData = { ...gltf.userData, skyMeshes: skies.map((s) => s.mesh) }; // so destroyModel can free them

  const views = [camera && 'camera', 'inside', 'outside'].filter(Boolean);
  return {
    center,
    size,
    radius,
    fullCenter: fullSphere.center,
    fullRadius: fullSphere.radius,
    enclosed,
    sides, // distance from the center to the nearest inward-facing surface in ±x, ±z
    ceiling,
    floor,
    camera,
    skies,
    skyCenter: skyBox.isEmpty() ? null : skyBox.getCenter(new THREE.Vector3()),
    skyRadius: skyBox.isEmpty() ? 0 : skyBox.getBoundingSphere(new THREE.Sphere()).radius,
    views,
    defaultView: camera ? 'camera' : enclosed ? 'inside' : 'outside',
  };
}

export function createModelScene(gltf, info, widthCm, heightCm, { view, eyeDistanceCm, size = 1, elevation = 0 }) {
  const model = gltf.scene;
  model.parent?.remove(model);
  resetTransform(model);
  const holder = new THREE.Group();
  holder.add(model);
  // Animated (skinned) meshes keep bounds from one pose; don't let the
  // renderer hide them by mistake when they move.
  model.traverse((node) => node.isSkinnedMesh && (node.frustumCulled = false));

  // Sky meshes move into a sky that always surrounds the viewer: centered on
  // the eye every frame, drawn behind everything, so it never shows parallax
  // and you can't fly out of it.
  const sky = new THREE.Group();
  const SKY_RADIUS = 50000; // cm; well inside the far plane set below
  if (info.skies.length) {
    const toSky = new THREE.Matrix4()
      .makeScale(SKY_RADIUS / info.skyRadius, SKY_RADIUS / info.skyRadius, SKY_RADIUS / info.skyRadius)
      .multiply(new THREE.Matrix4().makeTranslation(-info.skyCenter.x, -info.skyCenter.y, -info.skyCenter.z));
    for (const { mesh, matrix } of info.skies) {
      sky.add(mesh); // (moves it out of the model, once and for good)
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(toSky).multiply(matrix);
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        material.depthWrite = false;
      }
    }
  }

  let home;
  let near = 0.5;
  let far;
  let clip = false;

  if (view === 'outside') {
    // Fit the model to FIT of the window, centered ON the glass, so its middle
    // stays anchored while its front comes out toward you and its back recedes.
    // Deep models are pushed back so their front doesn't poke too far out
    // (the screen edges would cut it off).
    const s =
      Math.min((FIT * widthCm) / Math.max(info.size.x, 1e-9), (FIT * heightCm) / Math.max(info.size.y, 1e-9)) * size;
    const popOut = (info.size.z * s) / 2;
    const limit = MAX_POP_OUT * Math.min(widthCm, heightCm);
    const centerZ = popOut > limit ? -(popOut - limit) : 0;
    holder.scale.setScalar(s);
    holder.position.set(-info.center.x * s, -info.center.y * s, -info.center.z * s + centerZ);
    home = { position: new THREE.Vector3(0, 0, 0), target: new THREE.Vector3(0, 0, centerZ), direction: new THREE.Vector3(0, 0, -1) };
    const backdropReach = (info.fullCenter.distanceTo(info.center) + info.fullRadius) * s;
    far = Math.max(5000, backdropReach * 3);
  } else {
    const screen = Math.max(widthCm, heightCm);
    let s; // cm per model unit
    let eye; // where the viewer's eye starts, in model units
    let direction;
    let toFocus; // eye → focus distance, cm
    let clipToGlass = false;

    if (view === 'camera') {
      // Look along the model's camera. Your screen is a smaller window than
      // its camera saw through, so step back along its view just far enough to
      // frame what it framed (never backwards through a wall), then scale so
      // the focus sits FOCUS_DEPTH screens behind the glass.
      const cam = info.camera;
      direction = cam.direction.clone();
      let focus = info.center.clone().sub(cam.position).dot(direction);
      if (!(focus > info.radius * 0.05)) focus = info.radius;
      const halfV = (cam.fov * Math.PI) / 360;
      const halfH = Math.atan(Math.tan(halfV) * cam.aspect);
      const windowHalfV = Math.atan(heightCm / 2 / eyeDistanceCm);
      const windowHalfH = Math.atan(widthCm / 2 / eyeDistanceCm);
      const ratio = Math.max(Math.tan(halfV) / Math.tan(windowHalfV), Math.tan(halfH) / Math.tan(windowHalfH));
      let back = focus * (ratio - 1);
      back = Math.max(back, -focus * 0.5);
      if (Number.isFinite(cam.clearanceBehind)) back = Math.min(back, cam.clearanceBehind * 0.9);
      eye = cam.position.clone().addScaledVector(direction, -back);
      const eyeToFocus = focus + back;
      toFocus = eyeDistanceCm + FOCUS_DEPTH * screen;
      s = toFocus / eyeToFocus;
    } else {
      // Inside: look down the room's longer horizontal axis. Scale it so its
      // walls, floor and ceiling start just outside the screen edges, put the
      // glass a little way into the room at mid-height, and hide everything
      // between your eye and the glass (clipToGlass), so the wall behind you
      // never blocks the view.
      const d = info.sides.map((side) => (Number.isFinite(side.distance) ? side.distance : info.radius));
      const [px, nx, pz, nz] = d;
      const alongX = px + nx >= pz + nz;
      const [ahead, behind, side, across] = alongX
        ? px >= nx ? [px, nx, info.sides[0], pz + nz] : [nx, px, info.sides[1], pz + nz]
        : pz >= nz ? [pz, nz, info.sides[2], px + nx] : [nz, pz, info.sides[3], px + nx];
      direction = side.direction.clone();
      const up = Number.isFinite(info.ceiling) ? info.ceiling : info.radius;
      const down = Number.isFinite(info.floor) ? info.floor : info.radius;
      const length = ahead + behind;
      s = Math.max(widthCm / across, heightCm / (up + down));
      // Glass position (model units): centered between the side walls and
      // between floor and ceiling, START_INSIDE of the way in from the back wall.
      const acrossAxis = alongX ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      const [plus, minus] = alongX ? [pz, nz] : [px, nx];
      const glassModel = info.center
        .clone()
        .addScaledVector(direction, -behind + START_INSIDE * length)
        .addScaledVector(acrossAxis, (plus - minus) / 2)
        .add(new THREE.Vector3(0, (up - down) / 2, 0));
      eye = glassModel.clone().addScaledVector(direction, -eyeDistanceCm / s);
      toFocus = eyeDistanceCm + ((1 - START_INSIDE) * length * s) / 2;
      clipToGlass = true;
    }

    holder.scale.setScalar(s);
    const eyeCm = eye.multiplyScalar(s);
    // The window (glass) sits eyeDistance in front of the eye; orbit around the focus point.
    const glass = eyeCm.clone().addScaledVector(direction, eyeDistanceCm);
    home = { position: glass, target: glass.clone().addScaledVector(direction, Math.max(toFocus - eyeDistanceCm, 5)) };
    far = Math.max(5000, (info.fullCenter.distanceTo(eye.divideScalar(s)) + info.fullRadius) * s * 3);
    clip = clipToGlass;
  }

  // Optional: start higher up, looking down at the focus (as if you'd dragged
  // the view up that many degrees).
  if (elevation) raiseHome(home, elevation);

  const group = new THREE.Group();
  group.add(holder, sky);
  if (info.skies.length) far = Math.max(far, SKY_RADIUS * 2.5);

  // Animated models (characters, machines…) play their first animation.
  let mixer = null;
  if (gltf.animations?.length) {
    mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(gltf.animations[0]).play();
  }

  return {
    group,
    home,
    near,
    far,
    clipToGlass: clip, // main.js keeps the near clipping plane at the glass
    // Objects and characters: the anchor follows what you center on (pan,
    // zoom). Rooms and scenes behind the glass: the window flies.
    anchor: view === 'outside' ? 'focus' : 'window',
    focusRoot: holder,
    view,
    background: '#0b0f17',
    lit: true, // wants image-based lighting (set up in main.js)
    update(seconds, eyeWorld, dt) {
      mixer?.update(dt);
      sky.position.copy(eyeWorld);
    },
    dispose() {
      mixer?.stopAllAction();
      holder.remove(model); // the model is reused for the next build; don't destroy it
      group.remove(sky); // its meshes are re-added to the next build's sky
    },
  };
}

/** Free a model's GPU memory when it's no longer needed at all. */
export function destroyModel(gltf) {
  const nodes = [];
  gltf.scene.traverse((node) => nodes.push(node));
  nodes.push(...(gltf.userData?.skyMeshes ?? [])); // moved out of the scene into the sky
  nodes.forEach((node) => {
    node.geometry?.dispose();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose();
    }
  });
}

/** Orbit a starting view up around its target by `degrees`, looking down at it. */
function raiseHome(home, degrees) {
  const facing = (home.direction ?? home.target.clone().sub(home.position)).clone().normalize();
  const right = new THREE.Vector3().crossVectors(facing, new THREE.Vector3(0, 1, 0));
  if (right.lengthSq() < 1e-9) return; // already looking straight up or down
  const turn = new THREE.Quaternion().setFromAxisAngle(right.normalize(), (-degrees * Math.PI) / 180);
  home.position = home.target.clone().add(home.position.clone().sub(home.target).applyQuaternion(turn));
  home.direction = facing.applyQuaternion(turn);
}

function resetTransform(model) {
  model.position.set(0, 0, 0);
  model.rotation.set(0, 0, 0);
  model.scale.set(1, 1, 1);
  model.updateMatrixWorld(true);
}
