/* Renders PDF pages to pictures with pdf.js (loaded on demand, only when a PDF is chosen). */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { encodeCanvas, Pic } from './images';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** pixel width each page is rendered at (about 150 dpi for A4) */
const PAGE_PX = 1240;

export async function pdfToPictures(data: ArrayBuffer, maxPages: number, onPage?: (i: number, n: number) => void): Promise<{ pics: Pic[]; total: number }> {
  // character maps (needed by many Chinese PDFs), standard fonts and decoders are copied into the build under pdfjs/
  const base = new URL('pdfjs/', document.baseURI).href;
  const task = pdfjs.getDocument({
    data,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
  });
  let pdf: pdfjs.PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (e: any) {
    if (e?.name === 'PasswordException') throw new Error('這份 PDF 有密碼保護，請先移除密碼再上傳。');
    throw new Error('無法開啟這份 PDF，檔案可能已損毀。');
  }
  try {
    const total = pdf.numPages;
    const n = Math.min(total, maxPages);
    const pics: Pic[] = [];
    for (let i = 1; i <= n; i++) {
      onPage?.(i, n);
      const page = await pdf.getPage(i);
      const v1 = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, PAGE_PX / v1.width) });
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(viewport.width);
      cv.height = Math.ceil(viewport.height);
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvas: cv, canvasContext: ctx, viewport }).promise;
      pics.push({ src: encodeCanvas(cv), nw: cv.width, nh: cv.height });
      page.cleanup();
    }
    return { pics, total };
  } finally {
    void task.destroy();
  }
}
