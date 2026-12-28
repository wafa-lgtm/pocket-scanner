// ID photo (صورة شمسية): 35 x 45 mm portrait, white background, 8 photos to print or one file.
import { canvas as makeCanvas, toBlob, loadImage, thumbnail } from './imaging.js';
import { loadFaceTools, findFace, personMask } from './face.js';
import { makePdf } from './pdf.js';

export const PHOTO_MM = { w: 35, h: 45 };
const TOP_MM = 4;    // free space above the hair
const HEAD_MM = 34;  // chin to top of the head (official forms ask for 32 to 36)
const MAX_TILT = 15;

const $ = (id) => document.getElementById(id);
let ui; // { ask, showSheet, toast, busy, retake, icon }

/* ---------- storage: a separate small database, so scans are never touched ---------- */

let dbPromise;
function db() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('pocket-scanner-idphotos', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('photos', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}
async function tx(mode, fn) {
  const t = (await db()).transaction('photos', mode);
  const req = fn(t.objectStore('photos'));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(req.result);
    t.onerror = t.onabort = () => reject(t.error || new Error('Storage is full'));
  });
}

/* ---------- picture work ---------- */

/** Where to place the frame so the head has the right size and position. x, y = centre in source px. */
function autoView(src, face, mask) {
  if (!face) {
    // No face found: largest 35 x 45 frame that fits.
    const pxPerMm = Math.min(src.width / PHOTO_MM.w, src.height / PHOTO_MM.h);
    return { x: src.width / 2, y: src.height / 2, pxPerMm, tilt: 0 };
  }
  const limit = (MAX_TILT * Math.PI) / 180;
  const tilt = Math.abs(face.roll) < limit ? face.roll : 0;
  const up = { x: Math.sin(tilt), y: -Math.cos(tilt) };
  // Top of the hair or headscarf, from the person mask, walking up from the eyes.
  let top = face.head * 0.5;
  if (mask) {
    const s = mask.width / src.width;
    for (; top < face.head * 0.75; top += face.head / 100) {
      const x = Math.round((face.eyes.x + up.x * top) * s), y = Math.round((face.eyes.y + up.y * top) * s);
      if (x < 0 || y < 0 || x >= mask.width || y >= mask.height || mask.data[y * mask.width + x] < 0.5) break;
    }
  }
  const pxPerMm = (top + face.head * 0.5) / HEAD_MM;
  const down = PHOTO_MM.h / 2 - TOP_MM - top / pxPerMm; // mm from eyes to the frame centre
  return { x: face.eyes.x - up.x * down * pxPerMm, y: face.eyes.y - up.y * down * pxPerMm, pxPerMm, tilt };
}

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const pass = (from, to, n, len, step, stride) => {
    for (let j = 0; j < n; j++) {
      const o = j * stride;
      let sum = 0, count = 0;
      for (let i = 0; i < Math.min(r, len); i++) { sum += from[o + i * step]; count++; }
      for (let i = 0; i < len; i++) {
        if (i + r < len) { sum += from[o + (i + r) * step]; count++; }
        if (i - r - 1 >= 0) { sum -= from[o + (i - r - 1) * step]; count--; }
        to[o + i * step] = sum / count;
      }
    }
  };
  pass(src, tmp, h, w, 1, w);
  pass(tmp, out, w, h, w, 1);
  return out;
}

