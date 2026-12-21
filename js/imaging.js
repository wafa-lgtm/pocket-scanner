// Image helpers: loading, rotation, perspective crop, filters, edge detection.

const MAX_SIDE = 2400;   // keeps memory safe on phones (iOS canvas limits)

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function toBlob(c, type = 'image/jpeg', quality = 0.88) {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), type, quality));
}

/** Decode a Blob/File into an image element (browser applies EXIF rotation). */
export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This picture format cannot be opened in this browser (HEIC photos only open on Apple devices).'));
    };
    img.src = url;
  });
}

/** Load a picked file, downscale it and return a JPEG blob plus its size. */
export async function normalizeFile(file) {
  const img = await loadImage(file);
  const s = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = canvas(img.naturalWidth * s, img.naturalHeight * s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { blob: await toBlob(c, 'image/jpeg', 0.92), canvas: c };
}

/** Draw an image rotated by 0/90/180/270 degrees (clockwise) onto a new canvas. */
export function rotated(src, rotation) {
  const w = src.naturalWidth || src.width;
  const h = src.naturalHeight || src.height;
  const r = ((rotation % 360) + 360) % 360;
  const swap = r === 90 || r === 270;
  const c = canvas(swap ? h : w, swap ? w : h);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(src, -w / 2, -h / 2);
  return c;
}

/** Rotate normalized quad points 90° clockwise along with the image. */
export function rotateQuadCW(quad) {
  return quad.map(([x, y]) => [1 - y, x]).slice(-1).concat(quad.map(([x, y]) => [1 - y, x]).slice(0, -1));
}

export const FULL_QUAD = [[0, 0], [1, 0], [1, 1], [0, 1]]; // TL, TR, BR, BL

function isFull(quad) {
  return quad.every(([x, y], i) => Math.abs(x - FULL_QUAD[i][0]) < 1e-3 && Math.abs(y - FULL_QUAD[i][1]) < 1e-3);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Solve the 3x3 homography mapping the unit square corners to quad (pixel coords). */
function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [
    x1 - x0 + g * x1, x3 - x0 + h * x3, x0,
    y1 - y0 + g * y1, y3 - y0 + h * y3, y0,
    g, h, 1,
  ];
}

/**
 * Perspective-correct the region inside quad (normalized coords) of src canvas.
 * aspect (long side / short side) forces a known shape, e.g. A4 or an ID card.
 */
export function warp(src, quad, aspect = 0) {
  if (isFull(quad)) return src;
  const W = src.width, H = src.height;
  const q = quad.map(([x, y]) => [x * W, y * H]);
  let ow = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  let oh = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  if (aspect) {
    if (oh >= ow) oh = ow * aspect; else ow = oh * aspect;
  }
  const s = Math.min(1, MAX_SIDE / Math.max(ow, oh));
  ow = Math.max(1, Math.round(ow * s));
  oh = Math.max(1, Math.round(oh * s));

  const m = squareToQuad(q);
  const sdata = src.getContext('2d').getImageData(0, 0, W, H).data;
  const out = canvas(ow, oh);
  const octx = out.getContext('2d');
  const odata = octx.createImageData(ow, oh);
  const d = odata.data;

  for (let y = 0; y < oh; y++) {
    const v = (y + 0.5) / oh;
    for (let x = 0; x < ow; x++) {
      const u = (x + 0.5) / ow;
      const z = m[6] * u + m[7] * v + 1;
      let sx = (m[0] * u + m[1] * v + m[2]) / z - 0.5;
      let sy = (m[3] * u + m[4] * v + m[5]) / z - 0.5;
      if (sx < 0) sx = 0; else if (sx > W - 1) sx = W - 1;
      if (sy < 0) sy = 0; else if (sy > H - 1) sy = H - 1;
      const x0 = sx | 0, y0 = sy | 0;
      const x1 = x0 + 1 < W ? x0 + 1 : x0, y1 = y0 + 1 < H ? y0 + 1 : y0;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * W + x0) * 4, i10 = (y0 * W + x1) * 4;
      const i01 = (y1 * W + x0) * 4, i11 = (y1 * W + x1) * 4;
      const o = (y * ow + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sdata[i00 + c] + (sdata[i10 + c] - sdata[i00 + c]) * fx;
        const bot = sdata[i01 + c] + (sdata[i11 + c] - sdata[i01 + c]) * fx;
        d[o + c] = top + (bot - top) * fy;
      }
      d[o + 3] = 255;
    }
  }
  octx.putImageData(odata, 0, 0);
  return out;
}

