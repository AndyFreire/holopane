// Landmarks → eye measurements → rough position of the viewer's eyes.
//
// Design note: we use the eye CORNERS, not the irises. Corners are fixed to
// the skull; irises move whenever you look somewhere else. Since the view
// should depend on where your eyes ARE (position), not where they LOOK (gaze),
// corners give a steadier position and a steadier distance estimate.

/** MediaPipe Face Landmarker indices. "Right"/"left" = the viewer's own right/left. */
export const EYE_LANDMARKS = {
  rightOuter: 33,
  rightInner: 133,
  leftInner: 362,
  leftOuter: 263,
  rightIris: 468, // kept for a later gaze feature; not used for position
  leftIris: 473,
};

/** Average adult interpupillary distance. Individuals vary roughly 54–74 mm. */
export const AVERAGE_IPD_MM = 63;

const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

/**
 * Measure the eyes in camera-pixel units.
 *
 * MediaPipe returns x and y normalized to 0..1 (of width and height) and a
 * relative depth z on "roughly the same scale as x", so we multiply z by the
 * frame width to put all three axes in pixels.
 *
 * @param {{x:number,y:number,z:number}[]} landmarks  one face from result.faceLandmarks
 * @param {number} width   video frame width in pixels
 * @param {number} height  video frame height in pixels
 */
export function measureEyes(landmarks, width, height) {
  const px = (i) => {
    const p = landmarks[i];
    return { x: p.x * width, y: p.y * height, z: p.z * width };
  };

  const rightEye = midpoint(px(EYE_LANDMARKS.rightOuter), px(EYE_LANDMARKS.rightInner));
  const leftEye = midpoint(px(EYE_LANDMARKS.leftInner), px(EYE_LANDMARKS.leftOuter));
  const center = midpoint(rightEye, leftEye);

  const dx = leftEye.x - rightEye.x;
  const dy = leftEye.y - rightEye.y;
  const dz = leftEye.z - rightEye.z;

  // When you turn your head, the eyes look closer together on camera, which
  // would wrongly read as "moved away". Adding the depth difference undoes
  // most of that. Step 1 shows both so you can compare them on your device.
  const spacing2d = Math.hypot(dx, dy);
  const spacing3d = Math.hypot(dx, dy, dz);
  const yawDegrees = (Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI;

  return { rightEye, leftEye, center, spacing2d, spacing3d, yawDegrees };
}

/**
 * Pinhole-camera estimate of the eye midpoint relative to the CAMERA, in mm.
 *   +x = viewer's right, +y = up, +z = distance from the camera.
 *
 * Uncalibrated: browsers don't report a camera's field of view, so this
 * assumes one. Calibration (a later step) replaces the guess.
 *
 * @param {ReturnType<typeof measureEyes>} eyes
 * @param {number} width
 * @param {number} height
 * @param {object} [options]
 * @param {number} [options.fovDegrees=65]  assumed field of view across the frame's LONG side
 * @param {number} [options.ipdMm=63]
 * @param {boolean} [options.correctForYaw=true]
 */
export function estimateEyePosition(eyes, width, height, { fovDegrees = 65, ipdMm = AVERAGE_IPD_MM, correctForYaw = true } = {}) {
  const focalPx = Math.max(width, height) / 2 / Math.tan((fovDegrees * Math.PI) / 360);
  const spacing = correctForYaw ? eyes.spacing3d : eyes.spacing2d;
  const z = (focalPx * ipdMm) / spacing;

  // The raw camera image is NOT mirrored: when you move to your right, you
  // move toward the left edge of the frame. Hence (center - point).
  const x = ((width / 2 - eyes.center.x) * z) / focalPx;
  const y = ((height / 2 - eyes.center.y) * z) / focalPx;

  return { x, y, z, focalPx };
}