/** Make the soft mask follow real edges in the picture (guided filter on brightness). */
function sharpenMask(p, luma, w, h, r, eps) {
  const mul = (a, b) => a.map((v, i) => v * b[i]);
  const mI = boxBlur(luma, w, h, r), mP = boxBlur(p, w, h, r);
  const cIP = boxBlur(mul(luma, p), w, h, r), cII = boxBlur(mul(luma, luma), w, h, r);
  const a = new Float32Array(p.length), b = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) {
    a[i] = (cIP[i] - mI[i] * mP[i]) / (cII[i] - mI[i] * mI[i] + eps);
    b[i] = mP[i] - a[i] * mI[i];
  }
  const mA = boxBlur(a, w, h, r), mB = boxBlur(b, w, h, r);
  return p.map((_, i) => Math.min(1, Math.max(0, mA[i] * luma[i] + mB[i])));
}

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The picture with its background replaced by white. Only the area around the photo is worked on. */
function whiteBackground(tools, src, view) {
  const pad = 1.35;
  const hw = (PHOTO_MM.w * view.pxPerMm * pad) / 2, hh = (PHOTO_MM.h * view.pxPerMm * pad) / 2;
  const x0 = Math.max(0, Math.floor(view.x - hw)), y0 = Math.max(0, Math.floor(view.y - hh));
  const x1 = Math.min(src.width, Math.ceil(view.x + hw)), y1 = Math.min(src.height, Math.ceil(view.y + hh));
  const sw = x1 - x0, sh = y1 - y0;
  if (sw < 40 || sh < 40) return null;

  // 1. Person mask at a moderate size, then follow the real edges.
  const ms = Math.min(1, 640 / Math.max(sw, sh));
  const small = makeCanvas(sw * ms, sh * ms);
  const W = small.width, H = small.height;
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, x0, y0, sw, sh, 0, 0, W, H);
  const mask = personMask(tools, small);
  const px = sctx.getImageData(0, 0, W, H).data;
  const n = W * H;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
  let alpha = mask.width === W && mask.height === H ? mask.data : new Float32Array(n).fill(1);
  alpha = sharpenMask(alpha, luma, W, H, Math.max(3, Math.round(W / 90)), 0.0008);
  for (let i = 0; i < n; i++) alpha[i] = smooth(0.12, 0.9, alpha[i]);

  // 2. Colour of the old background near each point, to remove its tint from hair edges.
  const wgt = new Float32Array(n);
  for (let i = 0; i < n; i++) wgt[i] = alpha[i] < 0.03 ? 1 : 0;
  const r = Math.round(W / 14);
  const bw = boxBlur(wgt, W, H, r);
  const back = [0, 1, 2].map((c) => {
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = wgt[i] * px[i * 4 + c];
    return boxBlur(v, W, H, r);
  });
  const info = makeCanvas(W, H), infoData = new ImageData(W, H);   // background colour
  const aC = makeCanvas(W, H), aData = new ImageData(W, H);        // mask
  for (let i = 0; i < n; i++) {
    const known = bw[i] > 0.002;
    for (let c = 0; c < 3; c++) {
      infoData.data[i * 4 + c] = known ? back[c][i] / bw[i] : px[i * 4 + c];
      aData.data[i * 4 + c] = alpha[i] * 255;
    }
    infoData.data[i * 4 + 3] = aData.data[i * 4 + 3] = 255;
  }
  info.getContext('2d').putImageData(infoData, 0, 0);
  aC.getContext('2d').putImageData(aData, 0, 0);

  // 3. Put it together at full size.
  const read = (from) => {
    const c = makeCanvas(sw, sh), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    if (from === src) ctx.drawImage(src, x0, y0, sw, sh, 0, 0, sw, sh); else ctx.drawImage(from, 0, 0, sw, sh);
    return { c, ctx, d: ctx.getImageData(0, 0, sw, sh) };
  };
  const out = read(src), b = read(info).d.data, m = read(aC).d.data, o = out.d.data;
  for (let i = 0; i < o.length; i += 4) {
    const a = m[i] / 255;
    if (a > 0.995) continue;
    for (let c = 0; c < 3; c++) {
      const own = a > 0.01 ? Math.min(255, Math.max(0, (o[i + c] - (1 - a) * b[i + c]) / Math.max(a, 0.15))) : 255;
      o[i + c] = a * own + (1 - a) * 255;
    }
  }
  out.ctx.putImageData(out.d, 0, 0);
  return { canvas: out.c, x: x0, y: y0 };
}

/** Draw the finished photo, w pixels wide. */
function draw(cur, w) {
  const h = Math.round((w * PHOTO_MM.h) / PHOTO_MM.w);
  const c = makeCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
  const { view } = cur.rec;
  const k = w / PHOTO_MM.w / view.pxPerMm;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(w / 2, h / 2);
  ctx.scale(k, k);
  ctx.rotate(-view.tilt);
  ctx.translate(-view.x, -view.y);
  if (cur.rec.white && cur.cut) ctx.drawImage(cur.cut.canvas, cur.cut.x, cur.cut.y);
  else ctx.drawImage(cur.src, 0, 0);
  if (cur.rec.light) {
    const lut = new Uint8ClampedArray(256);
    const gamma = 1 - cur.rec.light * 0.09;
    for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * (i / 255) ** gamma);
    const d = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) for (let j = 0; j < 3; j++) d.data[i + j] = lut[d.data[i + j]];
    ctx.putImageData(d, 0, 0);
  }
  return c;
}