export const PHOTO_FILTERS = [
  { id: 'original', label: 'Original' },
  { id: 'p-auto', label: 'Auto' },
  { id: 'p-vivid', label: 'Vivid' },
  { id: 'p-warm', label: 'Warm' },
  { id: 'p-cool', label: 'Cool' },
  { id: 'p-fade', label: 'Matte' },
  { id: 'p-mono', label: 'Mono' },
  { id: 'p-noir', label: 'Noir' },
];

// Per-pixel colour looks for photos.
const LOOKS = {
  'p-vivid': { contrast: 1.12, sat: 1.4 },
  'p-warm': { contrast: 1.04, sat: 1.08, mul: [1.07, 1.0, 0.88], add: [10, 4, -4] },
  'p-cool': { contrast: 1.04, sat: 1.02, mul: [0.9, 0.99, 1.08], add: [-4, 2, 12] },
  'p-fade': { contrast: 0.86, sat: 0.78, lift: 28, mul: [1.0, 0.99, 0.97] },
  'p-mono': { contrast: 1.08, sat: 0 },
  'p-noir': { contrast: 1.45, sat: 0, lift: -8 },
};

function photoLook(d, look) {
  const { contrast = 1, sat = 1, lift = 0, mul = [1, 1, 1], add = [0, 0, 0] } = look;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = (v - 128) * contrast + 128 + lift * (1 - v / 255);
  for (let p = 0; p < d.length; p += 4) {
    let r = d[p] * mul[0] + add[0], g = d[p + 1] * mul[1] + add[1], b = d[p + 2] * mul[2] + add[2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    d[p] = lut[clamp(r) | 0]; d[p + 1] = lut[clamp(g) | 0]; d[p + 2] = lut[clamp(b) | 0];
  }
}

/** Gentle automatic fix: per-channel levels (fixes colour casts), a bit more colour. */
function autoPhoto(d) {
  const n = d.length / 4;
  const ch = [0, 1, 2].map((c) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = d[i * 4 + c];
    return percentiles(a, 0.005, 0.995);
  });
  for (let p = 0; p < d.length; p += 4) {
    for (let c = 0; c < 3; c++) {
      const [lo, hi] = ch[c];
      const stretched = ((d[p + c] - lo) * 255) / Math.max(1, hi - lo);
      d[p + c] = clamp(d[p + c] * 0.3 + stretched * 0.7);
    }
    const l = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    for (let c = 0; c < 3; c++) d[p + c] = clamp(l + (d[p + c] - l) * 1.12);
  }
}

export const FILTERS = [
  { id: 'original', label: 'Original' },
  { id: 'enhance', label: 'Enhance' },
  { id: 'document', label: 'Document' },
  { id: 'gray', label: 'Grayscale' },
  { id: 'bw', label: 'B&W' },
];

