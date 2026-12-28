import { store } from './store.js';
import {
  normalizeFile, loadImage, rotated, rotateQuadCW, warp, applyFilter, detectDocument,
  renderPage, thumbnail, canvas as makeCanvas, toBlob, FULL_QUAD, FILTERS, PHOTO_FILTERS,
} from './imaging.js';
import { makePdf } from './pdf.js';
import { makeDocx } from './docx.js';
import { makeZip } from './zip.js';
import {
  initLink, myCode, formatCode, myName, setMyName, linkedDevices, forgetDevice, linkUrl,
  linkWith, sendFiles, setAcceptNewLinks, scanQr,
} from './link.js';
import qrcode from '../vendor/qrcode.mjs';
import { cameraSupported, startCamera, stopCamera, torchSupported, setTorch, frameRect, screenRectToVideo, grabFrame } from './camera.js';
import { initIdPhoto, newIdPhoto, watchFace } from './idphoto.js';

const $ = (id) => document.getElementById(id);
const els = {
  empty: $('empty'), docSection: $('docSection'), pages: $('pages'), docName: $('docName'),
  clearBtn: $('clearBtn'),
  cameraInput: $('cameraInput'), galleryInput: $('galleryInput'), pageSize: $('pageSize'),
  editor: $('editor'), stage: $('stage'), stageCanvas: $('stageCanvas'), stageBusy: $('stageBusy'),
  filterList: $('filterList'), edHint: $('edHint'),
  sheet: $('sheet'), sheetTitle: $('sheetTitle'), sheetInfo: $('sheetInfo'), sheetHelp: $('sheetHelp'),
  shareBtn: $('shareBtn'), downloadBtn: $('downloadBtn'), sendTo: $('sendTo'),
  toast: $('toast'), busy: $('busy'), busyText: $('busyText'),
};

let pages = [];
const thumbUrls = new Map();

/* ---------- helpers ---------- */

