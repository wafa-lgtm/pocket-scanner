// Minimal Word (.docx) writer: one scanned image per page, A4, narrow margins.
import { makeZip } from './zip.js';

const EMU_PER_TWIP = 635;
const PAGE_W = 11906; // A4 in twips
const PAGE_H = 16838;
const MARGIN = 720;   // 0.5 inch

/**
 * One scanned image per page.
 * @param {{jpeg: Uint8Array, width: number, height: number}[]} images
 */
export function makeDocx(images, opts = {}) {
  const blocks = [];
  images.forEach((img, i) => {
    if (i > 0) blocks.push({ type: 'pagebreak' });
    blocks.push({ type: 'image', ...img });
  });
  return buildDocx(blocks, opts);
}

/**
 * General builder.
 * blocks: {type:'p', text, size?, bold?, align?} | {type:'image', jpeg, width, height} | {type:'pagebreak'}
 */
export function buildDocx(blocks, opts = {}) {
  const maxW = (PAGE_W - 2 * MARGIN) * EMU_PER_TWIP;
  // Leave a little room so the paragraph's line height never pushes the image onto a new page.
  const maxH = (PAGE_H - 2 * MARGIN) * EMU_PER_TWIP * 0.94;
  const images = [];
  let breakNext = false;

  const body = blocks.map((b) => {
    if (b.type === 'pagebreak') { breakNext = true; return ''; }
    const pb = breakNext ? '<w:pageBreakBefore/>' : '';
    breakNext = false;
    if (b.type === 'image') {
      images.push(b);
      const n = images.length;
      const scale = Math.min(maxW / b.width, maxH / b.height);
      const cx = Math.round(b.width * scale);
      const cy = Math.round(b.height * scale);
      return `<w:p><w:pPr>${pb}<w:spacing w:before="0" w:after="0"/><w:jc w:val="center"/></w:pPr>` +
        `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
        `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/>` +
        `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
        `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
        `<pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.jpg"/><pic:cNvPicPr/></pic:nvPicPr>` +
        `<pic:blipFill><a:blip r:embed="rIdImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
        `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    }
    const size = Math.round(Math.min(96, Math.max(6, b.size || 11)) * 2); // half-points
    const rpr = `<w:rPr>${b.bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
    const jc = b.align ? `<w:jc w:val="${b.align}"/>` : '';
    const lines = String(b.text || '').split('\n');
    const runs = lines.map((line, i) =>
      `<w:r>${rpr}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEscape(cleanText(line))}</w:t></w:r>`).join('');
    return `<w:p><w:pPr>${pb}<w:spacing w:before="0" w:after="120"/>${jc}${rpr}</w:pPr>${runs}</w:p>`;
  }).join('');

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>${body || '<w:p/>'}<w:sectPr><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body>
</w:document>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${images.map((_, i) =>
    `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.jpg"/>`).join('')}</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="jpg" ContentType="image/jpeg"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${xmlEscape(opts.title || 'Scan')}</dc:title><dc:creator>Pocket Scanner</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;

  const blob = makeZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'docProps/core.xml', data: core },
    { name: 'word/document.xml', data: document },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    ...images.map((img, i) => ({ name: `word/media/image${i + 1}.jpg`, data: img.jpeg })),
  ]);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// Remove characters that are not allowed in XML.
function cleanText(t) {
  return t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

function xmlEscape(s) {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}