/** Write the real print size (dots per inch) into a JPEG made by the browser. */
async function withDpi(blob, dpi) {
  const b = new Uint8Array(await blob.arrayBuffer());
  const jfif = b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46;
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0, 0];
  const rest = b.subarray(jfif ? 4 + (b[4] << 8) + b[5] : 2);
  return new Blob([new Uint8Array([0xff, 0xd8, ...app0]), rest], { type: 'image/jpeg' });
}

/** 8 photos, 4 across and 2 down, with thin cutting lines. Sizes in mm. */
function sheetOf8(cur, pageW, pageH, topMm) {
  const DPI = 300, MM = DPI / 25.4;
  const c = makeCanvas(pageW * MM, pageH * MM), ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  const w = Math.round(PHOTO_MM.w * MM), h = Math.round(PHOTO_MM.h * MM);
  const one = draw(cur, w);
  const left = Math.round((c.width - 4 * w) / 2), top = Math.round(topMm * MM);
  for (let i = 0; i < 8; i++) ctx.drawImage(one, left + (i % 4) * w, top + Math.floor(i / 4) * h, w, h);
  ctx.fillStyle = '#b9bdc9';
  for (let i = 0; i <= 4; i++) ctx.fillRect(left + i * w - 1, top, 2, 2 * h);
  for (let i = 0; i <= 2; i++) ctx.fillRect(left, top + i * h - 1, 4 * w, 2);
  return c;
}

/* ---------- screen ---------- */

let cur = null; // { rec, src, cut, face, tools }
let saveTimer, cutTimer, saved = [];
const urls = new Map();

function thumbUrl(rec) {
  if (!urls.has(rec.id)) urls.set(rec.id, URL.createObjectURL(rec.thumb));
  return urls.get(rec.id);
}

function renderSaved() {
  $('idpSaved').hidden = !saved.length;
  $('idpList').replaceChildren(...saved.map((rec, i) => {
    const b = document.createElement('button');
    b.className = 'idp-thumb';
    b.setAttribute('aria-label', `Open ID photo ${i + 1}`);
    b.style.backgroundImage = `url('${thumbUrl(rec)}')`;
    b.onclick = () => openSaved(rec);
    return b;
  }));
}

async function save() {
  clearTimeout(saveTimer);
  if (!cur) return;
  const { rec } = cur;
  rec.thumb = await toBlob(draw(cur, 210), 'image/jpeg', 0.85);
  if (urls.has(rec.id)) { URL.revokeObjectURL(urls.get(rec.id)); urls.delete(rec.id); }
  if (!saved.includes(rec)) saved.unshift(rec);
  renderSaved();
  try { await tx('readwrite', (s) => s.put(rec)); } catch (err) {
    console.error(err);
    ui.toast('This photo could not be kept in the app. Download it before you close.', 5000);
  }
}
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 700); };

function paint() {
  if (!cur) return;
  const box = $('idpCanvas');
  const w = Math.min(700, Math.max(280, Math.round(box.clientWidth * Math.min(2, devicePixelRatio || 1))));
  const c = draw(cur, w);
  box.width = c.width;
  box.height = c.height;
  box.getContext('2d').drawImage(c, 0, 0);
}

function syncControls() {
  const { rec } = cur;
  $('idpZoom').value = Math.round(100 * Math.log2(cur.base / rec.view.pxPerMm));
  $('idpTilt').value = Math.round(((rec.view.tilt - cur.baseTilt) * 1800) / Math.PI) / 10;
  $('idpLight').value = rec.light;
  document.querySelectorAll('[data-idp-bg]').forEach((b) => {
    b.setAttribute('aria-checked', String((b.dataset.idpBg === 'white') === rec.white));
    if (b.dataset.idpBg === 'white') b.disabled = !cur.tools;
  });
}

