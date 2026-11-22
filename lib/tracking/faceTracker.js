// Camera + MediaPipe plumbing. Nothing here knows about 3D or projection:
// it opens the front camera, loads the face model, and calls you once per
// new camera frame. Later steps build the eye-position estimate on top.

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

/**
 * Load MediaPipe Face Landmarker, preferring the GPU and falling back to CPU.
 *
 * @param {object} options
 * @param {string} options.wasmPath   Folder holding vision_wasm_internal.{js,wasm}
 * @param {string} options.modelPath  URL of face_landmarker.task
 * @param {'GPU'|'CPU'} [options.delegate='GPU']  Preferred backend
 * @returns {Promise<{ landmarker: FaceLandmarker, delegate: 'GPU'|'CPU' }>}
 */
export async function loadFaceLandmarker({ wasmPath, modelPath, delegate = 'GPU' }) {
  const fileset = await FilesetResolver.forVisionTasks(wasmPath);

  const create = (backend) =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelPath, delegate: backend },
      runningMode: 'VIDEO',
      numFaces: 1, // one viewer at a time (a known, documented limitation)
      outputFaceBlendshapes: false, // expressions: not needed, costs time
      outputFacialTransformationMatrixes: false,
    });

  if (delegate === 'GPU') {
    try {
      return { landmarker: await create('GPU'), delegate: 'GPU' };
    } catch (error) {
      console.warn('[holopane] GPU delegate failed, falling back to CPU.', error);
    }
  }
  return { landmarker: await create('CPU'), delegate: 'CPU' };
}

/**
 * Open the front ("user-facing") camera and attach it to a <video> element.
 * Low resolution on purpose: the face model works on small crops anyway, and
 * smaller frames mean less copying, lower latency and less heat on phones.
 * 60 fps is requested to cut latency; cameras that can't do it give their
 * best (most laptop webcams: 30).
 *
 * @param {HTMLVideoElement} video
 * @returns {Promise<{ stream: MediaStream, settings: MediaTrackSettings }>}
 */
export async function startCamera(video, { width = 640, height = 480, frameRate = 60 } = {}) {
  if (!window.isSecureContext) {
    throw Object.assign(new Error('insecure'), { name: 'InsecureContextError' });
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('no getUserMedia'), { name: 'NoCameraApiError' });
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: 'user',
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: frameRate },
    },
  });

  // iOS Safari: without playsinline + muted the video goes fullscreen or never plays.
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  video.muted = true;
  video.srcObject = stream;

  await new Promise((resolve) => {
    if (video.readyState >= 1) resolve();
    else video.addEventListener('loadedmetadata', resolve, { once: true });
  });
  await video.play();

  const [track] = stream.getVideoTracks();
  return { stream, settings: track.getSettings() };
}

/** Stop every track so the camera light turns off. */
export function stopCamera(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Call `callback(now, metadata)` once for every new camera frame.
 * Uses requestVideoFrameCallback where available (Chrome, Edge, Safari 15.4+),
 * which never processes the same frame twice and exposes capture timestamps
 * for latency measurement. Falls back to requestAnimationFrame elsewhere.
 *
 * @returns {() => void} call it to stop
 */
export function onEachVideoFrame(video, callback) {
  let active = true;
  let handle = 0;

  const run = (now, metadata) => {
    try {
      callback(now, metadata);
    } catch (error) {
      console.error('[holopane] frame callback failed', error);
    }
  };

  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    const step = (now, metadata) => {
      if (!active) return;
      handle = video.requestVideoFrameCallback(step);
      run(now, metadata);
    };
    handle = video.requestVideoFrameCallback(step);
    return () => {
      active = false;
      video.cancelVideoFrameCallback(handle);
    };
  }

  let lastVideoTime = -1;
  const step = (now) => {
    if (!active) return;
    handle = requestAnimationFrame(step);
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      run(now, null);
    }
  };
  handle = requestAnimationFrame(step);
  return () => {
    active = false;
    cancelAnimationFrame(handle);
  };
}

/** Turn a camera error into a sentence a non-technical visitor can act on. */
export function describeCameraError(error) {
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);

  switch (error?.name) {
    case 'InsecureContextError':
      return 'The camera only works on secure (https://) pages. Open the https:// link instead.';
    case 'NoCameraApiError':
      return "This browser doesn't give websites camera access. If you opened this link inside an app, open it in Safari or Chrome instead.";
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      if (isIOS) {
        return 'Camera access was blocked. Tap "aA" in the address bar → Website Settings → Camera → Allow, then reload. (Also check Settings → Safari → Camera.)';
      }
      if (isAndroid) {
        return 'Camera access was blocked. Tap the icon left of the address bar → Permissions → Camera → Allow, then reload.';
      }
      return "Camera access was blocked. Click the camera or lock icon in the address bar, allow the camera, then reload.";
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No front-facing camera was found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The camera is busy. Close other apps or tabs that might be using it (video calls, other camera pages), then reload.';
    default:
      return `The camera couldn't start (${error?.name || 'unknown error'}: ${error?.message || 'no details'}).`;
  }
}

/** True for in-app browsers (LinkedIn, Instagram, Facebook…) that often block the camera. */
export function isInAppBrowser() {
  return /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\/|MicroMessenger|Snapchat|TikTok|musical_ly|Twitter/i.test(
    navigator.userAgent,
  );
}
