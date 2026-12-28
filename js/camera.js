// In-app camera: live preview with a guide frame shaped like what is being scanned.

let stream = null;
let track = null;

export function cameraSupported() {
  return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

/** facing: 'environment' (back camera) or 'user' (selfie camera). */
export async function startCamera(video, facing = 'environment') {
  stopCamera(video);
  const tries = [
    { facingMode: { ideal: facing }, width: { ideal: 3840 }, height: { ideal: 2160 } },
    { facingMode: { ideal: facing } },
    true,
  ];
  let lastErr;
  for (const v of tries) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: v, audio: false });
      break;
    } catch (err) {
      lastErr = err;
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) break;
    }
  }
  if (!stream) throw lastErr || new Error('Camera not available');
  track = stream.getVideoTracks()[0];
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play().catch(() => {});
  if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  // Continuous focus where the browser allows it.
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch { /* not supported */ }
}

export function stopCamera(video) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  track = null;
  if (video) video.srcObject = null;
}

export function torchSupported() {
  try { return !!(track && track.getCapabilities && track.getCapabilities().torch); } catch { return false; }
}

export async function setTorch(on) {
  if (!track) return false;
  try { await track.applyConstraints({ advanced: [{ torch: on }] }); return true; } catch { return false; }
}

/**
 * Size of the guide frame (in CSS px, relative to the preview box) for a frame
 * aspect ratio (width / height). area = {x, y, w, h} free space for the frame.
 */
export function frameRect(aspect, area, fill = 0.86) {
  let w = area.w * fill;
  let h = w / aspect;
  if (h > area.h * fill) { h = area.h * fill; w = h * aspect; }
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/** Map a rect on screen (preview box coords) to normalized coords of the video frame (object-fit: cover). */
export function screenRectToVideo(rect, video) {
  const cw = video.clientWidth, ch = video.clientHeight;
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.max(cw / vw, ch / vh);
  const ox = (cw - vw * s) / 2, oy = (ch - vh * s) / 2;
  const nx = (x) => Math.min(1, Math.max(0, (x - ox) / s / vw));
  const ny = (y) => Math.min(1, Math.max(0, (y - oy) / s / vh));
  const x0 = nx(rect.x), y0 = ny(rect.y), x1 = nx(rect.x + rect.w), y1 = ny(rect.y + rect.h);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** Grab the current video frame as a canvas, at most maxSide px on its long side. */
export async function grabFrame(video, maxSide = 2400) {
  // Full-resolution still where available (Android Chrome); otherwise the video frame.
  let source = video;
  let sw = video.videoWidth, sh = video.videoHeight;
  if (track && 'ImageCapture' in window) {
    try {
      const bmp = await new window.ImageCapture(track).grabFrame();
      source = bmp; sw = bmp.width; sh = bmp.height;
    } catch { /* fall back to the video element */ }
  }
  const s = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * s);
  c.height = Math.round(sh * s);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  if (source.close) source.close();
  return c;
}
