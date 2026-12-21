// Word (.docx) -> PDF, entirely in the browser.
// docx-preview lays the document out like Word does; html2canvas takes a picture
// of each page; our PDF writer puts the pages together. The text in the PDF is
// part of the page image (not selectable), but the layout is kept.
import { makePdf } from './pdf.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the converter. Check your connection and try again.'));
    document.head.append(s);
  });
}

async function loadLibs() {
  if (!window.JSZip) await loadScript('vendor/jszip.min.js');
  if (!window.docx || !window.docx.renderAsync) await loadScript('vendor/docx-preview.min.js');
  if (!window.html2canvas) await loadScript('vendor/html2canvas.min.js');
}

const PX_TO_PT = 0.75;
const TARGET_PAGE_PX = 1240; // ~150 dpi for A4 width

/**
 * @param {File} file a .docx file
 * @param {(msg: string) => void} progress
 * @returns {Promise<{blob: Blob, pages: number}>}
 */
export async function docxToPdf(file, progress = () => {}) {
  if (/\.doc$/i.test(file.name)) {
    throw new Error('Old .doc files are not supported. Open it in Word and save it as .docx first.');
  }
  progress('Loading converter…');
  await loadLibs();

  // Hidden, unclipped in the copy html2canvas renders (see onclone).
  const host = document.createElement('div');
  host.id = 'w2pHost';
  host.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
  const styleBox = document.createElement('div');
  const body = document.createElement('div');
  body.style.cssText = 'position:absolute;left:0;top:0;width:max-content;background:#fff;';
  host.append(styleBox, body);
  document.body.append(host);

  try {
    progress('Reading Word document…');
    try {
      await window.docx.renderAsync(await file.arrayBuffer(), body, styleBox, {
        inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false,
        renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
        useBase64URL: true, ignoreWidth: false, ignoreHeight: false, experimental: true,
      });
    } catch (err) {
      console.error(err);
      throw new Error('This file could not be read as a Word document (.docx).');
    }
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await waitForImages(body);

    const sections = [...body.querySelectorAll('section.docx')];
    if (!sections.length) throw new Error('This Word document looks empty.');

    // Work out where every page starts and ends.
    const plan = [];
    for (const sec of sections) {
      const cs = getComputedStyle(sec);
      const padTop = parseFloat(cs.paddingTop) || 0;
      const padBottom = parseFloat(cs.paddingBottom) || 0;
      const width = sec.offsetWidth;
      const pageH = Math.max(parseFloat(cs.minHeight) || 0, 100) || width * 1.414;
      const total = sec.offsetHeight;
      const contentH = Math.max(100, pageH - padTop - padBottom);
      const blocks = [...sec.querySelectorAll('p, tr, img, li, h1, h2, h3, h4, h5, h6, svg')]
        .map((el) => { const r = rel(el, sec); return { top: r.top, bottom: r.top + r.height }; });

      let start = 0;
      let first = true;
      while (true) {
        const limit = (first ? padTop : start) + contentH;
        if (total - padBottom <= limit + 1) {
          plan.push({ sec, width, pageH, padTop, start, end: total, first });
          break;
        }
        // Break before the block that would be cut, if that block starts on this page.
        const minTop = start + contentH * 0.3;
        let cut = limit;
        for (const b of blocks) {
          if (b.top < limit && b.bottom > limit && b.top > minTop && b.top < cut) cut = b.top;
        }
        plan.push({ sec, width, pageH, padTop, start, end: cut, first });
        start = cut;
        first = false;
      }
    }

    const images = [];
    for (let i = 0; i < plan.length; i++) {
      progress(`Creating page ${i + 1} of ${plan.length}…`);
      const p = plan[i];
      const scale = Math.min(2, TARGET_PAGE_PX / p.width);
      const shot = await window.html2canvas(p.sec, {
        x: 0, y: p.start, // html2canvas 1.4: offsets relative to the element
        width: p.width, height: Math.max(1, p.end - p.start),
        scale, backgroundColor: '#ffffff', logging: false, useCORS: true,
        scrollX: 0, scrollY: 0, windowWidth: Math.max(1400, p.width + 40), windowHeight: Math.max(1000, body.offsetHeight),
        onclone: (doc) => {
          const h = doc.getElementById('w2pHost');
          h.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;opacity:1;';
        },
      });
      const page = document.createElement('canvas');
      page.width = Math.round(p.width * scale);
      page.height = Math.round(p.pageH * scale);
      const ctx = page.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, page.width, page.height);
      ctx.drawImage(shot, 0, p.first ? 0 : Math.round(p.padTop * scale));
      const blob = await new Promise((r) => page.toBlob(r, 'image/jpeg', 0.9));
      images.push({
        jpeg: new Uint8Array(await blob.arrayBuffer()),
        width: page.width, height: page.height,
        pageSize: [p.width * PX_TO_PT, p.pageH * PX_TO_PT],
      });
      await new Promise((r) => setTimeout(r, 0));
    }

    const title = file.name.replace(/\.docx$/i, '');
    return { blob: makePdf(images, { title }), pages: images.length };
  } finally {
    host.remove();
  }
}

function rel(el, ancestor) {
  const a = ancestor.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return { top: r.top - a.top, height: r.height };
}

function waitForImages(root) {
  return Promise.all([...root.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => {
    img.onload = img.onerror = r;
  }))));
}
