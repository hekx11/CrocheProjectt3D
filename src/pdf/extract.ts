import { layoutPages, type PageRuns } from './layout';

type PdfJs = typeof import('pdfjs-dist');

let lib: Promise<PdfJs> | null = null;

/** Lazy-load pdf.js (≈0.5 MB) only when the user imports a PDF. Everything stays on the device. */
async function pdfjs(): Promise<PdfJs> {
  if (!lib) {
    lib = (async () => {
      const m = await import('pdfjs-dist');
      const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      m.GlobalWorkerOptions.workerSrc = worker.default;
      return m;
    })();
  }
  return lib;
}

/** Real patterns are a few dozen pages; reading thousands would freeze the tab. */
export const MAX_PAGES = 80;

/** The PDF is locked with a password: ask for it (wrong = the one given did not open it). */
export class PdfLockedError extends Error {
  constructor(public wrong: boolean) {
    super(wrong ? 'that password did not open this PDF' : 'this PDF is locked with a password');
    this.name = 'PdfLockedError';
  }
}

export async function readPdfRuns(data: ArrayBuffer, lib?: PdfJs, onPage?: (i: number, n: number) => void, password?: string): Promise<{ pages: PageRuns[]; doc: any; total: number }> {
  const m = lib ?? (await pdfjs());
  const task = m.getDocument({ data: new Uint8Array(data), ...(password ? { password } : {}) });
  let doc: any;
  try {
    doc = await task.promise;
  } catch (err) {
    task.destroy(); // a failed load would otherwise leave its worker running
    throw friendly(err);
  }
  const pages: PageRuns[] = [];
  const n = Math.min(doc.numPages, MAX_PAGES);
  for (let i = 1; i <= n; i++) {
    onPage?.(i, n);
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const runs = (tc.items as any[])
      .filter((it) => typeof it.str === 'string')
      .map((it) => ({ str: it.str as string, x: it.transform[4], y: vp.height - it.transform[5], w: it.width as number, size: Math.hypot(it.transform[0], it.transform[1]) }));
    pages.push({ runs, width: vp.width, height: vp.height });
  }
  return { pages, doc, total: doc.numPages };
}

/** pdf.js errors are written for developers; say what happened in plain words. */
function friendly(err: unknown): Error {
  const name = (err as Error)?.name ?? '';
  // pdf.js: code 1 = a password is needed, 2 = the one given is wrong
  if (name === 'PasswordException') return new PdfLockedError((err as { code?: number }).code === 2);
  if (name === 'InvalidPDFException' || name === 'MissingPDFException') return new Error('this file is not a readable PDF, it may be damaged');
  return err instanceof Error ? err : new Error(String(err));
}

export async function importPdf(file: File, onPage?: (i: number, n: number) => void, password?: string) {
  const buf = await file.arrayBuffer();
  const { pages, doc, total } = await readPdfRuns(buf, undefined, onPage, password);
  const result = layoutPages(pages);
  if (total > pages.length) result.warnings.unshift(`Only the first ${pages.length} of ${total} pages were read.`);
  return { ...result, doc };
}

/** Render a page thumbnail for the review step. */
export async function renderPage(doc: any, pageIndex: number, canvas: HTMLCanvasElement, width = 420) {
  const page = await doc.getPage(pageIndex + 1);
  const vp0 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: (width / vp0.width) * Math.min(2, window.devicePixelRatio || 1) });
  canvas.width = vp.width;
  canvas.height = vp.height;
  canvas.style.width = `${width}px`;
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp, canvas }).promise;
}
