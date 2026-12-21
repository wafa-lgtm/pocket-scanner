// PDF -> editable Word. Reads the text that is stored inside the PDF (no OCR).
// Pages that contain no text (e.g. scanned pages) are kept as pictures.
import { buildDocx } from './docx.js';

let pdfjs;
async function loadPdfJs() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).toString();
  }
  return pdfjs;
}

/**
 * @param {File} file
 * @param {(msg: string) => void} progress
 * @returns {Promise<{blob: Blob, textPages: number, imagePages: number}>}
 */
export async function pdfToDocx(file, progress = () => {}) {
  const lib = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  let doc;
  try {
    doc = await lib.getDocument({ data, isEvalSupported: false }).promise;
  } catch (err) {
    if (err && err.name === 'PasswordException') throw new Error('This PDF is password protected.');
    throw new Error('This file could not be read as a PDF.');
  }

  const blocks = [];
  let textPages = 0, imagePages = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    progress(`Reading page ${n} of ${doc.numPages}…`);
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const paragraphs = toParagraphs(content.items.filter((it) => 'str' in it));
    if (n > 1) blocks.push({ type: 'pagebreak' });
    if (paragraphs.length) {
      textPages++;
      blocks.push(...paragraphs);
    } else {
      imagePages++;
      blocks.push({ type: 'image', ...(await renderPageJpeg(page)) });
    }
    page.cleanup();
  }
  await doc.destroy();
  return { blob: buildDocx(blocks, { title: file.name.replace(/\.pdf$/i, '') }), textPages, imagePages };
}

function toParagraphs(items) {
  const parts = items
    .filter((it) => it.str && it.str.trim() !== '' || it.hasEOL)
    .map((it) => {
      const [a, b, c, d, x, y] = it.transform;
      return { str: it.str, x, y, w: it.width, size: Math.hypot(c, d) || Math.hypot(a, b) || 10 };
    })
    .filter((p) => p.str.trim() !== '');
  if (!parts.length) return [];

  // Group into lines (PDF y grows upwards).
  parts.sort((p, q) => q.y - p.y || p.x - q.x);
  const lines = [];
  for (const p of parts) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - p.y) < Math.max(line.size, p.size) * 0.5) {
      line.parts.push(p);
      line.size = Math.max(line.size, p.size);
    } else {
      lines.push({ y: p.y, size: p.size, parts: [p] });
    }
  }
  for (const line of lines) {
    line.parts.sort((p, q) => p.x - q.x);
    let text = '', end = null;
    for (const p of line.parts) {
      if (end !== null && p.x - end > p.size * 0.15 && !text.endsWith(' ') && !p.str.startsWith(' ')) text += ' ';
      text += p.str;
      end = p.x + p.w;
    }
    line.text = text.replace(/\s+/g, ' ').trim();
    line.x = line.parts[0].x;
  }

  const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)] || 11;

  // Join lines into paragraphs: break on big vertical gaps or a change of text size.
  const paragraphs = [];
  let cur = null, prev = null;
  for (const line of lines) {
    if (!line.text) continue;
    const gap = prev ? prev.y - line.y : 0;
    const newPara = !cur || gap > Math.max(prev.size, line.size) * 1.75 ||
      Math.abs(line.size - cur.size) > Math.max(1, cur.size * 0.15);
    if (newPara) {
      cur = { type: 'p', text: line.text, size: line.size, bold: line.size >= body * 1.25 };
      paragraphs.push(cur);
    } else {
      cur.text = cur.text.endsWith('-') ? cur.text.slice(0, -1) + line.text : `${cur.text} ${line.text}`;
    }
    prev = line;
  }
  // Scale PDF units to sensible Word point sizes.
  for (const p of paragraphs) p.size = Math.round(Math.max(8, Math.min(40, p.size)) * 2) / 2;
  return paragraphs;
}

async function renderPageJpeg(page) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2.5, 1800 / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height };
}
