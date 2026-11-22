// Where is the window in the real world?
//
// Browsers report neither the physical size of the screen nor where the
// camera is. We start from per-device estimates; the calibration step
// (Step 3) will replace them with measured values.
//
// Output coordinates match projection/offAxis.js (cm, origin at the center
// of the browser viewport, +x right, +y up).

const PRESETS = {
  // pxPerCm: CSS pixels per physical centimeter (iPhones are ~153 CSS px/inch).
  // cameraGapCm: how far the lens sits outside the top edge of the display.
  iPhone: { pxPerCm: 60.5, cameraGapCm: 0.3, phone: true },
  androidPhone: { pxPerCm: 63, cameraGapCm: 0.3, phone: true },
  iPad: { pxPerCm: 52, cameraGapCm: 1.0, phone: true },
  androidTablet: { pxPerCm: 55, cameraGapCm: 1.0, phone: true },
  mac: { pxPerCm: 50, cameraGapCm: 0.6, phone: false }, // MacBook at default scaling
  desktop: { pxPerCm: 38, cameraGapCm: 1.0, phone: false }, // 96 CSS px/inch at 100% scaling
};

export function detectDeviceKind() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? 'androidPhone' : 'androidTablet';
  if (/Macintosh/i.test(ua)) return 'mac';
  return 'desktop';
}

/** Typical eye distance for the device, used when nobody is tracked. */
export function defaultViewingDistanceCm(kind = detectDeviceKind()) {
  return PRESETS[kind].phone ? 35 : 55;
}

/**
 * Physical size of the viewport and where the camera sits relative to its center.
 *
 * @param {object} [overrides]
 * @param {number} [overrides.pxPerCm]  measured CSS px per cm
 * @param {number} [overrides.cameraX]  camera x in cm relative to the viewport center
 * @param {number} [overrides.cameraY]  camera y in cm relative to the viewport center
 */
export function describeWindow(overrides = {}) {
  const kind = detectDeviceKind();
  const preset = PRESETS[kind];
  const pxPerCm = overrides.pxPerCm || preset.pxPerCm;
  const gapPx = preset.cameraGapCm * pxPerCm;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let cameraPx; // camera position in CSS px, relative to the viewport center, +y up

  if (preset.phone) {
    // Phones and tablets: the browser fills the screen width; the camera is
    // centered on the short edge that is currently at the top (portrait) or
    // on the left/right (landscape). iOS keeps screen.width/height in
    // portrait terms, so use the long/short sides instead.
    const longSide = Math.max(screen.width, screen.height);
    const shortSide = Math.min(screen.width, screen.height);
    const landscape = vw > vh;
    const angle = screen.orientation?.angle ?? (typeof window.orientation === 'number' ? window.orientation : 0);

    if (!landscape) {
      // Browser bars take (screen height − viewport height). Assume most of it
      // sits above the viewport (status bar + top address bar).
      const barsAbove = Math.max(0, longSide - vh) * 0.75;
      cameraPx = { x: 0, y: vh / 2 + barsAbove + gapPx };
    } else {
      const barsAbove = Math.max(0, shortSide - vh);
      const cameraOnLeft = angle === 90; // rotated counter-clockwise: top of phone on the left
      const side = cameraOnLeft ? -1 : 1;
      cameraPx = { x: side * (longSide / 2 + gapPx), y: barsAbove / 2 };
    }
  } else {
    // Laptops/desktops: the webcam is centered above the top of the screen.
    // Find the viewport on the screen from the browser window's position.
    const sideBorder = Math.max(0, (window.outerWidth - vw) / 2);
    const topChrome = Math.max(0, window.outerHeight - vh);
    const viewportCenterX = window.screenX + sideBorder + vw / 2;
    const viewportCenterY = window.screenY + topChrome + vh / 2; // measured down from the screen top
    cameraPx = { x: screen.width / 2 - viewportCenterX, y: viewportCenterY + gapPx };
  }

  return {
    kind,
    pxPerCm,
    widthCm: vw / pxPerCm,
    heightCm: vh / pxPerCm,
    camera: {
      x: overrides.cameraX ?? cameraPx.x / pxPerCm,
      y: overrides.cameraY ?? cameraPx.y / pxPerCm,
    },
  };
}