/** Messages about things that can make an office refuse the photo. */
function advise() {
  const { src, face, rec: { view } } = cur;
  let msg = '';
  const bottom = view.y + (PHOTO_MM.h / 2) * view.pxPerMm;
  if (!cur.tools) msg = 'Automatic framing could not start here (it needs internet the first time). Place the face by hand.';
  else if (!face) msg = 'No face found. Move the picture by hand, or take it again.';
  else if (face.count > 1) msg = 'More than one face in the picture. Only one person should be in it.';
  else if (Math.abs(face.turn) > 0.2) msg = 'The face is turned to the side. Take it again looking straight at the camera.';
  else if (bottom > src.height + 3 * view.pxPerMm) msg = 'The shoulders are cut off. Take it again from a little further away.';
  else if (view.pxPerMm < 7) msg = 'The face is small in this picture, so prints may look blurry. Take it again from closer.';
  $('idpNote').textContent = msg || 'Drag to move, pinch to zoom.';
  $('idpNote').classList.toggle('warn', !!msg);
}

function cutOut() {
  clearTimeout(cutTimer);
  if (!cur || !cur.tools || !cur.rec.white) return;
  try { cur.cut = whiteBackground(cur.tools, cur.src, cur.rec.view); } catch (err) { console.error(err); cur.cut = null; }
}

function changed() {
  syncControls();
  paint();
  saveSoon();
  clearTimeout(cutTimer);
  cutTimer = setTimeout(() => { cutOut(); paint(); advise(); }, 350); // moved: redo the edges for the new area
}

function show() {
  $('idp').hidden = false;
  document.body.style.overflow = 'hidden';
  syncControls();
  paint();
  advise();
}

function hide() {
  $('idp').hidden = true;
  document.body.style.overflow = '';
  clearTimeout(cutTimer);
  cur = null;
}

async function prepare(rec, src) {
  let tools = null;
  try { tools = await loadFaceTools(); } catch (err) { console.warn('Face tools not available', err); }
  let face = null, mask = null;
  if (tools) {
    try {
      const s = Math.min(1, 1024 / Math.max(src.width, src.height));
      const c = makeCanvas(src.width * s, src.height * s);
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      face = findFace(tools, c);
      if (face) {
        mask = personMask(tools, c);
        face = { ...face, head: face.head / s, eyes: { x: face.eyes.x / s, y: face.eyes.y / s } };
      }
    } catch (err) { console.error(err); tools = null; }
  }
  const auto = autoView(src, face, mask);
  cur = { rec, src, face, tools, cut: null, auto, base: auto.pxPerMm, baseTilt: auto.tilt };
  if (!rec.view) rec.view = { ...auto };
  if (!tools && !rec.thumb) rec.white = false;
  cutOut();
}

/** Start from a new picture (canvas). */
export async function newIdPhoto(src) {
  ui.busy(true, 'Preparing your photo…');
  await new Promise((r) => setTimeout(r, 40));
  try {
    const rec = {
      id: `idp-${Date.now()}`, created: Date.now(), view: null, white: true, light: 0,
      original: await toBlob(src, 'image/jpeg', 0.93),
    };
    await prepare(rec, src);
    cur.fresh = true;
    show();
    await save();
  } finally { ui.busy(false); }
}

async function openSaved(rec) {
  ui.busy(true, 'Opening…');
  try {
    const img = await loadImage(rec.original);
    const src = makeCanvas(img.naturalWidth, img.naturalHeight);
    src.getContext('2d').drawImage(img, 0, 0);
    await prepare(rec, src);
    show();
  } catch (err) {
    console.error(err);
    ui.toast(err.message || 'Could not open this photo.');
  } finally { ui.busy(false); }
}

/** Delete the open photo from the app. */
async function removeCurrent() {
  const { rec } = cur;
  clearTimeout(saveTimer);
  hide();
  saved = saved.filter((r) => r !== rec);
  renderSaved();
  await tx('readwrite', (s) => s.delete(rec.id)).catch(console.error);
}

