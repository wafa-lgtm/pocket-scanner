// Minimal PDF writer: one JPEG image per page (embedded as-is via DCTDecode).

export const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

/**
 * @param {{jpeg: Uint8Array, width: number, height: number}[]} images
 * @param {{size?: 'a4'|'letter'|'fit', margin?: number, title?: string}} opts
 * @returns {Blob}
 */
export function makePdf(images, opts = {}) {
  const size = opts.size || 'a4';
  const margin = opts.margin ?? 18; // points (0.25 inch)
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;

  const push = (data) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };

  // Object numbering: 1 catalog, 2 pages, 3 info, then per page: page, content, image.
  const pageObjNums = images.map((_, i) => 4 + i * 3);
  const objCount = 3 + images.length * 3;

  const beginObj = (n) => { offsets[n] = length; push(`${n} 0 obj\n`); };
  const endObj = () => push('\nendobj\n');

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  beginObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  beginObj(2);
  push(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${images.length} >>`);
  endObj();

  beginObj(3);
  push(`<< /Producer (Pocket Scanner) /Title (${pdfString(opts.title || 'Scan')}) /CreationDate (D:${pdfDate()}) >>`);
  endObj();

  images.forEach((img, i) => {
    const pageN = 4 + i * 3;
    const contentN = pageN + 1;
    const imageN = pageN + 2;

    let pw, ph;
    if (img.pageSize) {
      [pw, ph] = img.pageSize; // exact page (e.g. from a Word document)
    } else if (size === 'fit') {
      // Keep the image's aspect ratio; width of an A4 page.
      pw = PAGE_SIZES.a4[0];
      ph = (img.height / img.width) * pw;
    } else {
      [pw, ph] = PAGE_SIZES[size];
      if (img.width > img.height) [pw, ph] = [ph, pw]; // landscape page for landscape scans
    }
    const m = size === 'fit' || img.pageSize ? 0 : margin;
    const scale = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    const dx = (pw - dw) / 2;
    const dy = (ph - dh) / 2;

    beginObj(pageN);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] ` +
      `/Resources << /XObject << /Im${i} ${imageN} 0 R >> >> /Contents ${contentN} 0 R >>`);
    endObj();

    const content = `q\n${f(dw)} 0 0 ${f(dh)} ${f(dx)} ${f(dy)} cm\n/Im${i} Do\nQ\n`;
    beginObj(contentN);
    push(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    endObj();

    beginObj(imageN);
    push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>\nstream\n`);
    push(img.jpeg);
    push('\nendstream');
    endObj();
  });

  const xrefStart = length;
  let xref = `xref\n0 ${objCount + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= objCount; n++) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${objCount + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return new Blob(chunks, { type: 'application/pdf' });
}

function f(n) { return Number(n.toFixed(2)).toString(); }

function pdfString(s) {
  // Keep it ASCII-safe; escape PDF string delimiters.
  return s.replace(/[^\x20-\x7e]/g, '_').replace(/([\\()])/g, '\\$1');
}

function pdfDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