function uid() {
  return (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

let toastTimer;
function toast(msg, ms = 3200) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

function busy(on, text = 'Working…') {
  els.busyText.textContent = text;
  els.busy.hidden = !on;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function defaultName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `Scan ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
}

function fileBase() {
  const n = (els.docName.value || '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ');
  return n || defaultName();
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/* ---------- page list ---------- */

const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;

function addCard() {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.className = 'add-card';
  b.innerHTML = `${icon('plus')}<span>Add page</span>`;
  b.onclick = () => els.cameraInput.click();
  li.append(b);
  return li;
}

function thumbUrl(page) {
  let entry = thumbUrls.get(page.id);
  if (!entry || entry.blob !== page.thumb) {
    if (entry) URL.revokeObjectURL(entry.url);
    entry = { blob: page.thumb, url: URL.createObjectURL(page.thumb) };
    thumbUrls.set(page.id, entry);
  }
  return entry.url;
}

function render() {
  const has = pages.length > 0;
  els.empty.hidden = has;
  els.docSection.hidden = !has;
  $('pageCount').textContent = `${pages.length} page${pages.length === 1 ? '' : 's'}`;

  els.pages.replaceChildren(...pages.map((page, i) => {
    const li = document.createElement('li');
    li.className = 'page-card';
    li.innerHTML = `
      <button class="page-thumb" aria-label="Edit page ${i + 1}" style="background-image:url('${thumbUrl(page)}')">
        <span class="page-num">${i + 1}</span>
      </button>
      <div class="page-actions">
        <button class="left" aria-label="Move earlier" ${i === 0 ? 'disabled' : ''}>${icon('left')}</button>
        <button class="edit" aria-label="Edit">${icon('edit')}</button>
        <button class="del" aria-label="Delete page">${icon('trash')}</button>
        <button class="right" aria-label="Move later" ${i === pages.length - 1 ? 'disabled' : ''}>${icon('right')}</button>
      </div>`;
    li.querySelector('.page-thumb').onclick = () => openEditor(page);
    li.querySelector('.edit').onclick = () => openEditor(page);
    li.querySelector('.del').onclick = () => deletePage(page);
    li.querySelector('.left').onclick = () => movePage(i, -1);
    li.querySelector('.right').onclick = () => movePage(i, 1);
    return li;
  }), addCard());

  for (const id of [...thumbUrls.keys()]) {
    if (!pages.some((p) => p.id === id)) { URL.revokeObjectURL(thumbUrls.get(id).url); thumbUrls.delete(id); }
  }
}

async function movePage(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= pages.length) return;
  [pages[i], pages[j]] = [pages[j], pages[i]];
  pages.forEach((p, k) => { p.order = k; });
  render();
  await store.putMany([pages[i], pages[j]]);
}

async function deletePage(page) {
  const ok = await ask({
    title: 'Delete this page?', art: 'trash', artStyle: 'danger',
    actions: [{ label: 'Delete page', value: true, icon: 'trash', style: 'primary' }, { label: 'Keep it', value: false, style: 'ghost' }],
  });
  if (!ok) return;
  pages = pages.filter((p) => p !== page);
  render();
  await store.remove(page.id);
}

els.clearBtn.onclick = async () => {
  const ok = await ask({
    title: 'Start a new scan?',
    text: `The ${pages.length} current page${pages.length === 1 ? '' : 's'} will be removed. Save them first if you need them.`,
    art: 'trash', artStyle: 'danger',
    actions: [{ label: 'Start new scan', value: true, style: 'primary' }, { label: 'Cancel', value: false, style: 'ghost' }],
  });
  if (!ok) return;
  pages = [];
  await store.clear();
  els.docName.value = defaultName();
  localStorage.setItem('docName', els.docName.value);
  render();
};

els.docName.addEventListener('input', () => localStorage.setItem('docName', els.docName.value));
els.pageSize.addEventListener('change', () => localStorage.setItem('pageSize', els.pageSize.value));

/* ---------- adding pictures ---------- */

/* Scan modes: what is being scanned decides crop shape, default look and the flow. */
const A4 = 297 / 210;
const MODES = {
  a4: { action: 'Scan an A4 document', label: 'A4 document', chip: 'A4 document', icon: 'a4', kind: 'pages', autoCrop: true, filter: 'document', aspect: A4 },
  paper: { action: 'Scan any paper', label: 'Any paper', chip: 'Any paper', icon: 'paper', kind: 'pages', autoCrop: true, filter: 'enhance' },
  id: { action: 'Scan an ID card', label: 'ID card', chip: 'ID card', icon: 'id', kind: 'id', autoCrop: true, filter: 'enhance', aspect: 85.6 / 54 },
  passport: { action: 'Scan a passport', label: 'Passport', chip: 'Passport', icon: 'passport', kind: 'passport', autoCrop: true, filter: 'enhance', aspect: 125 / 88 },
  idphoto: { action: 'Take an ID photo', label: 'ID photo', chip: 'ID photo', icon: 'portrait', kind: 'idphoto', autoCrop: false },
  receipt: { action: 'Scan a receipt', label: 'Receipt', chip: 'Receipt', icon: 'receipt', kind: 'pages', autoCrop: true, filter: 'document' },
  photo: { action: 'Take a photo', label: 'Photo', chip: 'Photo', icon: 'image', kind: 'photo', autoCrop: false, filter: 'p-auto' },
};
let mode = localStorage.getItem('mode') || 'a4';
if (mode === 'document') mode = 'a4';
if (!MODES[mode]) mode = 'a4';

$('modeStrip').replaceChildren(...Object.entries(MODES).map(([k, m]) => {
  const b = document.createElement('button');
  b.className = 'mode-chip';
  b.dataset.mode = k;
  b.setAttribute('role', 'radio');
  b.innerHTML = `${icon(m.icon)}<span></span>`;
  b.lastChild.textContent = m.chip;
  b.onclick = () => setMode(k, true);
  return b;
}));

function setMode(m, fromStrip = false) {
  mode = m;
  localStorage.setItem('mode', m);
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
  document.querySelectorAll('.mode-card').forEach((c) => c.classList.toggle('is-active', c.dataset.start === m));
  const label = MODES[m].action;
  $('cameraBtn').setAttribute('aria-label', label);
  const heroText = $('heroStartText');
  if (heroText) heroText.textContent = label;
  $('shutterIcon').innerHTML = `<use href="#i-${m === 'photo' || m === 'idphoto' ? 'camera' : 'scan'}"/>`;
  const chip = document.querySelector(`.mode-chip[data-mode="${m}"]`);
  if (chip && fromStrip) chip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
}
setMode(mode);

/* ---------- starting a scan ---------- */

function startScan(m = mode) {
  setMode(m);
  if (cameraSupported()) openCam();
  else openPhoneCamera();
}
function openPhoneCamera() {
  els.cameraInput.setAttribute('capture', MODES[mode].kind === 'idphoto' && cam.facing === 'user' ? 'user' : 'environment');
  els.cameraInput.click();
}
function openGallery() {
  els.galleryInput.multiple = !['passport', 'idphoto'].includes(MODES[mode].kind);
  els.galleryInput.click();
}

document.querySelectorAll('[data-action="camera"]').forEach((b) => { b.onclick = () => startScan(); });
document.querySelectorAll('[data-action="gallery"]').forEach((b) => {
  b.onclick = () => {
    if (b.classList.contains('t-imgpdf')) setMode('paper');
    openGallery();
  };
});
document.querySelectorAll('[data-start]').forEach((b) => {
  b.onclick = () => {
    const chip = document.querySelector(`.mode-chip[data-mode="${b.dataset.start}"]`);
    if (chip) chip.scrollIntoView({ inline: 'center', block: 'nearest' });
    startScan(b.dataset.start);
  };
});
$('heroStart').onclick = () => startScan();

// Phone camera (fallback when the in-app camera is not available) and imported pictures.
els.cameraInput.onchange = async () => {
  const files = [...els.cameraInput.files];
  els.cameraInput.value = '';
  if (files.length) await importFiles(files);
};
els.galleryInput.onchange = async () => {
  const files = [...els.galleryInput.files];
  els.galleryInput.value = '';
  if (files.length) await importFiles(files);
};

/** Simple question sheet. Resolves with the chosen action's value (null if dismissed). */
function ask({ title, text = '', art = '', artStyle = '', actions }) {
  return new Promise((resolve) => {
    const sheet = $('prompt');
    $('promptTitle').textContent = title;
    $('promptText').textContent = text;
    $('promptText').hidden = !text;
    $('promptArt').innerHTML = art ? `<div class="art-badge ${artStyle}">${icon(art)}</div>` : '';
    const done = (v) => { sheet.hidden = true; sheet.onclick = null; resolve(v); };
    $('promptActions').replaceChildren(...actions.map((a) => {
      const b = document.createElement('button');
      b.className = `btn ${a.style || 'soft'} big`;
      b.innerHTML = `${a.icon ? icon(a.icon) : ''}<span></span>`;
      b.querySelector('span').textContent = a.label;
      b.onclick = () => done(a.value);
      return b;
    }));
    sheet.onclick = (e) => { if (e.target === sheet) done(null); };
    sheet.hidden = false;
  });
}

/* ---------- batch of scans (shots) ---------- */

let shots = [];
let procChain = Promise.resolve();

function shotLabel(i) {
  const kind = MODES[mode].kind;
  if (kind === 'id') return i === 0 ? 'Front' : 'Back';
  if (kind === 'passport') return 'Photo page';
  return String(i + 1);
}

function queueProcess(shot) {
  shot.ready = (procChain = procChain.then(async () => {
    if (!shots.includes(shot)) return;
    await processPage(shot);
    if (shot.thumbUrl) URL.revokeObjectURL(shot.thumbUrl);
    shot.thumbUrl = URL.createObjectURL(shot.thumb);
    if (!$('review').hidden) renderReview();
  }).catch((err) => { console.error(err); shot.failed = true; }));
  return shot.ready;
}

function newShot(blob, quad) {
  const m = MODES[mode];
  return { id: uid(), original: blob, rotation: 0, quad, filter: m.filter, aspect: m.aspect || 0 };
}

function polyArea(q) {
  let a = 0;
  for (let i = 0; i < q.length; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

/** Use the detected page edges only if they agree with where the person placed it. */
function pickQuad(detected, frameQuad) {
  if (!detected) return frameQuad;
  const xs = detected.map((p) => p[0]), ys = detected.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const [f0, , f2] = frameQuad;
  const inside = cx > f0[0] && cx < f2[0] && cy > f0[1] && cy < f2[1];
  const ratio = polyArea(detected) / Math.max(1e-6, polyArea(frameQuad));
  return inside && ratio > 0.3 && ratio < 1.8 ? detected : frameQuad;
}

async function importFiles(files) {
  const m = MODES[mode];
  if (m.kind === 'idphoto') {
    busy(true, 'Opening picture…');
    try {
      const { canvas } = await normalizeFile(files[0]);
      if (!$('cam').hidden) closeCam();
      await newIdPhoto(canvas);
    } catch (err) {
      console.error(err);
      toast(err.message || 'Could not open that picture.', 5000);
    } finally { busy(false); }
    return;
  }
  if (m.kind === 'id') files = files.slice(0, Math.max(0, 2 - shots.length));
  if (m.kind === 'passport') { shots = []; files = files.slice(0, 1); }
  for (let i = 0; i < files.length; i++) {
    busy(true, files.length > 1 ? `Opening picture ${i + 1} of ${files.length}…` : 'Opening picture…');
    await nextFrame();
    try {
      const { blob, canvas } = await normalizeFile(files[i]);
      const shot = newShot(blob, (m.autoCrop && detectDocument(canvas)) || FULL_QUAD);
      shots.push(shot);
      queueProcess(shot);
    } catch (err) {
      console.error(err);
      toast(err.message || 'Could not open that picture.', 5000);
    }
  }
  busy(false);
  if (!$('cam').hidden) closeCam();
  if (shots.length) openReview();
}

/* ---------- in-app camera ---------- */

const GHOSTS = {
  idphoto: '<svg viewBox="0 0 350 450" preserveAspectRatio="none"><ellipse class="g" cx="175" cy="210" rx="122" ry="170"/><path class="g" d="M120 365c-4 32-22 42-52 50-28 8-46 18-52 35M230 365c4 32 22 42 52 50 28 8 46 18 52 35"/><path class="g" d="M95 200h36M219 200h36" stroke-dasharray="4 9"/></svg>',
  a4: '<svg viewBox="0 0 210 297" preserveAspectRatio="none"><path class="g" d="M24 34h90M24 58h162M24 74h162M24 90h150M24 114h162M24 130h162M24 146h120M24 170h162M24 186h162M24 202h140M24 250h70M140 250h46"/></svg>',
  paper: '<svg viewBox="0 0 300 400" preserveAspectRatio="none"><path class="g" d="M40 70c40-8 120-10 200-4M40 110c50-6 150-6 220 0M40 150c60-4 120-4 180 0M40 190c50-6 150-6 210 0M40 230c40-4 100-4 150 0"/></svg>',
  idFront: '<svg viewBox="0 0 856 540" preserveAspectRatio="none"><path class="g" d="M40 90h776"/><rect class="gf" x="60" y="140" width="220" height="300" rx="18"/><circle class="g" cx="170" cy="250" r="48"/><path class="g" d="M95 410c16-56 50-84 75-84s59 28 75 84"/><path class="g" d="M330 175h300M330 245h420M330 315h360M330 385h260"/><text class="gt" x="60" y="70">FRONT</text></svg>',
  idBack: '<svg viewBox="0 0 856 540" preserveAspectRatio="none"><rect class="gf" x="0" y="60" width="856" height="100"/><path class="g" d="M60 230h500M60 290h420M60 350h460"/><path class="g" d="M600 420v70M616 420v70M628 420v70M648 420v70M660 420v70M676 420v70M700 420v70M712 420v70M730 420v70M748 420v70M766 420v70M790 420v70"/><text class="gt" x="60" y="40">BACK</text></svg>',
  passport: '<svg viewBox="0 0 1250 880" preserveAspectRatio="none"><rect class="gf" x="70" y="170" width="300" height="390" rx="16"/><circle class="g" cx="220" cy="320" r="62"/><path class="g" d="M120 520c20-70 60-100 100-100s80 30 100 100"/><path class="g" d="M430 200h560M430 270h420M430 340h500M430 410h380M430 480h460"/><path class="g" d="M70 690h1110M70 780h1110" stroke-dasharray="26 18"/><text class="gt" x="70" y="120">PHOTO PAGE</text><text class="gt" x="70" y="660">CODE LINES AT THE BOTTOM</text></svg>',
  receipt: '<svg viewBox="0 0 400 1000" preserveAspectRatio="none"><path class="g" d="M0 30l25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20M0 970l25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20 25 20 25 -20"/><path class="g" d="M120 110h160M60 200h280M60 260h200M60 320h280M60 380h220M60 440h280M60 500h180M60 560h280"/><path class="g" d="M60 680h280" stroke-width="5"/><path class="g" d="M120 820h160M110 870h180"/></svg>',
  photo: '<svg viewBox="0 0 300 300" preserveAspectRatio="none"><path class="g" d="M100 0v300M200 0v300M0 100h300M0 200h300" opacity=".6"/></svg>',
};

const GUIDES = {
  idphoto: { aspect: 35 / 45, fill: 0.94, face: true, tip: 'Put your face inside the oval' },
  a4: { aspect: 210 / 297, tip: 'Fit the whole page inside the frame' },
  paper: { aspect: 3 / 4, fill: 0.92, tip: 'Fit the whole paper inside the frame' },
  id: { aspect: 85.6 / 54, tips: ['Front side: place the card inside the frame', 'Now turn the card over: back side'] },
  passport: { aspect: 125 / 88, upper: true, tip: 'Open at the photo page. Photo page inside the frame' },
  receipt: { aspect: 0.4, fill: 0.92, tip: 'Smooth it flat and fit it in the tall frame' },
  photo: { free: true, tip: 'Take as many photos as you like' },
};

/* Small illustrations for the "how to scan" steps (78 x 62). */
const TA = {
  wall: '<svg viewBox="0 0 78 62"><rect x="4" y="4" width="10" height="54" rx="3" fill="#c9cfe4"/><circle class="ta-fill" cx="34" cy="22" r="7"/><path class="ta-fill" d="M22 54c0-13 5-21 12-21s12 8 12 21z"/><circle cx="67" cy="16" r="6" fill="#ffc65a"/><path d="M58 21l-9 5M60 26l-7 8M56 15H47" stroke="#ffc65a" stroke-width="2.4" stroke-linecap="round"/></svg>',
  face: '<svg viewBox="0 0 78 62"><ellipse class="ta-paper" cx="39" cy="30" rx="19" ry="25"/><circle class="ta-fill" cx="32" cy="27" r="2.4"/><circle class="ta-fill" cx="46" cy="27" r="2.4"/><path class="ta-ink" d="M39 29v7M33 43h12"/><path class="ta-accent" d="M39 2v5M39 54v6"/></svg>',
  oval: '<svg viewBox="0 0 78 62"><circle class="ta-fill" cx="39" cy="25" r="10"/><path class="ta-fill" d="M22 57c1-12 8-18 17-18s16 6 17 18z"/><ellipse cx="39" cy="27" rx="16" ry="21" fill="none" stroke="#3ed49a" stroke-width="2.6" stroke-dasharray="5 4"/></svg>',
  eight: `<svg viewBox="0 0 78 62"><rect class="ta-paper" x="3" y="6" width="72" height="50" rx="3"/>${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<g transform="translate(${6 + (i % 4) * 17} ${9 + Math.floor(i / 4) * 23})"><rect width="15" height="21" rx="1.5" fill="#eaeeff"/><circle class="ta-fill" cx="7.5" cy="8" r="3.4"/><path class="ta-fill" d="M2 21c0-6 2.500-8 5.500-8s5.500 2 5.500 8z"/></g>`).join('')}</svg>`,
  table: (inner) => `<svg viewBox="0 0 78 62"><rect class="ta-table" x="2" y="6" width="74" height="50" rx="8"/>${inner}</svg>`,
  a4: '<rect class="ta-paper" x="27" y="11" width="24" height="34" rx="2"/><path class="ta-ink" d="M31 18h16M31 23h16M31 28h12"/>',
  card: '<rect class="ta-paper" x="20" y="18" width="38" height="24" rx="3"/><rect class="ta-fill" x="24" y="23" width="9" height="12" rx="1.5"/><path class="ta-ink" d="M37 25h16M37 30h12M37 35h14"/>',
  receipt: '<path class="ta-paper" d="M32 9h14v40l-2.3-1.6-2.4 1.6-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6z"/><path class="ta-ink" d="M35 16h8M35 21h8M35 26h6"/>',
  phone: (inner) => `<svg viewBox="0 0 78 62">${inner}<rect class="ta-phone" x="22" y="2" width="34" height="58" rx="6" fill-opacity=".25"/><path class="ta-accent" d="M28 14v-4h4M50 10h-4v4M28 48v4h4M50 52h-4v-4"/></svg>`,
  frame: (inner) => `<svg viewBox="0 0 78 62">${inner}<path class="ta-accent" d="M8 16V8h8M70 8h-8v8M8 46v8h8M70 54h-8v-8"/></svg>`,
  passportOpen: '<svg viewBox="0 0 78 62"><g class="pp-inner"><rect class="ta-dark" x="20" y="6" width="38" height="25" rx="3" opacity=".55"/></g><rect class="ta-paper" x="20" y="31" width="38" height="25" rx="3"/><g class="pp-inner"><rect class="ta-fill" x="24" y="35" width="10" height="13" rx="1.5"/><path class="ta-ink" d="M38 37h15M38 42h11M24 52h30"/></g><g class="pp-cover"><rect class="ta-dark" x="20" y="31" width="38" height="25" rx="3"/><circle class="ta-gold" cx="39" cy="43" r="5"/></g><path d="M18 31h42" stroke="#f5d48b" stroke-width="1.6" stroke-linecap="round"/></svg>',
  press: '<svg viewBox="0 0 78 62"><rect class="ta-table" x="2" y="6" width="74" height="50" rx="8"/><rect class="ta-paper" x="16" y="16" width="46" height="32" rx="3"/><rect class="ta-fill" x="20" y="21" width="11" height="14" rx="1.5"/><path class="ta-ink" d="M35 23h22M35 28h16M20 42h38"/><path class="ta-accent" d="M10 32h-6M8 29l-3 3 3 3M68 32h6M70 29l3 3-3 3"/></svg>',
  ppFrame: '<rect class="ta-paper" x="18" y="16" width="42" height="30" rx="3"/><rect class="ta-fill" x="22" y="21" width="11" height="14" rx="1.5"/><path class="ta-ink" d="M37 23h18M37 28h14M22 41h34"/>',
  turn: '<svg viewBox="0 0 78 62"><rect class="ta-paper" x="8" y="20" width="28" height="18" rx="3"/><rect class="ta-fill" x="11" y="24" width="7" height="9" rx="1"/><rect class="ta-paper" x="44" y="20" width="28" height="18" rx="3"/><rect class="ta-dark" x="44" y="24" width="28" height="5" opacity=".7"/><path class="ta-accent" d="M22 14c8-8 26-8 34 0M52 10l4 4-5 2"/></svg>',
  smooth: '<svg viewBox="0 0 78 62"><path class="ta-paper" d="M32 6h14v48l-2.3-1.6-2.4 1.6-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6z"/><path class="ta-ink" d="M35 14h8M35 19h8M35 24h6M35 30h8"/><path class="ta-accent" d="M24 30h-14M14 26l-4 4 4 4M54 30h14M64 26l4 4-4 4"/></svg>',
  parts: '<svg viewBox="0 0 78 62"><path class="ta-paper" d="M16 6h14v50H16z"/><path class="ta-paper" d="M48 6h14v50H48z"/><path class="ta-ink" d="M19 14h8M19 20h8M19 26h6M51 14h8M51 20h8M51 26h6"/><path class="ta-accent" d="M34 31h10M41 28l3 3-3 3"/></svg>',
  many: '<svg viewBox="0 0 78 62"><rect class="ta-paper" x="30" y="10" width="30" height="40" rx="3" transform="rotate(8 45 30)"/><rect class="ta-paper" x="24" y="12" width="30" height="40" rx="3"/><rect class="ta-paper" x="18" y="14" width="30" height="40" rx="3" transform="rotate(-6 33 34)"/><circle class="ta-green" cx="56" cy="14" r="8"/><path d="M52.5 14l2.5 2.5 4.5-4.5" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
  filters: '<svg viewBox="0 0 78 62"><circle cx="28" cy="26" r="13" fill="#ffc65a" opacity=".85"/><circle cx="50" cy="26" r="13" fill="#5ab7ff" opacity=".75"/><circle cx="39" cy="42" r="13" fill="#ff7e9d" opacity=".7"/></svg>',
  send: '<svg viewBox="0 0 78 62"><rect class="ta-phone" x="8" y="10" width="20" height="38" rx="4"/><rect x="42" y="14" width="30" height="22" rx="3" fill="#1b1f2e" stroke="#5b6280" stroke-width="1.5"/><path d="M50 42h14M57 36v6" stroke="#5b6280" stroke-width="1.5"/><path class="ta-accent" d="M30 29h10M37 26l3 3-3 3"/></svg>',
};

const TIPS = {
  idphoto: [
    [TA.wall, 'Stand in front of a plain wall', 'Face a window or a light, so there are no shadows.'],
    [TA.face, 'Look straight ahead', 'Mouth closed, no sunglasses. With a headscarf, show the whole face.'],
    [TA.oval, 'Put your face in the oval', 'Follow the hints. When it says "Perfect", tap the button.'],
    [TA.eight, 'Get your 8 photos', 'On a white background, to print or to upload.'],
  ],
  a4: [
    [TA.table(TA.a4), 'Lay the page flat', 'A dark, plain table works best. Good light, no shadows.'],
    [TA.phone(TA.a4), 'Hold the phone straight above it', 'Keep it parallel to the page so text stays straight.'],
    [TA.frame(TA.a4), 'Fit the page in the frame', 'Tap the white button. Keep going for more pages, then tap Review.'],
  ],
  paper: [
    [TA.table(TA.a4), 'Lay the paper flat', 'Any size: notes, letters, forms or drawings.'],
    [TA.phone(TA.a4), 'Hold the phone above it', 'The app finds the edges and straightens it for you.'],
    [TA.frame(TA.a4), 'Take one photo per page', 'Take as many as you need, then tap Review.'],
  ],
  id: [
    [TA.table(TA.card), 'Put the card on a dark surface', 'The edges stand out better on a dark, plain table.'],
    [TA.frame(TA.card), 'Front side first', 'Fit the card inside the frame. Avoid glare from lights.'],
    [TA.turn, 'Turn it over for the back', 'Both sides end up on one page, at real size.'],
  ],
  passport: [
    [TA.passportOpen, 'Open the passport', 'Open it at the page with your photo and personal details.'],
    [TA.press, 'Lay it flat', 'Press the edges with your fingers, away from the text and the photo.'],
    [TA.frame(TA.ppFrame), 'Photo page in the frame', 'Photo on the left, the code lines at the bottom.'],
  ],
  receipt: [
    [TA.smooth, 'Smooth it flat', 'Flatten folds so the text is easy to read.'],
    [TA.frame(TA.receipt), 'Fit it in the tall frame', 'Hold the phone straight above the receipt.'],
    [TA.parts, 'Long receipt?', 'Take it in parts, one after another. They become pages.'],
  ],
  photo: [
    [TA.many, 'Take as many as you like', 'Every photo is kept until you tap Review.'],
    [TA.filters, 'Pick a look', 'Choose a filter for each photo, or one for all at once.'],
    [TA.send, 'Save or send', 'Save to your Photos, share them or send them to your PC.'],
  ],
};

const cam = {
  step: 0, frame: null, busy: false, torch: false, stopWatch: null, started: '',
  facing: localStorage.getItem('idPhotoCamera') || 'user', // only used for ID photos; scans use the back camera
};
const wantedCamera = () => (GUIDES[mode].face ? cam.facing : 'environment');

async function runCamera() {
  stopWatching();
  const facing = wantedCamera();
  cam.started = facing;
  await startCamera($('camVideo'), facing);
  if ($('cam').hidden) { stopCamera($('camVideo')); return; }
  $('camTorch').hidden = !torchSupported();
  cam.torch = false;
  $('camTorch').classList.remove('on');
  $('cam').classList.toggle('mirror', facing === 'user');
  layoutGuide();
  watchIfFace();
}

function stopWatching() {
  if (cam.stopWatch) cam.stopWatch();
  cam.stopWatch = null;
  $('camTip').classList.remove('good');
  $('camFrame').classList.remove('good');
}

function watchIfFace() {
  stopWatching();
  if (!GUIDES[mode].face) return;
  cam.stopWatch = watchFace($('camVideo'), () => ($('camTips').hidden ? cam.frame : null), () => cam.started === 'user', (text, state) => {
    $('camTip').textContent = text;
    $('camTip').classList.toggle('good', state === 'good');
    $('camFrame').classList.toggle('good', state === 'good');
  });
}

function cameraFailed(err) {
  console.warn(err);
  const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
  $('camErrorText').textContent = denied
    ? 'Camera access was not allowed. You can allow it in your browser settings, or use the phone camera instead.'
    : 'This device or browser could not start the camera here. You can use the phone camera instead.';
  $('camError').hidden = false;
}

$('camFlip').onclick = async () => {
  cam.facing = cam.facing === 'user' ? 'environment' : 'user';
  localStorage.setItem('idPhotoCamera', cam.facing);
  try { await runCamera(); } catch (err) { cameraFailed(err); }
};

$('camModes').replaceChildren(...Object.entries(MODES).map(([k, m]) => {
  const b = document.createElement('button');
  b.dataset.camMode = k;
  b.setAttribute('role', 'radio');
  b.textContent = m.chip;
  b.onclick = () => {
    if (shots.length) return;
    setMode(k);
    cam.step = 0;
    updateCamUI();
    b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    if (cam.started !== wantedCamera()) runCamera().catch(cameraFailed); else watchIfFace();
    maybeShowTips();
  };
  return b;
}));

async function openCam() {
  const camEl = $('cam');
  camEl.hidden = false;
  els.toast.hidden = true;
  document.body.style.overflow = 'hidden';
  $('camError').hidden = true;
  cam.step = MODES[mode].kind === 'id' ? Math.min(shots.length, 1) : 0;
  updateCamUI();
  document.querySelector(`[data-cam-mode="${mode}"]`).scrollIntoView({ inline: 'center', block: 'nearest' });
  try {
    await runCamera();
    maybeShowTips();
  } catch (err) { cameraFailed(err); }
}

function closeCam() {
  stopWatching();
  stopCamera($('camVideo'));
  $('cam').hidden = true;
  $('camTips').hidden = true;
  document.body.style.overflow = '';
}

function updateCamUI() {
  const m = MODES[mode];
  $('camTitle').textContent = m.label;
  const kind = m.kind;
  $('camStep').textContent = kind === 'id' ? (cam.step === 0 ? 'Front side · 1 of 2' : 'Back side · 2 of 2')
    : shots.length ? `${shots.length} taken` : '';
  $('camFlip').hidden = kind !== 'idphoto';
  $('camStack').style.visibility = kind === 'idphoto' ? 'hidden' : '';
  $('camFrame').classList.toggle('face', kind === 'idphoto');
  $('camSkip').hidden = !(kind === 'id' && cam.step === 1);
  document.querySelectorAll('[data-cam-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.camMode === mode)));
  $('camModes').classList.toggle('locked', shots.length > 0);
  const g = GUIDES[mode];
  $('camTip').textContent = g.tips ? g.tips[cam.step] : g.tip;
  const ghost = mode === 'id' ? (cam.step === 0 ? GHOSTS.idFront : GHOSTS.idBack) : GHOSTS[mode];
  $('camGhost').innerHTML = ghost;
  // stack
  const last = shots[shots.length - 1];
  $('camStack').disabled = !shots.length;
  $('camCount').hidden = !shots.length;
  $('camCount').textContent = shots.length;
  $('camStackImg').style.backgroundImage = last && last.preview ? `url(${last.preview})` : '';
  layoutGuide();
}

function layoutGuide() {
  const camEl = $('cam');
  if (camEl.hidden) return;
  const W = camEl.clientWidth, H = camEl.clientHeight;
  const topH = document.querySelector('.cam-top').offsetHeight;
  const bottomH = document.querySelector('.cam-bottom').offsetHeight;
  const g = GUIDES[mode];
  const tipH = 54;
  const area = { x: 0, y: topH + 4, w: W, h: H - topH - bottomH - tipH - 8 };
  const frameEl = $('camFrame');
  const upper = $('camUpper');
  let r;
  if (g.free) {
    r = { x: 14, y: area.y, w: W - 28, h: area.h };
    frameEl.classList.add('free');
  } else {
    frameEl.classList.remove('free');
    if (g.upper) {
      // Opened passport: other page above, photo page (in the frame) below.
      const a2 = { ...area, y: area.y + area.h * 0.3, h: area.h * 0.7 };
      r = frameRect(g.aspect, a2, g.fill || 0.86);
      const uh = Math.min(r.h, r.y - area.y);
      Object.assign(upper.style, { left: `${r.x}px`, top: `${r.y - uh}px`, width: `${r.w}px`, height: `${uh}px` });
      upper.hidden = uh < 30;
    } else {
      r = frameRect(g.aspect, area, g.fill || 0.86);
    }
  }
  if (!g.upper) upper.hidden = true;
  Object.assign(frameEl.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  cam.frame = r;
  $('camTip').style.top = `${r.y + r.h + 12}px`;
}
window.addEventListener('resize', () => layoutGuide());

function maybeShowTips(force = false) {
  const key = `tips-${mode}`;
  if (!force && localStorage.getItem(key)) return;
  $('tipsKicker').textContent = MODES[mode].kind === 'idphoto' ? 'How to take it · صورة شمسية' : 'How to scan';
  $('tipsTitle').textContent = MODES[mode].label;
  $('tipsSteps').replaceChildren(...TIPS[mode].map(([art, title, text], i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="tip-art">${art}</span><span class="tip-text"><span class="tip-n">Step ${i + 1}</span><b></b><small></small></span>`;
    li.querySelector('b').textContent = title;
    li.querySelector('small').textContent = text;
    return li;
  }));
  $('camTips').hidden = false;
  $('tipsOk').onclick = () => { localStorage.setItem(key, '1'); $('camTips').hidden = true; };
}
$('camHelp').onclick = () => maybeShowTips(true);

$('camTorch').onclick = async () => {
  cam.torch = !cam.torch;
  const ok = await setTorch(cam.torch);
  if (!ok) cam.torch = false;
  $('camTorch').classList.toggle('on', cam.torch);
};

$('camShutter').onclick = async () => {
  if (cam.busy) return;
  const video = $('camVideo');
  if (!video.videoWidth) return;
  cam.busy = true;
  $('camShutter').disabled = true;
  const flash = $('camFlash');
  flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
  try {
    const canvas = await grabFrame(video);
    if (MODES[mode].kind === 'idphoto') {
      closeCam();
      await newIdPhoto(canvas);
      return;
    }
    const g = GUIDES[mode];
    let quad;
    if (g.free) {
      quad = screenRectToVideo({ x: 0, y: 0, w: video.clientWidth, h: video.clientHeight }, video);
    } else {
      quad = pickQuad(detectDocument(canvas), screenRectToVideo(cam.frame, video));
    }
    const blob = await toBlob(canvas, 'image/jpeg', 0.92);
    const shot = newShot(blob, quad);
    const t = makeCanvas(120, 120 * canvas.height / canvas.width);
    t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
    shot.preview = t.toDataURL('image/jpeg', 0.7);
    shots.push(shot);
    queueProcess(shot);
    const img = $('camStackImg');
    img.classList.remove('pop'); void img.offsetWidth; img.classList.add('pop');
    if (navigator.vibrate) navigator.vibrate(15);
    const kind = MODES[mode].kind;
    if (kind === 'id' && shots.length === 1) { cam.step = 1; updateCamUI(); }
    else if (kind === 'id' || kind === 'passport') { closeCam(); openReview(); }
    else updateCamUI();
  } catch (err) {
    console.error(err);
    toast('Could not take the picture. Try again.');
  } finally {
    cam.busy = false;
    $('camShutter').disabled = false;
  }
};

$('camSkip').onclick = () => { closeCam(); openReview(); };
$('camStack').onclick = () => { if (shots.length) { closeCam(); openReview(); } };
$('camImport').onclick = () => openGallery();
$('camClose').onclick = async () => {
  if (!shots.length) { closeCam(); return; }
  closeCam();
  openReview();
};
$('camUseNative').onclick = () => { closeCam(); openPhoneCamera(); };
$('camErrImport').onclick = () => { openGallery(); };
$('camErrClose').onclick = () => { closeCam(); if (shots.length) openReview(); };

/* ---------- review ---------- */

function reviewFilters() { return MODES[mode].kind === 'photo' ? PHOTO_FILTERS : FILTERS; }

function openReview() {
  $('review').hidden = false;
  document.body.style.overflow = 'hidden';
  renderReview();
}

function closeReview() {
  $('review').hidden = true;
  document.body.style.overflow = '';
}

function renderReview() {
  const m = MODES[mode];
  const n = shots.length;
  $('revTitle').textContent = m.label;
  $('revSub').textContent = m.kind === 'id' ? (n === 2 ? 'Front and back' : 'Front side')
    : `${n} ${m.kind === 'photo' ? 'photo' : 'scan'}${n === 1 ? '' : 's'}`;
  $('revMore').style.visibility = m.kind === 'passport' || (m.kind === 'id' && n >= 2) ? 'hidden' : '';
  $('revMore').lastChild.textContent = m.kind === 'id' ? 'Back side' : 'More';
  const doneLabel = {
    pages: `Add ${n} page${n === 1 ? '' : 's'}`,
    photo: `Save ${n} photo${n === 1 ? '' : 's'}`,
    id: 'Create ID card page',
    passport: 'Create passport page',
  }[m.kind];
  $('revDone').querySelector('span').textContent = doneLabel;
  $('revDone').disabled = !n;

  $('revList').replaceChildren(...shots.map((shot, i) => {
    const li = document.createElement('li');
    li.className = 'rev-item';
    li.innerHTML = `
      <button class="rev-thumb" aria-label="Edit">${shot.thumbUrl ? '' : '<div class="spinner"></div>'}<span class="rev-badge"></span></button>
      <div class="rev-actions">
        <button class="edit">${icon('edit')}Edit</button>
        <button class="del" aria-label="Remove">${icon('trash')}</button>
      </div>`;
    li.querySelector('.rev-badge').textContent = shotLabel(i);
    if (shot.thumbUrl) li.querySelector('.rev-thumb').style.backgroundImage = `url(${shot.thumbUrl})`;
    const edit = async () => {
      busy(true, 'Opening…');
      await shot.ready;
      busy(false);
      openEditor(shot, {
        mode, title: `${m.label} · ${shotLabel(i)}`, saveLabel: 'Done',
        onSave: (p) => {
          if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
          p.thumbUrl = URL.createObjectURL(p.thumb);
          renderReview();
        },
      });
    };
    li.querySelector('.rev-thumb').onclick = edit;
    li.querySelector('.edit').onclick = edit;
    li.querySelector('.del').onclick = () => {
      shots = shots.filter((x) => x !== shot);
      if (shot.thumbUrl) URL.revokeObjectURL(shot.thumbUrl);
      renderReview();
    };
    return li;
  }));

  const filters = reviewFilters();
  const allSame = n && shots.every((x) => x.filter === shots[0].filter) ? shots[0].filter : null;
  $('revFilters').replaceChildren(...filters.map((f) => {
    const b = document.createElement('button');
    b.textContent = f.label;
    b.classList.toggle('active', f.id === allSame);
    b.onclick = () => {
      shots.forEach((x) => { if (x.filter !== f.id) { x.filter = f.id; x.thumbUrl = null; queueProcess(x); } });
      renderReview();
    };
    return b;
  }));
}

$('revBack').onclick = async () => {
  if (shots.length) {
    const ok = await ask({
      title: `Discard ${shots.length === 1 ? 'this scan' : `these ${shots.length} scans`}?`,
      text: 'They have not been saved yet.', art: 'trash', artStyle: 'danger',
      actions: [{ label: 'Discard', value: true, style: 'primary' }, { label: 'Keep editing', value: false, style: 'ghost' }],
    });
    if (!ok) return;
  }
  shots.forEach((x) => x.thumbUrl && URL.revokeObjectURL(x.thumbUrl));
  shots = [];
  closeReview();
};

$('revMore').onclick = () => {
  closeReview();
  if (cameraSupported()) openCam(); else els.cameraInput.click();
};

$('revDone').onclick = async () => {
  if (!shots.length) return;
  const m = MODES[mode];
  busy(true, 'Finishing…');
  try {
    await Promise.all(shots.map((x) => x.ready));
    const list = shots.filter((x) => x.processed);
    if (m.kind === 'pages') {
      if (!pages.length && !els.docName.value) els.docName.value = defaultName();
      for (const x of list) {
        const page = {
          id: uid(), order: pages.length, original: x.original, rotation: x.rotation, quad: x.quad,
          filter: x.filter, aspect: x.aspect, processed: x.processed, width: x.width, height: x.height,
          thumb: x.thumb, created: Date.now(),
        };
        pages.push(page);
        await store.put(page);
      }
      finishBatch();
      render();
      busy(false);
      toast(`${list.length} page${list.length === 1 ? '' : 's'} added. Save them below as PDF, Word or pictures.`, 4000);
      els.docSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (m.kind === 'photo') {
      const stamp = defaultName().slice(5);
      const files = list.map((x, i) => new File([x.processed], `Photo ${stamp}${list.length > 1 ? ` (${i + 1})` : ''}.jpg`, { type: 'image/jpeg' }));
      const download = files.length > 1
        ? new File([makeZip(await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))))], `Photos ${stamp}.zip`, { type: 'application/zip' })
        : files[0];
      finishBatch();
      busy(false);
      showSheet(files.length > 1 ? `${files.length} photos ready` : 'Photo ready', files, download);
    } else if (m.kind === 'id') {
      const page = await addComposedPage(await composeRealSize(list.slice(0, 2), 85.6, 54), 'id', 'ID card');
      finishBatch();
      busy(false);
      await offerSave(page, 'ID card added',
        list.length > 1 ? 'Both sides are on one page, at real size for printing.' : 'The card is on a page, at real size for printing.', 'id');
    } else if (m.kind === 'passport') {
      // ID-3 size (passport photo page): 125 x 88 mm.
      const page = await addComposedPage(await composeRealSize(list.slice(0, 1), 125, 88), 'passport', 'Passport');
      finishBatch();
      busy(false);
      await offerSave(page, 'Passport added', 'The photo page is on an A4 page at real size, ready to print or send.', 'passport');
    }
  } catch (err) {
    console.error(err);
    toast(err.message || 'Something went wrong.', 5000);
  } finally {
    busy(false);
  }
};

function finishBatch() {
  shots.forEach((x) => x.thumbUrl && URL.revokeObjectURL(x.thumbUrl));
  shots = [];
  closeReview();
}

/** Place scanned items on a white A4 page at their real size in millimetres. */
async function composeRealSize(items, longMm, shortMm) {
  const DPI = 200, MM = DPI / 25.4;
  const W = Math.round(210 * MM), H = Math.round(297 * MM);
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  let y = Math.round(25 * MM);
  for (const item of items) {
    const img = await loadImage(item.processed);
    const portrait = img.naturalHeight > img.naturalWidth;
    const w = Math.round((portrait ? shortMm : longMm) * MM);
    const h = Math.round((portrait ? longMm : shortMm) * MM);
    ctx.drawImage(img, Math.round((W - w) / 2), y, w, h);
    y += h + Math.round(20 * MM);
  }
  return toBlob(c, 'image/jpeg', 0.92);
}

async function addComposedPage(blob, kind, namePrefix) {
  if (!pages.length && !els.docName.value) els.docName.value = `${namePrefix} ${defaultName().slice(5)}`;
  const page = {
    id: uid(), order: pages.length, original: blob, rotation: 0, quad: FULL_QUAD,
    filter: 'original', kind, created: Date.now(),
  };
  await processPage(page);
  pages.push(page);
  await store.put(page);
  render();
  return page;
}

async function offerSave(page, title, text, art) {
  const next = await ask({
    title, text, art,
    actions: [
      { label: 'Save as PDF', value: 'pdf', icon: 'pdf', style: 'primary' },
      { label: 'Save as picture', value: 'images', icon: 'image' },
      { label: 'Later', value: null, style: 'ghost' },
    ],
  });
  if (next === 'pdf' || next === 'images') await exportAs(next, [page]);
}

async function addFiles(files, { autoCrop, filter, aspect }) {
  if (!files.length) return [];
  if (!pages.length && !els.docName.value) els.docName.value = defaultName();
  const added = [];
  for (let i = 0; i < files.length; i++) {
    busy(true, files.length > 1 ? `Adding picture ${i + 1} of ${files.length}…` : 'Adding picture…');
    await nextFrame();
    try {
      const { blob, canvas } = await normalizeFile(files[i]);
      const quad = (autoCrop && detectDocument(canvas)) || FULL_QUAD;
      const page = {
        id: uid(), order: pages.length, original: blob, rotation: 0, quad,
        filter: filter || 'enhance', aspect: aspect || 0, created: Date.now(),
      };
      await processPage(page);
      pages.push(page);
      await store.put(page);
      added.push(page);
    } catch (err) {
      console.error(err);
      toast(err.message || 'Could not open that picture.', 5000);
    }
  }
  busy(false);
  render();
  return added;
}

async function processPage(page, sourceImg) {
  const out = await renderPage(page, sourceImg);
  page.processed = out.blob;
  page.width = out.width;
  page.height = out.height;
  page.thumb = await thumbnail(out.blob);
}

/* ---------- editor ---------- */

const ed = {
  page: null, img: null, src: null, rotation: 0, quad: null, filter: 'original',
  tab: 'crop', layout: null, drag: -1, cropped: null, preview: null, scanMore: false,
  opts: {}, previewsFor: null,
};

function renderFilterChips(list) {
  els.filterList.replaceChildren(...list.map((f) => {
    const b = document.createElement('button');
    b.className = 'filter has-preview';
    b.dataset.filter = f.id;
    b.innerHTML = '<span class="fprev"></span><span></span>';
    b.lastChild.textContent = f.label;
    b.onclick = () => { ed.filter = f.id; showLook(); };
    return b;
  }));
  ed.previewsFor = null;
}

function updateFilterPreviews() {
  if (!ed.cropped || ed.previewsFor === ed.cropped) return;
  ed.previewsFor = ed.cropped;
  const S = 128;
  const src = ed.cropped;
  const side = Math.min(src.width, src.height);
  const tiny = makeCanvas(S, S);
  tiny.getContext('2d').drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, S, S);
  els.filterList.querySelectorAll('.filter').forEach((b) => {
    b.querySelector('.fprev').style.backgroundImage = `url(${applyFilter(tiny, b.dataset.filter).toDataURL('image/jpeg', 0.8)})`;
  });
}

async function openEditor(page, opts = {}) {
  const { scanMore = false } = opts;
  busy(true, 'Opening…');
  try {
    ed.page = page;
    ed.img = await loadImage(page.original);
    ed.rotation = page.rotation || 0;
    ed.quad = (page.quad || FULL_QUAD).map((p) => p.slice());
    ed.filter = page.filter || 'original';
    ed.src = rotated(ed.img, ed.rotation);
    ed.cropped = null;
    ed.scanMore = scanMore;
    ed.opts = opts;
    ed.mode = opts.mode || 'document';
    renderFilterChips(ed.mode === 'photo' ? PHOTO_FILTERS : FILTERS);
    $('edSave').textContent = opts.saveLabel || (scanMore ? 'Next' : 'Done');
    $('edTitle').hidden = !opts.title;
    $('edTitle').textContent = opts.title || '';
    els.editor.hidden = false;
    document.body.style.overflow = 'hidden';
    setTab(opts.startTab || 'crop');
  } catch (err) {
    toast(err.message);
  } finally {
    busy(false);
  }
}

function closeEditor() {
  els.editor.hidden = true;
  document.body.style.overflow = '';
  ed.img = ed.src = ed.cropped = ed.preview = null;
}

document.querySelectorAll('.tab').forEach((t) => { t.onclick = () => setTab(t.dataset.tab); });

function setTab(tab) {
  ed.tab = tab;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
  const what = ed.mode === 'id' ? 'card' : ed.mode === 'photo' ? 'part you want to keep' : 'page';
  els.edHint.textContent = tab === 'crop'
    ? (ed.mode === 'photo' ? 'Optional: drag the corners to crop the photo.' : `Drag the corners onto the edges of the ${what}.`)
    : (ed.mode === 'photo' ? 'Pick a filter to make the photo look better.' : 'Pick a look. "Document" removes shadows and makes text sharp.');
  if (tab === 'crop') drawCrop(); else { ed.cropped = null; showLook(); }
}

function sizeStage() {
  const c = els.stageCanvas;
  const dpr = window.devicePixelRatio || 1;
  const w = els.stage.clientWidth, h = els.stage.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function fit(imgW, imgH, w, h, pad) {
  const s = Math.min((w - 2 * pad) / imgW, (h - 2 * pad) / imgH);
  const dw = imgW * s, dh = imgH * s;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh, s };
}

function drawCrop() {
  if (els.editor.hidden || ed.tab !== 'crop' || !ed.src) return;
  const { ctx, w, h } = sizeStage();
  const L = (ed.layout = fit(ed.src.width, ed.src.height, w, h, 28));
  ctx.drawImage(ed.src, L.x, L.y, L.w, L.h);

  const pts = ed.quad.map(([x, y]) => [L.x + x * L.w, L.y + y * L.h]);
  // dim outside the selection
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.rect(L.x, L.y, L.w, L.h);
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 3; i >= 1; i--) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();

  ctx.strokeStyle = '#4f86ff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.stroke();

  pts.forEach(([x, y], i) => {
    ctx.beginPath();
    ctx.arc(x, y, i === ed.drag ? 16 : 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(79,134,255,0.35)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  });

  if (ed.drag >= 0) drawLoupe(ctx, w, pts[ed.drag], ed.quad[ed.drag]);
}

function drawLoupe(ctx, w, [px, py], [nx, ny]) {
  const R = 58, zoom = 3;
  // put the loupe on the opposite side from the finger
  const cx = px < w / 2 ? w - R - 14 : R + 14;
  const cy = R + 14;
  const sx = nx * ed.src.width, sy = ny * ed.src.height;
  const srcR = (R / zoom) / ed.layout.s;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#000';
  ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  ctx.drawImage(ed.src, sx - srcR, sy - srcR, srcR * 2, srcR * 2, cx - R, cy - R, 2 * R, 2 * R);
  ctx.strokeStyle = '#4f86ff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 10, cy); ctx.lineTo(cx + 10, cy);
  ctx.moveTo(cx, cy - 10); ctx.lineTo(cx, cy + 10);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
}

function stagePoint(e) {
  const r = els.stage.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

els.stage.addEventListener('pointerdown', (e) => {
  if (ed.tab !== 'crop' || !ed.layout) return;
  const [x, y] = stagePoint(e);
  const L = ed.layout;
  let best = -1, bestD = 44;
  ed.quad.forEach(([qx, qy], i) => {
    const d = Math.hypot(L.x + qx * L.w - x, L.y + qy * L.h - y);
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best < 0) return;
  ed.drag = best;
  els.stage.setPointerCapture(e.pointerId);
  e.preventDefault();
  drawCrop();
});

els.stage.addEventListener('pointermove', (e) => {
  if (ed.drag < 0) return;
  const [x, y] = stagePoint(e);
  const L = ed.layout;
  ed.quad[ed.drag] = [
    Math.min(1, Math.max(0, (x - L.x) / L.w)),
    Math.min(1, Math.max(0, (y - L.y) / L.h)),
  ];
  drawCrop();
});

const endDrag = () => { if (ed.drag >= 0) { ed.drag = -1; drawCrop(); } };
els.stage.addEventListener('pointerup', endDrag);
els.stage.addEventListener('pointercancel', endDrag);

window.addEventListener('resize', () => { if (ed.tab === 'crop') drawCrop(); else drawLook(); });

$('edRotate').onclick = () => {
  ed.rotation = (ed.rotation + 90) % 360;
  ed.quad = rotateQuadCW(ed.quad);
  ed.src = rotated(ed.img, ed.rotation);
  drawCrop();
};
$('edAuto').onclick = () => {
  const q = detectDocument(ed.src);
  if (q) { ed.quad = q; drawCrop(); toast('Page edges found. Adjust the corners if needed.'); }
  else toast('Could not find the page edges. Drag the corners by hand.');
};
$('edFull').onclick = () => { ed.quad = FULL_QUAD.map((p) => p.slice()); drawCrop(); };

async function showLook() {
  els.filterList.querySelectorAll('.filter').forEach((b) => b.classList.toggle('active', b.dataset.filter === ed.filter));
  els.stageBusy.hidden = false;
  await nextFrame();
  try {
    if (!ed.cropped) {
      const full = warp(ed.src, ed.quad, ed.page.aspect || 0);
      // preview at reduced size so switching looks is instant
      const s = Math.min(1, 1100 / Math.max(full.width, full.height));
      ed.cropped = makeCanvas(full.width * s, full.height * s);
      ed.cropped.getContext('2d').drawImage(full, 0, 0, ed.cropped.width, ed.cropped.height);
    }
    ed.preview = applyFilter(ed.cropped, ed.filter);
    drawLook();
    updateFilterPreviews();
  } finally {
    els.stageBusy.hidden = true;
  }
}

function drawLook() {
  if (els.editor.hidden || ed.tab !== 'look' || !ed.preview) return;
  const { ctx, w, h } = sizeStage();
  const L = fit(ed.preview.width, ed.preview.height, w, h, 16);
  ctx.drawImage(ed.preview, L.x, L.y, L.w, L.h);
}

$('edCancel').onclick = () => {
  const { onCancel } = ed.opts;
  closeEditor();
  if (onCancel) onCancel();
};

$('edSave').onclick = async () => {
  const page = ed.page;
  const scanMore = ed.scanMore;
  busy(true, 'Saving page…');
  await nextFrame();
  try {
    page.rotation = ed.rotation;
    page.quad = ed.quad;
    page.filter = ed.filter;
    await processPage(page, ed.img);
    const { onSave } = ed.opts;
    closeEditor();
    busy(false);
    if (onSave) { onSave(page); return; }
    await store.put(page);
    render();
    if (scanMore) {
      const next = await ask({
        title: 'Page added',
        text: `Your scan has ${pages.length} page${pages.length === 1 ? '' : 's'}.`,
        art: 'file',
        actions: [
          { label: 'Scan next page', value: 'more', icon: 'camera', style: 'primary' },
          { label: 'Done', value: 'done', style: 'ghost' },
        ],
      });
      if (next === 'more') startScan();
    }
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not save the page.');
  } finally {
    busy(false);
  }
};

/** Save the scan being edited, exactly as it looks now. The editor stays open and nothing is changed. */
$('edDownload').onclick = async () => {
  const kind = ed.mode === 'photo' ? 'jpg' : await ask({
    title: 'Download this scan',
    text: 'It is saved with your current crop and look.',
    art: 'download',
    actions: [
      { label: 'Picture (JPG)', value: 'jpg', icon: 'image', style: 'primary' },
      { label: 'PDF', value: 'pdf', icon: 'pdf' },
      { label: 'Word', value: 'docx', icon: 'word' },
      { label: 'Cancel', value: null, style: 'ghost' },
    ],
  });
  if (!kind) return;
  busy(true, 'Creating file…');
  await nextFrame();
  try {
    const out = await renderPage({ ...ed.page, rotation: ed.rotation, quad: ed.quad, filter: ed.filter }, ed.img);
    const i = pages.indexOf(ed.page);
    const base = i < 0 ? defaultName().replace('Scan', ed.mode === 'photo' ? 'Photo' : 'Scan')
      : pages.length > 1 ? `${fileBase()} - page ${i + 1}` : fileBase();
    await exportAs(kind, [{ processed: out.blob, width: out.width, height: out.height }], base);
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not create the file.');
  } finally {
    busy(false);
  }
};

/* ---------- export ---------- */

let pending = null; // { files: File[], download: File }

document.querySelectorAll('[data-export]').forEach((b) => { b.onclick = () => exportAs(b.dataset.export); });

async function collectImages(list = pages) {
  return Promise.all(list.map(async (p) => ({
    jpeg: new Uint8Array(await p.processed.arrayBuffer()), width: p.width, height: p.height,
  })));
}

async function exportAs(kind, list = pages, base = fileBase()) {
  if (!list.length) return;
  busy(true, 'Creating file…');
  await nextFrame();
  try {
    const images = await collectImages(list);
    let files, download, label;
    if (kind === 'pdf') {
      const f = new File([makePdf(images, { size: els.pageSize.value, title: base })], `${base}.pdf`, { type: 'application/pdf' });
      files = [f]; download = f; label = 'PDF';
    } else if (kind === 'docx') {
      const f = new File([makeDocx(images, { title: base })], `${base}.docx`,
        { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      files = [f]; download = f; label = 'Word document';
    } else {
      files = list.map((p, i) => new File([p.processed],
        list.length > 1 ? `${base} - page ${i + 1}.jpg` : `${base}.jpg`, { type: 'image/jpeg' }));
      download = files.length > 1
        ? new File([makeZip(await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))))],
          `${base} (pictures).zip`, { type: 'application/zip' })
        : files[0];
      label = files.length > 1 ? `${files.length} pictures` : 'Picture';
    }
    showSheet(`${label} ready`, files, download);
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not create the file.');
  } finally {
    busy(false);
  }
}

function showSheet(label, files, download, note = '') {
  pending = { files, download };
  const total = files.reduce((s, f) => s + f.size, 0);
  els.sheetTitle.textContent = label;
  els.sheetInfo.textContent = files.length > 1
    ? `${files.length} files · ${formatSize(total)}`
    : `${files[0].name} · ${formatSize(total)}`;
  $('sheetNote').hidden = !note;
  $('sheetNote').textContent = note ? note.charAt(0).toUpperCase() + note.slice(1) + '.' : '';
  const kind = files.length > 1 && !files.every((f) => f.type === 'image/jpeg') ? 'zip'
    : files[0].type === 'application/pdf' ? 'pdf'
      : files[0].type === 'image/jpeg' ? 'img'
        : files[0].name.endsWith('.docx') ? 'word' : 'zip';
  const badge = $('sheetBadge');
  badge.className = `file-badge ${kind}`;
  badge.textContent = { pdf: 'PDF', word: 'DOCX', img: files.length > 1 ? `${files.length} JPG` : 'JPG', zip: 'FILES' }[kind];
  const canShare = !!(navigator.canShare && navigator.canShare({ files }));
  els.shareBtn.hidden = !canShare;
  els.downloadBtn.querySelector('span').textContent = download.name.endsWith('.zip') ? 'Download as ZIP' : 'Download';
  els.downloadBtn.className = canShare ? 'btn soft big' : 'btn primary big';
  els.sheetHelp.textContent = canShare
    ? (files[0].type === 'image/jpeg'
      ? 'Share / Save lets you save to Photos, Files, AirDrop, WhatsApp, email or Google Drive.'
      : 'Share / Save lets you save to Files, AirDrop, WhatsApp, email or Google Drive.')
    : 'Download saves the file to your Downloads folder.';
  renderSendTargets();
  els.sheet.hidden = false;
}

function renderSendTargets() {
  const devices = linkedDevices();
  els.sendTo.hidden = !devices.length;
  if (!devices.length) return;
  const label = document.createElement('div');
  label.className = 'label';
  label.textContent = 'Send to a linked device';
  els.sendTo.replaceChildren(label, ...devices.map((d) => {
    const b = document.createElement('button');
    b.className = 'send-btn';
    b.innerHTML = `${icon('send')}<span></span>`;
    b.querySelector('span').textContent = `Send to ${d.name}`;
    b.onclick = () => sendPending(d, b);
    return b;
  }));
}

async function sendPending(device, btn) {
  if (!pending) return;
  const label = btn.querySelector('span');
  const original = label.textContent;
  btn.disabled = true;
  label.textContent = `Connecting to ${device.name}…`;
  try {
    await sendFiles(device.code, pending.files, (msg) => { label.textContent = msg; });
    label.textContent = `Sent to ${device.name}`;
    btn.classList.add('sent');
    btn.querySelector('use').setAttribute('href', '#i-check');
    toast(`Sent to ${device.name}`);
  } catch (err) {
    console.error(err);
    label.textContent = original;
    toast(err.message || 'Sending failed.', 5000);
  } finally {
    btn.disabled = false;
  }
}

els.shareBtn.onclick = async () => {
  if (!pending) return;
  try {
    await navigator.share({ files: pending.files, title: fileBase() });
    els.sheet.hidden = true;
  } catch (err) {
    if (err.name !== 'AbortError') toast('Sharing did not work here. Try Download instead.');
  }
};

els.downloadBtn.onclick = () => {
  if (!pending) return;
  const url = URL.createObjectURL(pending.download);
  const a = document.createElement('a');
  a.href = url;
  a.download = pending.download.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  els.sheet.hidden = true;
  toast('Downloading…');
};

$('sheetClose').onclick = () => { els.sheet.hidden = true; };
els.sheet.addEventListener('click', (e) => { if (e.target === els.sheet) els.sheet.hidden = true; });

/* ---------- PDF to Word ---------- */

$('pdfToWordBtn').onclick = () => $('pdfInput').click();
$('pdfInput').onchange = async () => {
  const file = $('pdfInput').files[0];
  $('pdfInput').value = '';
  if (!file) return;
  busy(true, 'Opening PDF…');
  try {
    const { pdfToDocx } = await import('./convert.js');
    const { blob, textPages, imagePages } = await pdfToDocx(file, (msg) => { els.busyText.textContent = msg; });
    const name = file.name.replace(/\.pdf$/i, '') + '.docx';
    const out = new File([blob], name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    let note = '';
    if (!textPages) note = 'this PDF has no text inside (it is a scan), so the pages are kept as pictures';
    else if (imagePages) note = `${imagePages} page(s) had no text and are kept as pictures`;
    showSheet('Word file ready', [out], out, note || 'Text and headings can be edited in Word');
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not convert this PDF.', 5000);
  } finally {
    busy(false);
  }
};

/* ---------- Word to PDF ---------- */

$('wordToPdfBtn').onclick = () => $('wordInput').click();
$('wordInput').onchange = async () => {
  const file = $('wordInput').files[0];
  $('wordInput').value = '';
  if (!file) return;
  busy(true, 'Opening Word file…');
  try {
    const { docxToPdf } = await import('./word2pdf.js');
    const { blob, pages: n } = await docxToPdf(file, (msg) => { els.busyText.textContent = msg; });
    const name = file.name.replace(/\.docx?$/i, '') + '.pdf';
    const out = new File([blob], name, { type: 'application/pdf' });
    showSheet('PDF ready', [out], out, `${n} page${n === 1 ? '' : 's'}. The layout is kept; text in this PDF can't be selected or searched`);
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not convert this Word file.', 5000);
  } finally {
    busy(false);
  }
};

/* ---------- linking devices ---------- */

function renderQr() {
  const qr = qrcode(0, 'M');
  qr.addData(linkUrl());
  qr.make();
  const img = new Image();
  img.alt = 'QR code to link this device';
  img.src = qr.createDataURL(8, 2);
  $('qrBox').replaceChildren(img);
  $('myCodeText').textContent = formatCode(myCode());
}

function renderDevices() {
  const list = linkedDevices();
  const ul = $('deviceList');
  if (!list.length) {
    ul.innerHTML = '<li class="empty-row">No devices linked yet</li>';
    return;
  }
  ul.replaceChildren(...list.map((d) => {
    const li = document.createElement('li');
    const ic = document.createElement('span');
    ic.className = 'dev-icon';
    ic.innerHTML = icon('devices');
    const info = document.createElement('div');
    info.className = 'dev-info';
    info.innerHTML = '<b></b><br><small></small>';
    info.querySelector('b').textContent = d.name;
    info.querySelector('small').textContent = formatCode(d.code);
    const rm = document.createElement('button');
    rm.className = 'btn ghost danger small';
    rm.textContent = 'Remove';
    rm.onclick = async () => {
      const ok = await ask({
        title: `Unlink ${d.name}?`, text: 'You can link it again any time with the QR code.', art: 'devices',
        actions: [{ label: 'Unlink', value: true, style: 'primary' }, { label: 'Cancel', value: false, style: 'ghost' }],
      });
      if (ok) forgetDevice(d.code);
    };
    li.append(ic, info, rm);
    return li;
  }));
}

function openLinkSheet() {
  renderQr();
  renderDevices();
  $('myNameInput').value = myName();
  $('linkSheet').hidden = false;
  setAcceptNewLinks(true)?.catch?.((err) => {
    console.warn(err);
    toast('Could not reach the linking service. Check your internet connection.', 5000);
  });
}

function closeLinkSheet() {
  $('linkSheet').hidden = true;
  setAcceptNewLinks(false);
}

$('devicesBtn').onclick = openLinkSheet;
$('linkBtn').onclick = openLinkSheet;
$('dockDevices').onclick = openLinkSheet;
$('linkClose').onclick = closeLinkSheet;
$('linkSheet').addEventListener('click', (e) => { if (e.target === $('linkSheet')) closeLinkSheet(); });
$('myNameInput').addEventListener('change', (e) => { if (e.target.value.trim()) setMyName(e.target.value); });

async function doLink(code) {
  busy(true, 'Linking…');
  try {
    const name = await linkWith(code);
    toast(`Linked with ${name}. You can now send files to it.`, 4000);
    renderDevices();
  } catch (err) {
    console.error(err);
    toast(err.message || 'Linking failed.', 5000);
  } finally {
    busy(false);
  }
}

$('codeForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('codeInput').value;
  $('codeInput').value = '';
  doLink(v);
};

let stopScan = null;
$('scanCodeBtn').onclick = async () => {
  $('qrScan').hidden = false;
  try {
    stopScan = await scanQr($('qrVideo'), (code) => {
      $('qrScan').hidden = true;
      stopScan = null;
      doLink(code);
    });
  } catch (err) {
    console.error(err);
    $('qrScan').hidden = true;
    toast('Camera not available. Type the code instead.', 5000);
  }
};
$('qrCancel').onclick = () => {
  if (stopScan) stopScan();
  stopScan = null;
  $('qrScan').hidden = true;
};

function onReceivedFiles(files, from) {
  const download = files.length > 1
    ? null
    : files[0];
  if (download) {
    showSheet(`Received from ${from}`, files, download);
  } else {
    Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })))
      .then((entries) => {
        const zip = new File([makeZip(entries)], 'Received files.zip', { type: 'application/zip' });
        showSheet(`Received from ${from}`, files, zip);
      });
  }
}

/* ---------- start ---------- */

function setupInstallHint() {
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (isIOS && !standalone && !localStorage.getItem('hideInstallHint')) {
    $('installHint').hidden = false;
    $('installHintClose').onclick = () => { $('installHint').hidden = true; localStorage.setItem('hideInstallHint', '1'); };
  }
}

async function start() {
  els.docName.value = localStorage.getItem('docName') || '';
  els.pageSize.value = localStorage.getItem('pageSize') || 'a4';
  setupInstallHint();
  try {
    pages = await store.all();
  } catch (err) {
    console.error(err);
    toast('Saved pages could not be loaded (private browsing?). New scans still work.', 5000);
  }
  if (pages.length && !els.docName.value) els.docName.value = defaultName();
  render();
  initIdPhoto({ ask, showSheet, toast, busy, retake: () => startScan('idphoto') });
  initLink({ toast, onFiles: onReceivedFiles, onDevicesChanged: () => { renderDevices(); if (!els.sheet.hidden) renderSendTargets(); } });
  const linkParam = new URLSearchParams(location.search).get('link');
  if (linkParam) {
    history.replaceState(null, '', location.pathname);
    doLink(linkParam);
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration failed', e));
  }
}

start();
