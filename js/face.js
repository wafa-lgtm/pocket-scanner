// Finds the face and cuts out the person, on the device (MediaPipe, loaded only when needed).

const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
let loading = null;

/** Load the models once. Rejects if this browser cannot run them. */
export function loadFaceTools() {
  if (!loading) {
    loading = (async () => {
      const { FaceDetector, ImageSegmenter } = await import('../vendor/mediapipe/vision_bundle.mjs');
      const files = { wasmLoaderPath: `${BASE}vision_wasm_internal.js`, wasmBinaryPath: `${BASE}vision_wasm_internal.wasm` };
      const detector = await FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${BASE}blaze_face_short_range.tflite`, delegate: 'CPU' },
        runningMode: 'IMAGE', minDetectionConfidence: 0.5,
      });
      const segmenter = await ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${BASE}selfie_segmenter.tflite`, delegate: 'CPU' },
        runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
      });
      return { detector, segmenter };
    })();
    loading.catch(() => { loading = null; }); // allow another try (e.g. it was offline)
  }
  return loading;
}

/** Run the detector on a square part of the canvas; results in canvas pixels, largest face first. */
function detectIn(detector, canvas, x, y, side) {
  const c = document.createElement('canvas');
  c.width = c.height = Math.round(Math.min(512, Math.max(192, side)));
  const ctx = c.getContext('2d');
  ctx.drawImage(canvas, x, y, side, side, 0, 0, c.width, c.height);
  return detector.detect(c).detections
    .filter((d) => d.boundingBox && d.keypoints.length >= 4)
    .map((d) => ({ size: (d.boundingBox.width / c.width) * side, points: d.keypoints.map((k) => ({ x: x + k.x * side, y: y + k.y * side })) }))
    .sort((p, q) => q.size - p.size);
}

function measure(points) {
  let [a, b] = points;
  const [, , nose, mouth] = points;
  if (a.x > b.x) [a, b] = [b, a];
  const eyes = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const gap = Math.hypot(b.x - a.x, b.y - a.y);
  const drop = Math.hypot(mouth.x - eyes.x, mouth.y - eyes.y);
  return {
    eyes,
    roll: Math.atan2(b.y - a.y, b.x - a.x),
    turn: ((nose.x - eyes.x) * (b.x - a.x) + (nose.y - eyes.y) * (b.y - a.y)) / (gap * gap || 1),
    head: (3.65 * gap + 3.2 * drop) / 2,
  };
}

/**
 * Largest face in a canvas, in canvas pixels, or null.
 * head = estimated height from chin to top of the head; roll in radians; turn: 0 = looking straight.
 */
export function findFace({ detector }, canvas) {
  const { width: W, height: H } = canvas;
  const long = Math.max(W, H), short = Math.min(W, H);
  let found = detectIn(detector, canvas, (W - long) / 2, (H - long) / 2, long);
  // The detector misses small faces, so look closer, starting in the middle.
  for (const part of [0.75, 0.5]) {
    if (found.length) break;
    const side = short * part;
    for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.25, 0.4], [0.75, 0.4]]) {
      found = detectIn(detector, canvas, W * fx - side / 2, H * fy - side / 2, side);
      if (found.length) break;
    }
  }
  if (!found.length) return null;
  const count = found.filter((f) => f.size > found[0].size * 0.5).length;
  let face = measure(found[0].points);
  // Measure again on a close-up: the eye line is much more exact.
  const side = face.head * 1.9;
  const closer = detectIn(detector, canvas, face.eyes.x - side / 2, face.eyes.y - side * 0.45, side)[0];
  if (closer && closer.size > found[0].size * 0.6) face = measure(closer.points);
  return { ...face, count };
}

/** How much each pixel belongs to the person (0..1), same size as the canvas. */
export function personMask({ segmenter }, canvas) {
  const res = segmenter.segment(canvas);
  const mask = res.confidenceMasks[res.confidenceMasks.length - 1];
  const out = { data: mask.getAsFloat32Array().slice(), width: mask.width, height: mask.height };
  res.close();
  return out;
}
