import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * Word documents without a dependency: a small ZIP reader and writer (zlib does the compression) and Markdown to
 * WordprocessingML. With the firm's template (a .docx or .dotx) the document keeps its styles, page setup, header and
 * footer: only the body is replaced. Also reads the text of a .docx the lawyer sends.
 */

// --- ZIP ---

/** Most a document may hold uncompressed: a ZIP that inflates past it is refused (a ZIP bomb). */
const MAX_UNZIPPED = 64 * 1024 * 1024;

/** The files of a ZIP, by name. Throws on anything that is not a plain ZIP (stored or deflated entries). */
export function unzip(zip: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a ZIP file (a .docx is one)');
  const entries = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('broken ZIP central directory');
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLen = zip.readUInt16LE(at + 28);
    const skip = nameLen + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + skip;
    if (name.endsWith('/')) continue;
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('broken ZIP entry');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_UNZIPPED }) : undefined;
    if (!data) throw new Error(`ZIP entry ${name} uses an unknown compression`);
    total += data.length;
    if (total > MAX_UNZIPPED) throw new Error('the document is too large once unzipped');
    files.set(name, data);
  }
  return files;
}

/** A ZIP of the files, deflated, names in UTF-8. */
export function zip(files: Map<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0x21, 12); // 1980-01-01: a fixed date, so the same input gives the same bytes
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(head, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// --- reading a .docx ---

const decode = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()]!,
  );

/** The text of a .docx: one line per paragraph. */
export function docxText(file: Buffer): string {
  const xml = unzip(file).get('word/document.xml')?.toString('utf8');
  if (!xml) throw new Error('not a Word document: word/document.xml is missing');
  return decode(
    xml
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<w:br\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// --- Markdown to WordprocessingML ---

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Inline Markdown (**bold**, *italic*, `code`) as runs. */
function runs(text: string, base = ''): string {
  const out: string[] = [];
  const re = /(\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|`([^`]+)`)/g;
  let last = 0;
  const run = (t: string, props: string) => t && out.push(`<w:r>${props || base ? `<w:rPr>${base}${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`);
  for (const m of text.matchAll(re)) {
    run(text.slice(last, m.index), '');
    if (m[2] !== undefined) run(m[2], '<w:b/>');
    else if (m[3] !== undefined || m[4] !== undefined) run(m[3] ?? m[4], '<w:i/>');
    else run(m[5], '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>');
    last = m.index + m[0].length;
  }
  run(text.slice(last), '');
  return out.join('');
}

/** The style ids a template gives the built-in styles (a Portuguese Word names "heading 1" Ttulo1): by the style's name. */
function styleIds(stylesXml: string): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>[\s\S]*?<w:name w:val="([^"]+)"/g)) ids[m[2].toLowerCase()] = m[1];
  return ids;
}

type Styles = {
  heading: (level: number) => string;
  quote: string;
  title: string;
};

function styles(stylesXml: string): Styles {
  const ids = styleIds(stylesXml);
  // A style the template lacks: direct formatting, so the document still reads right.
  return {
    heading: (level) => (ids[`heading ${level}`] ? `<w:pStyle w:val="${ids[`heading ${level}`]}"/>` : `<w:keepNext/><w:spacing w:before="240" w:after="120"/>`),
    quote: ids.quote ? `<w:pStyle w:val="${ids.quote}"/>` : `<w:ind w:left="1134"/>`,
    title: ids.title ? `<w:pStyle w:val="${ids.title}"/>` : `<w:jc w:val="center"/>`,
  };
}

const para = (pPr: string, body: string) => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${body}</w:p>`;

function table(rows: string[][]): string {
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('');
  const cells = (row: string[], header: boolean) =>
    `<w:tr>${row.map((c) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para('', runs(c.trim(), header ? '<w:b/>' : ''))}</w:tc>`).join('')}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${rows.map((r, i) => cells(r, i === 0)).join('')}</w:tbl>${para('', '')}`;
}

/** The body of a document from Markdown: headings, paragraphs, lists, quotes and tables. Exported for tests. */
export function markdownBody(markdown: string, stylesXml = ''): string {
  const s = styles(stylesXml);
  const out: string[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) out.push(para('<w:jc w:val="both"/>', runs(paragraph.join(' '))));
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*(\d+[.)])\s+(.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (heading) {
      flush();
      const level = heading[1].length;
      out.push(para(level === 1 && !out.length ? s.title : s.heading(Math.min(level, 3)), runs(heading[2], stylesXml.includes('heading 1') ? '' : '<w:b/>')));
    } else if (/^\s*\|/.test(line)) {
      flush();
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        const cells = lines[i]
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|');
        if (!cells.every((c) => /^\s*:?-{2,}:?\s*$/.test(c))) rows.push(cells);
      }
      i--;
      out.push(table(rows));
    } else if (/^\s*>/.test(line)) {
      flush();
      out.push(para(s.quote, runs(line.replace(/^\s*>\s?/, ''), '<w:i/>')));
    } else if (bullet || numbered) {
      flush();
      const text = bullet ? `• ${bullet[1]}` : `${numbered![1]} ${numbered![2]}`;
      out.push(para('<w:ind w:left="720" w:hanging="360"/>', runs(text)));
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) flush();
    else paragraph.push(line.trim());
  }
  flush();
  return out.join('');
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const DEFAULT_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="2268"/><w:spacing w:line="240" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
</w:styles>`;

const SECTION = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:right="1134" w:bottom="1134" w:left="1701" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>';

/** A fresh .docx with an A4 page and plain styles, for a firm that sent no template. */
function blankDocx(): Map<string, Buffer> {
  const b = (s: string) => Buffer.from(s, 'utf8');
  return new Map([
    [
      '[Content_Types].xml',
      b(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
      ),
    ],
    [
      '_rels/.rels',
      b(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
    ],
    [
      'word/_rels/document.xml.rels',
      b(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      ),
    ],
    ['word/styles.xml', b(DEFAULT_STYLES)],
    ['word/document.xml', b(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${SECTION}</w:body></w:document>`)],
  ]);
}

/**
 * A .docx of the Markdown, in the firm's template when there is one: the template's body is replaced, its last section
 * (page size, margins, header and footer) kept. Throws when the template is not a Word document.
 */
export function toDocx(markdown: string, template?: Buffer): Buffer {
  const files = template ? unzip(template) : blankDocx();
  const doc = files.get('word/document.xml')?.toString('utf8');
  if (!doc) throw new Error('the template is not a Word document: word/document.xml is missing');
  const open = /<w:body[^>]*>/.exec(doc);
  const close = doc.lastIndexOf('</w:body>');
  if (!open || close < 0) throw new Error('the template has no document body');
  const inner = doc.slice(open.index + open[0].length, close);
  // The body's own section is its last child. A template whose last section break sits in a paragraph has none: the default.
  const tail = inner.slice(Math.max(0, inner.lastIndexOf('<w:sectPr')));
  const section = /^<w:sectPr\b(?:[^>]*\/>|[\s\S]*<\/w:sectPr>)\s*$/.test(tail) ? tail.trim() : SECTION;
  const body = markdownBody(markdown, files.get('word/styles.xml')?.toString('utf8') ?? '');
  files.set('word/document.xml', Buffer.from(doc.slice(0, open.index + open[0].length) + body + section + doc.slice(close), 'utf8'));
  // A .dotx template makes a document, not another template.
  const types = files.get('[Content_Types].xml')?.toString('utf8');
  if (types) files.set('[Content_Types].xml', Buffer.from(types.replace('wordprocessingml.template.main+xml', 'wordprocessingml.document.main+xml'), 'utf8'));
  return zip(files);
}
