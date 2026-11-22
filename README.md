# Holopane

**Turn any screen into a window.** Holopane uses the front camera to find where your eyes are, then renders your 3D scene from exactly that viewpoint. Move your head and objects seem to sit behind the glass, or float in front of it. It runs in the browser on laptops and phones, with no extra hardware, no backend and no API keys.

**Live demo:** https://andyfreire.github.io/holopane/ · **Minimal example:** https://andyfreire.github.io/holopane/examples/minimal.html

> Tip: close one eye. With both eyes open, your brain can tell the screen is flat; with one, motion is the only depth cue, and the illusion is much stronger.

This technique is called head-coupled perspective. Johnny Lee made it famous in 2007 with a Wii Remote; Holopane rebuilds it for any modern browser using on-device face tracking.

## Use it in your project

### Three.js

```bash
npm install holopane three
# or, before it's on npm, straight from GitHub:
npm install github:AndyFreire/holopane three
```

```js
import * as THREE from 'three';
import { Holopane } from 'holopane/three';

const renderer = new THREE.WebGLRenderer({ antialias: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(); // Holopane controls its position and projection

const holopane = new Holopane({ camera, element: renderer.domElement });
startButton.onclick = () => holopane.start(); // asks for the camera; call from a click

renderer.setAnimationLoop(() => {
  holopane.update(); // put the camera at the viewer's eye, looking through the screen
  renderer.render(scene, camera);
});
```

How to lay out your scene:

- **The screen is the plane `z = 0`**, centered on the origin. Put things at negative `z` to place them behind the glass, positive `z` to float them in front.
- **Units are centimeters by default**, so a 5-unit cube is 5 cm on a real screen. For a scene modeled in meters, pass `unitsPerCm: 0.01`.
- **Keep objects in front of the glass small and near the middle.** If the screen edge cuts through one, the illusion breaks.
- **To place the window elsewhere in your world**, put the camera inside a `THREE.Group` and move the group.

**Fly around while your head keeps working.** `HolopaneControls` puts the camera inside a "window rig" you can orbit, zoom, pan and fly through the scene with mouse, touch or keys. Head tracking keeps moving the view behind the glass the whole time:

```js
import { Holopane, HolopaneControls } from 'holopane/three';

const holopane = new Holopane({ camera, element: renderer.domElement });
const controls = new HolopaneControls(holopane, renderer.domElement, {
  target: new THREE.Vector3(0, 0, -30), // what to orbit around (30 cm behind the glass)
});
scene.add(controls.rig); // the rig carries the camera

renderer.setAnimationLoop(() => {
  controls.update(delta); // move the window (drag, pinch, keys)
  holopane.update(); // move the eye within it (head tracking)
  renderer.render(scene, camera);
});
```

| Input | Mouse | Trackpad | Touch | Keys |
| --- | --- | --- | --- | --- |
| Orbit the window | drag | click-drag | one-finger drag | |
| Zoom (keeps going right through the scene) | wheel | pinch | pinch | Option/Alt + scroll |
| Pan | right-drag or shift-drag | two-finger swipe | two-finger drag | |
| Fly | | | | W/S ↑/↓ forward/back · A/D ←/→ strafe · Q/E down/up |
| Back to start | double-click | double-click | double-tap | `controls.reset()` |

Options: `position` (where the window starts; default the origin) and `zoomSpeed` (default 1). `controls.setHome(target, position, direction)` changes the starting view; the target can sit right on the glass (pass `direction`), and orbiting then walks your viewpoint around it.

**Where things sit decides how they move.** Anything on the glass (z = 0) stays put on screen as you move your head; anything behind it moves with you; anything in front moves against you. To make an object feel anchored, like a hologram you can look around, center it on the glass.

**Anchoring while you navigate** (`anchor` option, or `controls.setAnchor(mode, focus)`):

- `'window'` (default): the glass is a window you carry. Zoom flies it forward, right through the scene if you keep going. Best for rooms and scenes meant to be seen behind the glass.
- `'focus'`: the glass stays on what you're looking at. Zoom magnifies around it, and after a pan, zoom or flight, the anchor moves to whatever is now in the middle of the screen. The scene is rescaled at the same moment, so the picture doesn't jump. Your head then pivots around whatever you centered. Best for objects and characters. Pass `focus`: the `Object3D` to look for things in (leave out sky and backdrops).

