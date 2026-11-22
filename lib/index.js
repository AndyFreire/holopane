// holopane: head-coupled perspective for the web.
// Engine-agnostic API. For Three.js, import { Holopane } from 'holopane/three'.

export { HolopaneView, DEFAULT_ASSETS } from './HolopaneView.js';
export { offAxisFrustum } from './projection/frustum.js';
export { HeadTracker } from './tracking/headTracker.js';
export { measureEyes, estimateEyePosition, EYE_LANDMARKS, AVERAGE_IPD_MM } from './tracking/eyeGeometry.js';
export { describeCameraError, isInAppBrowser } from './tracking/faceTracker.js';
export { describeWindow, detectDeviceKind } from './display/screenModel.js';
export { OneEuroFilter, OneEuroFilter3 } from './filters/oneEuro.js';
export { PointerFallback } from './fallback/pointer.js';
export { TiltFallback, tiltToEye } from './fallback/tilt.js';
export { Turntable } from './controls/turntable.js';