function stamp() {
  const d = new Date(), p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function output(make) {
  ui.busy(true, 'Creating file…');
  await new Promise((r) => setTimeout(r, 40));
  try {
    cutOut();
    const [title, name, blob, note] = await make();
    const f = new File([blob], `${name} ${stamp()}.${blob.type === 'image/jpeg' ? 'jpg' : 'pdf'}`, { type: blob.type });
    ui.showSheet(title, [f], f, note);
  } catch (err) {
    console.error(err);
    ui.toast(err.message || 'Could not create the file.');
  } finally { ui.busy(false); }
}

async function print8() {
  const paper = await ui.ask({
    title: 'Print 8 photos', art: 'print', text: 'Each photo is 35 × 45 mm. Which paper will you use?',
    actions: [
      { label: 'Photo paper, 10 × 15 cm', value: 'photo', icon: 'image', style: 'primary' },
      { label: 'A4 page', value: 'a4', icon: 'a4' },
      { label: 'Cancel', value: null, style: 'ghost' },
    ],
  });
  if (!paper || !cur) return;
  await output(async () => {
    if (paper === 'photo') {
      const c = sheetOf8(cur, 150, 100, 5);
      return ['8 photos ready', '8 ID photos 10x15', await withDpi(await toBlob(c, 'image/jpeg', 0.94), 300),
        'print it on 10 × 15 cm photo paper, full size, then cut along the lines'];
    }
    const c = sheetOf8(cur, 210, 297, 15);
    const jpeg = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer());
    const pdf = makePdf([{ jpeg, width: c.width, height: c.height, pageSize: [595.28, 841.89] }], { title: '8 ID photos' });
    return ['8 photos ready', '8 ID photos A4', pdf, 'print at 100% ("actual size"), then cut along the lines'];
  });
}

async function single() {
  const size = await ui.ask({
    title: 'One photo for websites', art: 'image', text: 'A single picture to upload when you register online.',
    actions: [
      { label: 'Best quality', value: 'best', icon: 'image', style: 'primary' },
      { label: 'Small file, under 100 KB', value: 'small', icon: 'file' },
      { label: 'Cancel', value: null, style: 'ghost' },
    ],
  });
  if (!size || !cur) return;
  await output(async () => {
    if (size === 'best') return ['ID photo ready', 'ID photo', await withDpi(await toBlob(draw(cur, 827), 'image/jpeg', 0.94), 600)];
    const c = draw(cur, 413);
    let blob;
    for (const q of [0.92, 0.85, 0.75, 0.6, 0.45]) {
      blob = await withDpi(await toBlob(c, 'image/jpeg', q), 300);
      if (blob.size < 100_000) break;
    }
    return ['ID photo ready', 'ID photo small', blob];
  });
}

