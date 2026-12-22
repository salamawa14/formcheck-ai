/**
 * Cross-platform Webcam & Mobile Camera helper with constraint fallbacks,
 * MediaRecorder MIME negotiation, and mobile permission diagnostics.
 */

export function isLikelyMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

export function canUseWebRtcCamera() {
  return Boolean(
    typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

export async function requestCameraStream({
  facingMode = 'environment',
  idealWidth = 640,
  idealHeight = 480,
} = {}) {
  if (!canUseWebRtcCamera()) {
    const err = new Error('WebRTC camera requires HTTPS or Chrome secure-origin flag on LAN IPs.');
    err.code = 'INSECURE_ORIGIN';
    throw err;
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: idealWidth },
        height: { ideal: idealHeight },
      },
      audio: false,
    });
  } catch (firstErr) {
    const name = firstErr?.name || '';
    const msg = (firstErr?.message || '').toLowerCase();

    // Desktop webcams or certain lenses may reject facingMode/resolution constraints; fallback to generic video: true
    if (
      name === 'OverconstrainedError' ||
      name === 'ConstraintNotSatisfiedError' ||
      name === 'NotFoundError'
    ) {
      try {
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (secondErr) {
        throw classifyCameraError(secondErr);
      }
    }

    throw classifyCameraError(firstErr);
  }
}

function classifyCameraError(rawErr) {
  const name = rawErr?.name || '';
  const msg = rawErr?.message || 'Unable to access camera.';
  const lower = msg.toLowerCase();

  const err = new Error(msg);
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    lower.includes('permission denied') ||
    lower.includes('not allowed')
  ) {
    err.code = 'PERMISSION_DENIED';
  } else if (name === 'NotReadableError' || lower.includes('in use')) {
    err.code = 'CAMERA_IN_USE';
  } else {
    err.code = 'CAMERA_ERROR';
  }
  return err;
}

export function pickRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}