/** Apply a filter; returns a new canvas (or the same one for 'original'). */
export function applyFilter(src, filter) {
  if (filter === 'original') return src;
  const w = src.width, h = src.height;
  const out = canvas(w, h);
  const ctx = out.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const n = w * h;

  const lum = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) lum[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];

  if (filter === 'p-auto') {
    autoPhoto(d);
  } else if (LOOKS[filter]) {
    photoLook(d, LOOKS[filter]);
  } else if (filter === 'enhance') {
    const [lo, hi] = percentiles(lum, 0.01, 0.99);
    const k = 255 / Math.max(1, hi - lo);
    for (let p = 0; p < d.length; p += 4) {
      for (let c = 0; c < 3; c++) d[p + c] = clamp((d[p + c] - lo) * k);
      // gentle saturation boost
      const l = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      for (let c = 0; c < 3; c++) d[p + c] = clamp(l + (d[p + c] - l) * 1.15);
    }
  } else if (filter === 'gray') {
    const [lo, hi] = percentiles(lum, 0.01, 0.99);
    const k = 255 / Math.max(1, hi - lo);
    for (let i = 0, p = 0; i < n; i++, p += 4) d[p] = d[p + 1] = d[p + 2] = clamp((lum[i] - lo) * k);
  } else if (filter === 'document' || filter === 'bw') {
    // Remove shadows: divide by an estimate of the bare paper brightness.
    const bg = paperBackground(lum, w, h);
    const norm = new Float32Array(n);
    for (let i = 0; i < n; i++) norm[i] = Math.min(255, (lum[i] / Math.max(1, bg[i])) * 255);
    if (filter === 'document') {
      const [lo] = percentiles(norm, 0.01, 0.99);
      const k = 255 / Math.max(1, 245 - lo);
      for (let i = 0, p = 0; i < n; i++, p += 4) {
        const v = Math.max(0, Math.min(1, ((norm[i] - lo) * k) / 255));
        d[p] = d[p + 1] = d[p + 2] = clamp(255 * Math.pow(v, 2.2)); // white paper, dark ink
      }
    } else {
      const t = Math.min(otsu(norm), 200);
      for (let i = 0, p = 0; i < n; i++, p += 4) d[p] = d[p + 1] = d[p + 2] = norm[i] > t ? 255 : 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function percentiles(arr, a, b) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < arr.length; i++) hist[arr[i] < 0 ? 0 : arr[i] > 255 ? 255 : arr[i] | 0]++;
  const lim = (q) => { let s = 0; const t = arr.length * q; for (let i = 0; i < 256; i++) { s += hist[i]; if (s >= t) return i; } return 255; };
  return [lim(a), lim(b)];
}

function otsu(arr) {
  const hist = new Float64Array(256);
  for (let i = 0; i < arr.length; i++) hist[arr[i] | 0]++;
  const total = arr.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; t = i; }
  }
  return t;
}

/**
 * Paper brightness map: the brightest values per block (text removed), spread to
 * neighbouring blocks, smoothed, then upsampled to full size.
 */
