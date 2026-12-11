/* 圖片標註 block: a picture or PDF to draw arrows, boxes, text, notes and highlights on. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Block } from '../types';
import { getState, useStore } from '../store';
import { askConfirm, toast } from '../ui';
import { Editable } from './Editable';
import { Annotator, AnnotatorApi } from '../annotate/Annotator';
import { AnnotDoc, docSizeLabel, isAnnotDoc, makeDoc, MAX_PDF_PAGES } from '../annotate/model';
import { fileToPictures, isImage, isPdf } from '../annotate/images';
import { AIcon } from '../annotate/icons';

type Kind = 'structural' | 'typing' | 'silent';
interface Props {
  block: Block;
  pageId: string;
  readOnly: boolean;
  update: (patch: Partial<Block>, kind?: Kind) => void;
}

const DEFAULT_H = 600;
const MIN_H = 240;
const MAX_H = 2400;
/** roughly what browsers let one site keep; past this, saving can fail */
const STORAGE_LIMIT = 4_800_000;

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function AnnotationBlock({ block, pageId, readOnly, update }: Props) {
  const doc = isAnnotDoc(block.annot) ? block.annot : null;
  const title = useStore((s) => s.pages[pageId]?.title || '');
  const [busy, setBusy] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [h, setH] = useState(block.height || DEFAULT_H);
  const [dragOver, setDragOver] = useState(false);
  const api = useRef<AnnotatorApi | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  useEffect(() => { setH(block.height || DEFAULT_H); }, [block.height]);

  useEffect(() => {
    if (!full) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Esc leaves full screen (the canvas handles Esc itself while it has focus)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setFull(false); };
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', onKey); };
  }, [full]);

  const size = useMemo(() => (doc ? docSizeLabel(doc) : ''), [doc]);

  const roomFor = async (next: AnnotDoc): Promise<boolean> => {
    const now = JSON.stringify(getState()).length;
    const add = JSON.stringify(next).length - (docRef.current ? JSON.stringify(docRef.current).length : 0);
    if (now + add <= STORAGE_LIMIT) return true;
    return askConfirm(`這個檔案轉換後約 ${docSizeLabel(next)}。加上目前的筆記，可能會超過瀏覽器給 Lumen 的儲存空間（約 5 MB），超過後新的變更會存不進去。仍要加入嗎？`, '仍要加入');
  };

  const loadFile = async (file: File, confirmReplace: boolean) => {
    if (!isPdf(file) && !isImage(file)) { toast('只能使用圖片或 PDF 檔案'); return; }
    if (confirmReplace && !(await askConfirm('要用這個檔案更換底圖嗎？已經畫的標註會保留。', '更換底圖'))) return;
    setBusy('正在讀取檔案…');
    try {
      const r = await fileToPictures(file, setBusy);
      let next = makeDoc(r.pics, r.kind, file.name, r.total);
      // keep what was drawn, including anything drawn while the file was being converted
      const cur = docRef.current;
      if (cur) next = { ...next, shapes: cur.shapes };
      if (!(await roomFor(next))) return;
      update({ annot: next });
      if (r.total && r.total > r.pics.length) toast(`這份 PDF 有 ${r.total} 頁，只匯入前 ${r.pics.length} 頁，以免超過瀏覽器的儲存空間。`);
    } catch (e: any) {
      toast(e?.message || '無法讀取這個檔案');
    } finally {
      setBusy(null);
    }
  };

  const pick = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*,application/pdf,.pdf';
    inp.onchange = () => { const f = inp.files?.[0]; if (f) void loadFile(f, false); };
    inp.click();
  };

  const exportPng = async () => {
    if (!api.current) return;
    try {
      const blob = await api.current.exportPng();
      download(blob, `${(title || '未命名').replace(/[\\/:*?"<>|]/g, '_')}-標註.png`);
    } catch (e: any) {
      toast(e?.message || '匯出失敗');
    }
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = h;
    const at = (y: number) => Math.round(Math.min(MAX_H, Math.max(MIN_H, h0 + y - y0)));
    const move = (ev: PointerEvent) => setH(at(ev.clientY));
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const nh = at(ev.clientY);
      setH(nh);
      if (nh !== (block.height || DEFAULT_H)) update({ height: nh });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const dropProps = readOnly ? {} : {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!dragOver) setDragOver(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      const f = e.dataTransfer.files?.[0];
      if (!f) return;
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      void loadFile(f, !!doc);
    },
  };

  if (!doc) {
    return (
      <div className={'blk-annot empty' + (dragOver ? ' drag' : '')} {...dropProps}>
        {busy ? <div className="an-busy">{busy}</div> : readOnly ? (
          <div className="an-busy">空白的圖片標註</div>
        ) : (
          <div className="an-empty">
            <AIcon.highlight size={24} />
            <div className="an-empty-title">在圖片或 PDF 上標註</div>
            <div className="an-empty-sub">上傳圖片或 PDF 當作底圖，再用箭頭、框線、文字、便利貼和螢光筆標註。也可以直接把檔案拖進來。</div>
            <button className="btn-primary sm" onClick={pick}>選擇圖片或 PDF</button>
            <div className="an-empty-note">PDF 最多匯入前 {MAX_PDF_PAGES} 頁</div>
          </div>
        )}
      </div>
    );
  }

  const pages = doc.base.length;
  const meta = (doc.kind === 'pdf' ? `PDF · ${pages} 頁${doc.pages && doc.pages > pages ? `（共 ${doc.pages} 頁）` : ''}` : '圖片') + ` · ${size}`;
  // finished (or a read-only page): shown as a plain picture; full screen still lets you zoom around it
  const done = readOnly || !!block.annotDone;
  const still = done && !full;
  const edit = () => { if (!readOnly) update({ annotDone: undefined }); };
  const finish = () => { setFull(false); update({ annotDone: true }); };

  return (
    <figure className={'blk-annot' + (full ? ' full' : '') + (still ? ' done' : '') + (dragOver ? ' drag' : '')} {...dropProps}>
      <div className="an-head">
        <span className="an-title"><AIcon.highlight size={15} /> 圖片標註</span>
        <span className="an-meta" title={doc.name || undefined}>{meta}</span>
        <span className="an-head-sp" />
        {busy && <span className="an-meta">{busy}</span>}
        {!readOnly && done && (
          <button className="btn-ghost sm" onClick={edit} title="回到編輯，繼續畫標註（也可以在圖片上按兩下）">
            <AIcon.pencil size={15} /> 編輯標註
          </button>
        )}
        {!readOnly && !done && (
          <button className="btn-ghost sm" onClick={pick} disabled={!!busy} title="換一張圖片或 PDF，已畫的標註會保留">
            <AIcon.replace size={15} /> 更換底圖
          </button>
        )}
        <button className="btn-ghost sm" onClick={exportPng} title="把底圖和標註存成一張 PNG 圖片"><AIcon.download size={15} /> 匯出 PNG</button>
        <button className="btn-ghost sm" onClick={() => setFull((f) => !f)} title={full ? '結束全螢幕（Esc）' : '全螢幕'}>
          {full ? <><AIcon.exitFull size={15} /> 結束全螢幕</> : <><AIcon.full size={15} /> 全螢幕</>}
        </button>
        {!readOnly && !done && (
          <button className="btn-primary sm an-done" onClick={finish} title="結束編輯，收起工具列，只留下標註好的圖片">
            <AIcon.check size={15} /> 完成
          </button>
        )}
      </div>
      <div className="an-frame"
        style={full ? undefined : still ? { aspectRatio: `${doc.w || 1000} / ${Math.max(1, doc.h)}`, maxWidth: doc.w || undefined } : { height: h }}>
        <Annotator doc={doc} readOnly={done} full={full} still={still} apiRef={api}
          onEdit={readOnly ? undefined : edit}
          onChange={(d) => update({ annot: d })}
          onExitFull={() => setFull(false)} />
      </div>
      {!full && !done && (
        <div className="an-resize" title="拖曳調整高度，按兩下恢復預設高度" onPointerDown={startResize}
          onDoubleClick={() => { setH(DEFAULT_H); if (block.height) update({ height: undefined }); }} />
      )}
      {!full && (!readOnly || block.caption) && (
        <Editable html={block.caption || ''} className="caption" placeholder="寫個說明…" readOnly={readOnly}
          onChange={(c) => update({ caption: c }, 'typing')} />
      )}
    </figure>
  );
}
