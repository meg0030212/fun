/* Turns uploaded files into base pictures: images are scaled down and compressed, PDFs are
   rendered page by page (pdf.js is only downloaded when a PDF is chosen). */
import { MAX_PDF_PAGES } from './model';
import { loadImage } from './render';

export interface Pic { src: string; nw: number; nh: number }

const MAX_SIDE = 2400;

/** encode a canvas as JPEG or PNG, whichever is smaller (photos → JPEG, screenshots → often PNG) */
export function encodeCanvas(cv: HTMLCanvasElement): string {
  const jpg = cv.toDataURL('image/jpeg', 0.85);
  const png = cv.toDataURL('image/png');
  return png.length <= jpg.length * 1.15 ? png : jpg;
}

/** scale a picture down to at most MAX_SIDE pixels and re-encode it when that saves space */
export async function preparePicture(src: string, bytes = src.length * 0.75): Promise<Pic> {
  const img = await loadImage(src);
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  if (!w0 || !h0) throw new Error('無法讀取這張圖片');
  const s = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  if (s === 1 && bytes <= 400_000) return { src, nw: w0, nh: h0 };
  const w = Math.round(w0 * s), h = Math.round(h0 * s);
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const out = encodeCanvas(cv);
  return out.length < src.length || s < 1 ? { src: out, nw: w, nh: h } : { src, nw: w0, nh: h0 };
}

function readAsDataURL(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as string);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}

export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImage = (f: File) => f.type.startsWith('image/');

export async function fileToPictures(file: File, progress?: (msg: string) => void): Promise<{ pics: Pic[]; kind: 'image' | 'pdf'; total?: number }> {
  if (isPdf(file)) {
    progress?.('正在載入 PDF 工具…');
    const { pdfToPictures } = await import('./pdf');
    const r = await pdfToPictures(await file.arrayBuffer(), MAX_PDF_PAGES, (i, n) => progress?.(`正在轉換 PDF（第 ${i}/${n} 頁）…`));
    return { pics: r.pics, kind: 'pdf', total: r.total };
  }
  if (isImage(file)) {
    progress?.('正在處理圖片…');
    return { pics: [await preparePicture(await readAsDataURL(file), file.size)], kind: 'image' };
  }
  throw new Error('只能使用圖片或 PDF 檔案');
}

/** an existing image block's picture: data URLs are used directly, other URLs are copied in when the site allows it */
export async function urlToPicture(url: string): Promise<Pic> {
  if (url.startsWith('data:')) return preparePicture(url);
  try {
    const r = await fetch(url, { mode: 'cors' });
    if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob();
    if (!blob.type.startsWith('image/')) throw new Error('not an image');
    return await preparePicture(await readAsDataURL(blob), blob.size);
  } catch {
    // the site doesn't allow copying: keep the link (it still shows, but can't be exported)
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('無法讀取這張圖片'));
      i.src = url;
    });
    return { src: url, nw: img.naturalWidth, nh: img.naturalHeight };
  }
}