function paperBackground(lum, w, h) {
  const B = Math.max(12, Math.round(Math.max(w, h) / 48));
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  let grid = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      hist.fill(0);
      let cnt = 0;
      for (let y = gy * B; y < Math.min(h, (gy + 1) * B); y++) {
        for (let x = gx * B; x < Math.min(w, (gx + 1) * B); x++) { hist[lum[y * w + x] | 0]++; cnt++; }
      }
      // 95th percentile is robust to sensor noise but ignores text strokes
      let acc = 0, v = 255;
      for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= cnt * 0.05) { v = i; break; } }
      grid[gy * gw + gx] = v;
    }
  }
  const pass = (fn) => {
    const out = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const vals = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) vals.push(grid[yy * gw + xx]);
      }
      out[y * gw + x] = fn(vals);
    }
    grid = out;
  };
  pass((v) => Math.max(...v));                       // fill blocks fully covered by ink
  pass((v) => v.reduce((a, b) => a + b, 0) / v.length); // smooth
  pass((v) => v.reduce((a, b) => a + b, 0) / v.length);

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = fy | 0, y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / B - 0.5));
      const x0 = fx | 0, x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
      const a = grid[y0 * gw + x0] + (grid[y0 * gw + x1] - grid[y0 * gw + x0]) * tx;
      const b = grid[y1 * gw + x0] + (grid[y1 * gw + x1] - grid[y1 * gw + x0]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/** Fast box blur using an integral image. */
function boxBlur(src, w, h, r) {
  const integ = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      integ[(y + 1) * (w + 1) + x + 1] = integ[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = integ[y1 * (w + 1) + x1] - integ[y0 * (w + 1) + x1] - integ[y1 * (w + 1) + x0] + integ[y0 * (w + 1) + x0];
      out[y * w + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/**
 * Try to find a sheet of paper: the largest bright region that stands out from the
 * background. Returns normalized quad or null when not confident.
 */
export function detectDocument(src) {
  const S = 320;
  const s = Math.min(1, S / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * s)), h = Math.max(8, Math.round(src.height * s));
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  let lum = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) lum[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  lum = boxBlur(lum, w, h, 2);
  const t = otsu(lum);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = lum[i] > t ? 1 : 0;

  // Largest connected bright component (4-connectivity).
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let bestSize = 0, bestLabel = -1, cur = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i] || label[i] >= 0) continue;
    let sp = 0, size = 0;
    stack[sp++] = i; label[i] = cur;
    while (sp) {
      const j = stack[--sp]; size++;
      const x = j % w, y = (j / w) | 0;
      if (x > 0 && mask[j - 1] && label[j - 1] < 0) { label[j - 1] = cur; stack[sp++] = j - 1; }
      if (x < w - 1 && mask[j + 1] && label[j + 1] < 0) { label[j + 1] = cur; stack[sp++] = j + 1; }
      if (y > 0 && mask[j - w] && label[j - w] < 0) { label[j - w] = cur; stack[sp++] = j - w; }
      if (y < h - 1 && mask[j + w] && label[j + w] < 0) { label[j + w] = cur; stack[sp++] = j + w; }
    }
    if (size > bestSize) { bestSize = size; bestLabel = cur; }
    cur++;
  }
  const frac = bestSize / n;
  if (frac < 0.15 || frac > 0.93) return null;

  // Corner = component pixel most extreme along each diagonal.
  let tl = [0, 0, Infinity], tr = [0, 0, -Infinity], br = [0, 0, -Infinity], bl = [0, 0, Infinity];
  let touchesEdge = 0;
  for (let i = 0; i < n; i++) {
    if (label[i] !== bestLabel) continue;
    const x = i % w, y = (i / w) | 0;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesEdge++;
    const a = x + y, b = x - y;
    if (a < tl[2]) tl = [x, y, a];
    if (a > br[2]) br = [x, y, a];
    if (b > tr[2]) tr = [x, y, b];
    if (b < bl[2]) bl = [x, y, b];
  }
  // A page whose outline runs along the photo border is not well separated.
  if (touchesEdge > 2 * (w + h) * 0.5) return null;
  const quad = [tl, tr, br, bl].map(([x, y]) => [(x + 0.5) / w, (y + 0.5) / h]);
  // Sanity check: quad should cover most of the component (i.e. be roughly a rectangle).
  const area = polyArea(quad) * n;
  if (area < bestSize * 0.8 || area > bestSize * 1.35) return null;
  return quad;
}

function polyArea(q) {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

/** Full pipeline: original blob + settings -> processed JPEG blob and size. */
export async function renderPage(page, sourceImg) {
  const img = sourceImg || (await loadImage(page.original));
  const rot = rotated(img, page.rotation || 0);
  const cropped = warp(rot, page.quad || FULL_QUAD, page.aspect || 0);
  const filtered = applyFilter(cropped, page.filter || 'original');
  const blob = await toBlob(filtered, 'image/jpeg', 0.88);
  return { blob, width: filtered.width, height: filtered.height };
}

export async function thumbnail(blob, max = 360) {
  const img = await loadImage(blob);
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = canvas(img.naturalWidth * s, img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return toBlob(c, 'image/jpeg', 0.8);
}
