import { constants, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { agentDir, readAgentFile, runAgent } from '../../core.ts';
import { docxText } from './docx.ts';

/**
 * A document of the case as text the agents read, each page marked so a fact can be cited by its page
 * ("[contrato.pdf, p. 3]"). PDFs are read with pdftotext, and a page without text (a scan) with OCR (tesseract, in
 * Portuguese). Untrusted files: the tools run as the agents' user, in a folder of their own.
 */

export const DOCUMENT_TYPES = ['.pdf', '.docx', '.txt', '.md'];
/** Fewer letters than this on a PDF page: a scan, read by OCR. */
const SCANNED = 10;
/** Pages read by OCR per document, at most: each takes up to two tool runs. Past it, a page without text is marked. */
const OCR_PAGES = 200;
const TOOL_MS = 120_000;

export const pageMark = (name: string, page: number) => `[${name}, p. ${page}]`;

/** The pages of a PDF's text (pdftotext ends each page with a form feed). Exported for tests. */
export const pdfPages = (text: string): string[] => text.split('\f').slice(0, text.endsWith('\f') ? -1 : undefined);

async function readPdf(file: string, name: string, signal?: AbortSignal): Promise<string> {
  const dir = agentDir('pdf');
  try {
    const pdf = join(dir, 'doc.pdf');
    // A new file: the folder is the agents' too, and a link planted there must not be followed.
    copyFileSync(file, pdf, constants.COPYFILE_EXCL);
    // To a file: the standard output comes trimmed, and a blank first or last page would vanish with its form feed.
    await runAgent('pdftotext', ['-enc', 'UTF-8', pdf, join(dir, 'doc.txt')], { cwd: dir, timeoutMs: TOOL_MS, signal });
    const pages = pdfPages(readAgentFile(join(dir, 'doc.txt')).toString('utf8'));
    const out: string[] = [];
    let ocrPages = 0;
    for (const [i, text] of pages.entries()) {
      signal?.throwIfAborted();
      let page = text.trim();
      if (page.replace(/[^\p{L}]/gu, '').length < SCANNED && ocrPages >= OCR_PAGES) page ||= `(página sem texto: o OCR lê até ${OCR_PAGES} páginas por documento; confira no original)`;
      else if (page.replace(/[^\p{L}]/gu, '').length < SCANNED) {
        ocrPages++;
        const n = String(i + 1);
        // A page OCR cannot read is marked, not fatal: the lawyer reads it in the original. A4 at 300 dpi at most.
        const ocr = await runAgent('pdftoppm', ['-f', n, '-l', n, '-r', '300', '-scale-to', '3508', '-gray', '-png', '-singlefile', pdf, join(dir, 'page')], { cwd: dir, timeoutMs: TOOL_MS, signal })
          .then(() => runAgent('tesseract', [join(dir, 'page.png'), 'stdout', '-l', 'por'], { cwd: dir, timeoutMs: TOOL_MS, signal }))
          .then(
            (t) => t.trim(),
            () => '',
          );
        signal?.throwIfAborted();
        // What the page's text layer has (a table of amounts, a date) stays when OCR reads nothing.
        page = ocr ? `(texto lido por OCR: confira no original)\n${ocr}` : page || '(página sem texto legível: confira no original)';
      }
      out.push(`${pageMark(name, i + 1)}\n${page}`);
    }
    return out.join('\n\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A document's text with its page marks; throws for a type it cannot read. */
export async function documentText(file: string, name: string, signal?: AbortSignal): Promise<string> {
  const ext = extname(name).toLowerCase();
  if (ext === '.pdf') return readPdf(file, name, signal);
  if (ext === '.docx') return `${pageMark(name, 1)}\n${docxText(readFileSync(file))}`;
  if (ext === '.txt' || ext === '.md') return `${pageMark(name, 1)}\n${readFileSync(file, 'utf8')}`;
  throw new Error(`${name}: send ${DOCUMENT_TYPES.join(', ')} files`);
}
