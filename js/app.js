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
  $('shutterIcon').innerHTML = `<use href="#i-${m === 'photo' ? 'camera' : 'scan'}"/>`;
  const chip = document.querySelector(`.mode-chip[data-mode="${m}"]`);
  if (chip && fromStrip) chip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
}
setMode(mode);
$('heroStart').onclick = () => els.cameraInput.click();

function openCamera() { els.cameraInput.click(); }
function openGallery() {
  els.galleryInput.multiple = mode !== 'photo';
  els.galleryInput.click();
}

document.querySelectorAll('[data-action="camera"]').forEach((b) => { b.onclick = openCamera; });
document.querySelectorAll('[data-action="gallery"]').forEach((b) => {
  b.onclick = () => {
    if (b.classList.contains('t-imgpdf')) setMode('paper');
    openGallery();
  };
});
document.querySelectorAll('[data-start]').forEach((b) => {
  b.onclick = () => {
    setMode(b.dataset.start);
    const chip = document.querySelector(`.mode-chip[data-mode="${b.dataset.start}"]`);
    if (chip) chip.scrollIntoView({ inline: 'center', block: 'nearest' });
    openCamera();
  };
});

els.cameraInput.onchange = async () => {
  const files = [...els.cameraInput.files];
  els.cameraInput.value = '';
  if (!files.length) return;
  const m = MODES[mode];
  if (m.kind === 'id') return idFlow(files);
  if (m.kind === 'passport') return passportFlow(files[0]);
  if (m.kind === 'photo') return photoFlow(files[0]);
  const added = await addFiles(files, m);
  if (added.length === 1) openEditor(added[0], { scanMore: true, title: m.label, mode });
};

els.galleryInput.onchange = async () => {
  const files = [...els.galleryInput.files];
  els.galleryInput.value = '';
  if (!files.length) return;
  const m = MODES[mode];
  if (m.kind === 'id') return idFlow(files.slice(0, 2));
  if (m.kind === 'passport') return passportFlow(files[0]);
  if (m.kind === 'photo') return photoFlow(files[0]);
  const added = await addFiles(files, m);
  if (added.length) toast(`${added.length} picture${added.length > 1 ? 's' : ''} added. Tap a page to adjust it.`);
};

/** Open the camera or the photo picker and wait for one picture (null if cancelled). */
function pickFile(useCamera) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (useCamera) input.setAttribute('capture', 'environment');
    input.onchange = () => resolve(input.files[0] || null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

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

/** Load a picture into a temporary page and let the person crop it / pick a look. */
async function editTemp(file, { autoCrop, filter, aspect = 0, ...opts }) {
  busy(true, 'Opening picture…');
  await nextFrame();
  let page;
  try {
    const { blob, canvas } = await normalizeFile(file);
    page = {
      id: uid(), original: blob, rotation: 0,
      quad: (autoCrop && detectDocument(canvas)) || FULL_QUAD, filter, aspect,
    };
  } catch (err) {
    busy(false);
    toast(err.message || 'Could not open that picture.', 5000);
    return null;
  }
  busy(false);
  return new Promise((resolve) => {
    openEditor(page, { ...opts, onSave: (p) => resolve(p), onCancel: () => resolve(null) });
  });
}

/* ---------- ID card ---------- */

async function idFlow(files) {
  const front = await editTemp(files[0], {
    mode: 'id', autoCrop: true, filter: 'enhance', aspect: MODES.id.aspect, title: 'Front of the card', saveLabel: 'Next',
  });
  if (!front) return;

  let back = null;
  let nextFile = files[1] || null;
  while (!back) {
    if (!nextFile) {
      const choice = await ask({
        title: 'Now the back side',
        text: 'Turn the card over and scan the other side.',
        art: 'id',
        actions: [
          { label: 'Scan back side', value: 'camera', icon: 'camera', style: 'primary' },
          { label: 'Pick from photos', value: 'gallery', icon: 'image' },
          { label: 'Front side only', value: 'skip', style: 'ghost' },
        ],
      });
      if (!choice || choice === 'skip') break;
      nextFile = await pickFile(choice === 'camera');
      if (!nextFile) continue;
    }
    back = await editTemp(nextFile, {
      mode: 'id', autoCrop: true, filter: front.filter, aspect: MODES.id.aspect, title: 'Back of the card', saveLabel: 'Done',
    });
    nextFile = null;
    if (!back) {
      const again = await ask({
        title: 'Skip the back side?',
        actions: [
          { label: 'Try the back side again', value: 'retry', style: 'primary' },
          { label: 'Front side only', value: 'skip', style: 'ghost' },
        ],
      });
      if (again !== 'retry') break;
    }
  }

  busy(true, 'Putting the card on a page…');
  await nextFrame();
  try {
    const page = await addComposedPage(await composeIdPage(front, back), 'id', 'ID card');
    busy(false);
    await offerSave(page, 'ID card added',
      back ? 'Both sides are on one page, at real size for printing.' : 'The card is on a page, at real size for printing.', 'id');
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not create the ID card page.', 5000);
  } finally {
    busy(false);
  }
}

/** A4 page (200 dpi) with the card sides at their real size (85.6 × 54 mm). */
function composeIdPage(front, back) {
  return composeRealSize([front, back].filter(Boolean), 85.6, 54);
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

/* ---------- Passport ---------- */

async function passportFlow(file) {
  const scan = await editTemp(file, {
    mode: 'passport', autoCrop: true, filter: 'enhance', aspect: MODES.passport.aspect,
    title: 'Passport photo page', saveLabel: 'Done',
  });
  if (!scan) return;
  busy(true, 'Putting the passport on a page…');
  await nextFrame();
  try {
    // ID-3 size (passport data page): 125 × 88 mm.
    const page = await addComposedPage(await composeRealSize([scan], 125, 88), 'passport', 'Passport');
    busy(false);
    await offerSave(page, 'Passport added', 'The photo page is on an A4 page at real size, ready to print or send.', 'passport');
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not create the passport page.', 5000);
  } finally {
    busy(false);
  }
}

/* ---------- Photo with filters ---------- */

async function photoFlow(file) {
  const photo = await editTemp(file, {
    mode: 'photo', autoCrop: false, filter: 'p-auto', title: 'Photo', saveLabel: 'Save', startTab: 'look',
  });
  if (!photo) return;
  const name = `Photo ${defaultName().slice(5)}.jpg`;
  const f = new File([photo.processed], name, { type: 'image/jpeg' });
  showSheet('Photo ready', [f], f);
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
      if (next === 'more') openCamera();
    }
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not save the page.');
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

async function exportAs(kind, list = pages) {
  if (!list.length) return;
  busy(true, 'Creating file…');
  await nextFrame();
  try {
    const base = fileBase();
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