In focus mode the controls change `holopane.unitsPerCm` (the scene's scale) and the camera's clip planes; `controls.reset()` restores them.

To spin a single object instead (a product viewer, say), use `Turntable`: `const spin = new Turntable(canvas)`, then each frame `spin.update(dt)` and `model.rotation.set(spin.pitch, spin.yaw, 0)`.

A complete example is in [`examples/minimal.js`](examples/minimal.js) (about 40 lines).

### Any other engine (Babylon.js, PlayCanvas, raw WebGL…)

The core is engine-agnostic. Each frame it returns an off-axis frustum and matrices you can apply in any engine:

```js
import { HolopaneView } from 'holopane';

const view = new HolopaneView({ element: canvas });
button.onclick = () => view.start();

function frame() {
  const { eye, frustum } = view.update(near, far); // eye position in cm; near/far in cm
  // frustum.left/right/top/bottom/near/far: for engines that take frustum planes
  // frustum.projectionMatrix, frustum.viewMatrix: column-major 4×4 (WebGL conventions)
  // The camera sits at `eye` and looks straight down -z, with no rotation.
}
```

### Unity

Planned: a C# off-axis camera component plus a bridge for Unity WebGL builds. The math is in [`lib/projection/frustum.js`](lib/projection/frustum.js) and ports directly.

## API

`new Holopane(options)` (Three.js) or `new HolopaneView(options)` (any engine):

| Option | Default | What it does |
| --- | --- | --- |
| `camera` | (required, Three.js only) | The `THREE.PerspectiveCamera` to drive. |
| `element` | whole viewport | The element that acts as the window, usually your canvas. Embedded canvases work. |
| `unitsPerCm` | `1` | Scene units per physical centimeter (Three.js only). |
| `assets` | public CDNs | `{ wasmPath, modelPath }`: where to load MediaPipe from. Self-host for full privacy (below). |
| `video` | auto-created | Your own `<video>` element for the camera. |
| `cameraPreview` | `true` | Show a small mirrored camera preview in the corner. |
| `delegate` | `'GPU'` | ML backend; falls back to `'CPU'` automatically. |
| `headOn` | `true` | Treat where the viewer sits when tracking starts as straight on (see `recenter()`). `false` gives physically exact angles, which need accurate `screen` calibration. |
| `steadiness` | `0.8` | 0..1: how calm the view is versus how quickly it follows your head. Higher hides more tracking noise at a little lag. Changeable at runtime. |
| `depthResponse` | `0.3` | Head-on mode: how much leaning toward or away from the screen changes the view (0 = not at all, 1 = physically exact). Side-to-side and up/down always map 1:1. Changeable at runtime. |
| `cameraFrameRate` | `60` | Camera frame rate to ask for. Higher means less lag but more battery; many laptop webcams top out at 30. |
| `cameraFov` | `65` | Assumed webcam field of view (degrees, long side). |
| `screen` | per device | Calibration: `{ pxPerCm, cameraX, cameraY }` (cm, relative to the viewport center). |
| `smoothing` | tuned | One Euro filter settings: `{ xy: { minCutoff, beta }, z: { … } }`. |
| `pointer` | `true` | Mouse-hover fallback (drags are left free for `HolopaneControls` or `Turntable`). |
| `tilt` | `true` | Device-tilt fallback on phones. |
| `viewingDistanceCm` | 35 phone / 55 desktop | Resting eye distance when nobody is tracked. |

| Method / property | |
| --- | --- |
| `start()` | Ask for the camera and start tracking. Call from a click. Throws if access is refused (fallbacks keep working). |
| `enableTilt()` | Turn on the tilt fallback. iPhone asks permission, so call from a tap. |
| `recenter()` | Head-on mode: make the viewer's current position the straight-on view. Runs automatically on `start()`; wire it to a button for people who move seats. |
| `update()` | Call once per frame before rendering. Returns `{ eye, source, window, frustum }`. |
| `preload()` | Start downloading the face model early (e.g. on page load). |
| `stop()` / `dispose()` | Stop the camera / clean everything up. |
| `source` | What's driving the view: `'face'`, `'tilt'`, `'pointer'` or `'rest'`. |
| `tracking`, `searching`, `calibrating`, `fps` | Camera running? Running but no face in view? Measuring the straight-on position? Tracking frames per second. |

## Privacy

Camera frames are processed on the device by Google's MediaPipe and are never uploaded.

By default the face model (3.8 MB) and the MediaPipe runtime (14.7 MB) download from public CDNs. MediaPipe also sends anonymous usage metrics (task type, platform, timing) to Google; no images or face data. For a fully self-contained, private setup like this repo's demo:

1. Serve the files yourself: copy `node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.{js,wasm}` and the [face model](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) into your site, then pass `assets: { wasmPath, modelPath }`. [`scripts/setup-assets.mjs`](scripts/setup-assets.mjs) does this.
2. Add a Content Security Policy with `connect-src 'self'` (see [`index.html`](index.html)). The browser then blocks every connection to other servers, metrics included, and anyone can verify it in their developer tools.

## How it works

1. **Find the eyes.** MediaPipe Face Landmarker finds 478 face points in each camera frame, on the device's GPU.
2. **Estimate where the eyes are.** We use the eye corners, not the irises: corners are fixed to the skull, while irises move whenever you look around. Distance comes from how far apart the eyes appear (average adult spacing is 63 mm). A depth correction keeps turning your head from reading as moving away.
3. **Clean up, smooth and predict** ([`lib/filters/eyeSmoother.js`](lib/filters/eyeSmoother.js)):
   - *Glitches are rejected.* A face tracker occasionally returns a frame that's centimeters off (a blink, a hand, motion blur). A head can't jump like that in 1/30 s, so the jump is ignored unless the next frame confirms it.
   - *Smoothing:* a One Euro filter steadies the position when you're still and stays responsive when you move. Distance, the noisiest axis, gets more smoothing.
   - *Prediction:* each result is timestamped with when the camera captured the frame, and every rendered frame extrapolates side-to-side movement forward by the remaining delay. Slow drift (noise) isn't extrapolated, and distance never is.
   - *A light final blend* at display rate turns 30–60 camera updates per second into continuous motion.

   In a simulation (realistic tracking noise, occasional glitch frames, a 30 fps camera, a 120 Hz display), this cut shimmer while holding still by about 80×, cut glitch spikes from up to 10 cm to under 2 mm, and removed the overshoot when you stop moving, while lagging less during movement than plain prediction did. `steadiness` tunes the trade-off.
4. **Head-on.** In practice people sit above and off-center of their screen (laptop webcams sit at the top, and browser windows are rarely centered). Physically exact rendering then looks like peering down into the scene. By default, Holopane treats where you sit when tracking starts as straight on, and maps side-to-side and up/down movement from there 1:1.
5. **Damped depth.** Move toward a real window and the frame grows in your view faster than the room behind it, so the far wall fills less of the window even as it gets bigger to your eye. Exact rendering reproduces this, but a flat screen gives your brain no stereo or focus cues to make sense of it. Measured against the screen edges, the back wall seems to shrink and stretch away as you lean in. So forward/back movement is damped (`depthResponse`, 0.3 by default), and leaning in reads as getting closer.
6. **Project.** The camera moves to your eye and uses an asymmetric (off-axis) frustum whose edges pass through the screen's edges: Robert Kooima's *Generalized Perspective Projection*. Rotating an ordinary camera toward the viewer would distort the scene instead.

Measured on a MacBook Pro and an iPhone (Chrome): 30 fps tracking, 16–19 ms per frame, about 20–25 ms from camera capture to eye position. Rendering runs at the display's full rate (60–120 fps), with a freshly predicted viewpoint every frame.

## Limitations

- **One viewer at a time.** The view is correct for one person's eyes.
- **Depth comes from motion, not stereo.** It's a strong illusion, not a 3D display. Side-to-side motion sells it best; leaning in and out is damped (see `depthResponse`).
- **Screen size is estimated per device type** (browsers don't report it), which affects how strong the depth feels. In `headOn: false` mode the camera's position matters too. If the scene seems to slide as you move, pass measured values in `screen`. Add `?debug=1` to the demo URL to see the current estimates.
- **Distance assumes average eye spacing**, so it can be off by about ±15% for an individual. The scene feels slightly deeper or shallower, but motion still lines up.
- **Tracking degrades in low light** and at steep head angles.
- **Never make it required.** Treat head tracking as an enhancement: content must stay usable without moving your head, and users need a way to turn it off.

## Run the demo locally

Requires Node.js 22.12+.

```bash
npm install
npm run dev          # http://localhost:5173
npm run dev:phone    # HTTPS on your Wi-Fi, for testing on a phone
npm test             # unit tests for the tracking, projection and smoothing math
```

Pages: `/` the demo · `/debug.html` tracking diagnostics (frame rate, latency, landmarks) · `/examples/minimal.html`.
Demo controls (in the demo, **Comfort** holds the Steadiness and Depth sliders): move your head to look around · drag, pinch, two-finger swipe or WASD to fly the window · double-click to reset · **Recenter** (or `R`) to reset straight-on · pick or drop in scenes · **View** to change how a model is shown · **Depth** slider (while tracking) to tune how much leaning in and out changes the view.

**Adding scenes:** drag any `.glb` file onto the demo page to view it instantly. To ship one with the demo, put it in `public/scenes/` and list it in [`demo/config.js`](demo/config.js) with its credit line, which is shown on screen. Optional `size` and `elevation` settings there adjust the starting view (smaller `size` starts zoomed out; `elevation` starts that many degrees higher, looking down). Draco- and Meshopt-compressed models load too (KTX2 textures are wired up but untested).

Each model is measured when it loads, so arbitrary downloads frame themselves:

1. **Pose:** animated characters are measured across their animation, not their rest pose (Sketchfab rigs often differ a lot).
2. **Sky:** sky domes and backdrops (named like "Sky" or "Background", or far bigger than everything else and surrounding it) become a real sky. It stays around you, holds still like a real sky, and you can't fly out of it.
3. **Detail:** framing follows where the detail is (the meshes holding 90% of the vertices), so big, simple scenery like sea, ground or backdrop boxes doesn't shrink the subject to a speck.
4. **Room or object:** it's a room only if, from its middle, you see inward-facing surfaces on all four sides and above, out near its edges. Inside a character you'd see the backs of its surfaces; in the middle of an outdoor scene the nearest rocks and trees are close by.

Then it opens in one of three views (the **View** button switches):

- **Model camera**: the file has its own camera. You look from where its author looked, framing what they framed.
- **Inside**: a room. It's framed like the built-in Room: walls start at the screen edges, you look down its longest direction, and anything between your eye and the glass is hidden.
- **Outside**: an object, character or diorama, anchored at the glass like a hologram. Its middle stays put in the frame while you look around it; its front comes out toward you and its back recedes. Deep models are pushed back a little so the screen edges don't cut off their front. Navigation uses focus anchoring: pan to something and zoom, and your head pivots around it.

The camera and inside views scale the model so it sits about a screen's width behind the glass, where head-coupled depth is strongest. At real-world scale a laptop screen is a small window: things meters away barely move as you do, and a room interior shows a patch of wall. Sky domes and giant ground planes are recognized and left out of the measurements.

Demo URL options: `?scene=scenes/your-scene.glb` (or a scene's name from the list, e.g. `?scene=Modern Dining Room`), `?view=camera|inside|outside`, `?depth=0.3`, `?steady=0.8`, `?debug=1`, `?headOn=0`, `?fps=30`, `?pxPerCm=50`, `?minCutoff=1&beta=0.8`. To show your own 3D model, see [`demo/config.js`](demo/config.js).

Pushing to `main` deploys the demo to GitHub Pages (`.github/workflows/deploy.yml`).

**Full screen:** desktop and Android browsers get a Full screen button. iPhone browsers can't hide their toolbars for a web page, so there the button explains how to add the demo to the Home Screen, which opens it without toolbars (`public/manifest.webmanifest`).

```
lib/        the npm package (plain JavaScript modules, no build step)
demo/       the live demo: room scene, model scenes, scene list (config.js)
debug/      tracking diagnostics page
examples/   minimal usage example
test/       unit tests
public/scenes/  .glb scenes shipped with the demo
scripts/    copies the MediaPipe runtime and 3D decoders, downloads the face model
```

## Credits

- **Johnny Lee**: "Head Tracking for Desktop VR Displays using the Wii Remote" (2007).
- **Robert Kooima**: "Generalized Perspective Projection" (2008).
- **Géry Casiez, Nicolas Roussel, Daniel Vogel**: "1€ Filter" (CHI 2012).
- **Google MediaPipe** Face Landmarker (Apache 2.0) · **Three.js** (MIT).

**Demo scenes**

- [Whale of the veil – Stylized animated model](https://sketchfab.com/3d-models/whale-of-the-veil-stylized-animated-model-7a54c3e8514647bf852f07aa27b0c203) by [artikora](https://sketchfab.com/artikora978), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
- [Modern Dining Room](https://sketchfab.com/3d-models/modern-dining-room-df3f3c9f6233447eb8b7ee129f3bace5) by [dylanheyes](https://sketchfab.com/dylanheyes), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).

## License

The code is MIT licensed (see [LICENSE](LICENSE)). The demo scenes in `public/scenes/` are not part of the package and keep their own licenses, listed above.