export async function initIdPhoto(options) {
  ui = options;
  const stage = $('idpFrame');
  const touches = new Map();
  let last = null;
  const measure = () => {
    const p = [...touches.values()];
    const x = p.reduce((s, q) => s + q.x, 0) / p.length, y = p.reduce((s, q) => s + q.y, 0) / p.length;
    return { x, y, spread: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
  };
  const clamp = (v) => {
    v.x = Math.min(cur.src.width, Math.max(0, v.x));
    v.y = Math.min(cur.src.height, Math.max(0, v.y));
    v.pxPerMm = Math.min(cur.base * 2, Math.max(cur.base / 2, v.pxPerMm));
  };
  stage.onpointerdown = (e) => {
    if (!cur) return;
    stage.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = measure();
    stage.classList.add('adjusting');
  };
  stage.onpointermove = (e) => {
    if (!cur || !touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = measure(), v = cur.rec.view;
    if (last.spread && now.spread) v.pxPerMm *= last.spread / now.spread;
    const k = (PHOTO_MM.w * v.pxPerMm) / stage.clientWidth;
    const dx = (now.x - last.x) * k, dy = (now.y - last.y) * k;
    v.x -= dx * Math.cos(v.tilt) - dy * Math.sin(v.tilt);
    v.y -= dx * Math.sin(v.tilt) + dy * Math.cos(v.tilt);
    clamp(v);
    last = now;
    changed();
  };
  stage.onpointerup = stage.onpointercancel = (e) => {
    touches.delete(e.pointerId);
    if (touches.size) last = measure(); else stage.classList.remove('adjusting');
  };
  for (const id of ['idpZoom', 'idpTilt']) {
    $(id).oninput = () => {
      const v = cur.rec.view;
      if (id === 'idpZoom') v.pxPerMm = cur.base / 2 ** ($(id).value / 100);
      else v.tilt = cur.baseTilt + ($(id).value * Math.PI) / 180;
      stage.classList.add('adjusting');
      changed();
    };
    $(id).onchange = () => stage.classList.remove('adjusting');
  }
  $('idpLight').oninput = () => { cur.rec.light = Number($('idpLight').value); paint(); saveSoon(); };
  document.querySelectorAll('[data-idp-bg]').forEach((b) => {
    b.onclick = () => { cur.rec.white = b.dataset.idpBg === 'white'; cutOut(); syncControls(); paint(); saveSoon(); };
  });
  $('idpAuto').onclick = () => { cur.rec.view = { ...cur.auto }; cur.rec.light = 0; changed(); };
  $('idpPrint').onclick = print8;
  $('idpSingle').onclick = single;
  $('idpDone').onclick = async () => { await save(); hide(); ui.toast('ID photo kept on the home screen. Open it anytime to print or download.', 4000); };
  $('idpRetake').onclick = async () => {
    // A picture just taken is replaced; one saved earlier is kept next to the new one.
    if (cur.fresh) await removeCurrent(); else { await save(); hide(); }
    ui.retake();
  };
  $('idpDelete').onclick = async () => {
    const ok = await ui.ask({
      title: 'Delete this ID photo?', art: 'trash', artStyle: 'danger', text: 'Files you already downloaded stay on your device.',
      actions: [{ label: 'Delete photo', value: true, icon: 'trash', style: 'primary' }, { label: 'Keep it', value: false, style: 'ghost' }],
    });
    if (ok) await removeCurrent();
  };
  window.addEventListener('resize', () => { if (cur) paint(); });
  try {
    saved = (await tx('readonly', (s) => s.getAll())).sort((a, b) => b.created - a.created);
    renderSaved();
  } catch (err) { console.error(err); }
}

/* ---------- live help while taking the photo ---------- */

/**
 * Watch the camera and say what to change. frame and the video box are in screen px.
 * say(text, state) with state 'wait' | 'fix' | 'good'. Returns a stop function.
 */
export function watchFace(video, getFrame, mirrored, say) {
  let stopped = false, timer = 0;
  (async () => {
    let tools;
    try { tools = await loadFaceTools(); } catch { return; } // the drawn guide still works
    const c = makeCanvas(10, 10), ctx = c.getContext('2d', { willReadFrequently: true });
    const look = () => {
      if (stopped) return;
      timer = setTimeout(look, 280);
      const frame = getFrame(), W = video.clientWidth, H = video.clientHeight, vw = video.videoWidth, vh = video.videoHeight;
      if (!frame || !vw || !W) return;
      const s = 360 / Math.max(W, H);
      const cover = Math.max(W / vw, H / vh);
      c.width = Math.round(W * s); c.height = Math.round(H * s);
      const dw = vw * cover * s, dh = vh * cover * s;
      ctx.save();
      if (mirrored()) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
      ctx.drawImage(video, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
      ctx.restore();
      let f;
      try { f = findFace(tools, c); } catch (err) { console.warn(err); stopped = true; return; }
      if (!f) return say('Put your face inside the oval', 'fix');
      if (f.count > 1) return say('Only one person in the picture', 'fix');
      const size = f.head / s / frame.h;                                   // aim: 34 of 45 mm = 0.75
      const ox = (f.eyes.x / s - (frame.x + frame.w / 2)) / frame.w;
      const oy = (f.eyes.y / s - (frame.y + frame.h * 0.46)) / frame.h;
      if (size < 0.5) return say('Come a little closer', 'fix');
      if (size > 0.92) return say('Move back a little', 'fix');
      if (Math.abs(ox) > 0.13) {
        const side = ox > 0 === mirrored() ? 'left' : 'right';
        return say(mirrored() ? `Move a little to the ${side}` : `Move the phone a little to the ${side}`, 'fix');
      }
      if (Math.abs(oy) > 0.13) return say(oy > 0 ? 'Lower the phone a little' : 'Raise the phone a little', 'fix');
      if (Math.abs(f.roll) > 0.12) return say('Keep your head straight', 'fix');
      if (Math.abs(f.turn) > 0.16) return say('Look straight at the camera', 'fix');
      const fs = f.head * 0.3;
      const d = ctx.getImageData(Math.max(0, f.eyes.x - fs), Math.max(0, f.eyes.y - fs / 2), Math.max(1, fs * 2), Math.max(1, fs * 2)).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
      if (sum / (d.length / 4) < 45) return say('Too dark. Face a window or a light', 'fix');
      return say('Perfect. Hold still and tap the button', 'good');
    };
    look();
  })();
  return () => { stopped = true; clearTimeout(timer); };
}
