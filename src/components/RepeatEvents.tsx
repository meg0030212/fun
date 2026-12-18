/* 重複行程: add the same event on many days at once (every Tue/Thu, every day, every month …),
   and the bar on such an event's page for changing or deleting the rest of its series. */
import React, { useMemo, useState } from 'react';
import type { Page } from '../types';
import { getState, trashPages, useStore } from '../store';
import { askConfirm, getUI, openPeek, toast } from '../ui';
import { isImeKey } from '../ime';
import { toDate, toLocalIso } from '../dates';
import { defaultsFromFilters } from './db/dbutils';
import { Slot, slotAddPair, Source, sourceDateProp, sourceName, sourceTagProp } from '../eventSources';
import {
  addSeries, applyToLater, describeRule, Freq, laterRows, MAX_OCCURRENCES, nthOfMonth, occurrences, RepeatRule, seriesRows, valueOn,
} from '../repeat';
import { Modal } from './Popover';
import { Icon } from './Icons';

const WD = '日一二三四五六';
const todayIso = () => toLocalIso(new Date(), false);
const shiftDays = (day: string, n: number) => { const d = toDate(day); d.setDate(d.getDate() + n); return toLocalIso(d, false); };
const shiftMonths = (day: string, n: number) => { const d = toDate(day); return toLocalIso(new Date(d.getFullYear(), d.getMonth() + n, d.getDate() - 1), false); };
const short = (day: string) => { const d = toDate(day); return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`; };

export interface RepeatInit {
  /** first day; also picks the weekday */
  day?: string;
  /** hours, e.g. from the slot that was clicked */
  span?: [string, string] | null;
  srcId?: string;
  /** a tag to put on every event */
  optId?: string;
}

export function RepeatModal({ sources, slots = [], init = {}, onClose }: {
  /** where the events can go (sources with a date field) */
  sources: Source[];
  /** the calendar's day slots, offered as ready-made hours */
  slots?: Slot[];
  init?: RepeatInit;
  onClose: () => void;
}) {
  const dbs = useStore((s) => s.dbs);
  const usable = sources.filter((s) => dbs[s.dbId] && sourceDateProp(dbs[s.dbId], s));
  const [srcId, setSrcId] = useState(() => (usable.find((s) => s.id === init.srcId) || usable[0])?.id || '');
  const src = usable.find((s) => s.id === srcId) || usable[0];
  const db = src ? dbs[src.dbId] : undefined;
  const tp = db && src ? sourceTagProp(db, src) : undefined;
  const dateProp = db && src ? sourceDateProp(db, src) : undefined;

  const first = init.day || todayIso();
  const [title, setTitle] = useState('');
  const [optId, setOptId] = useState<string | null>(init.optId || null);
  const [timed, setTimed] = useState(!!init.span);
  const [from, setFrom] = useState(init.span?.[0] || '09:00');
  const [to, setTo] = useState(init.span?.[1] || '10:00');
  const [freq, setFreq] = useState<Freq>('weekly');
  const [interval, setInterval] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>([toDate(first).getDay()]);
  const [monthBy, setMonthBy] = useState<'date' | 'nth'>('date');
  const [start, setStart] = useState(first);
  const [end, setEnd] = useState(() => shiftMonths(first, 3));
  const [skipSame, setSkipSame] = useState(true);
  const [busy, setBusy] = useState(false);

  const opt = optId ? tp?.options?.find((o) => o.id === optId) : undefined;
  const name = title.trim() || opt?.name || '';
  const rule: RepeatRule = { freq, interval, weekdays, monthBy };
  const valid = !!start && !!end && end >= start && (!timed || !!from);
  const days = useMemo(() => (valid ? occurrences(start, end, rule) : []), [valid, start, end, freq, interval, weekdays.join(), monthBy]); // eslint-disable-line
  const value = (day: string) => valueOn(day, timed ? from : undefined, timed ? to : undefined);
  // days that already have the same event (same name and time) in this database
  const same = useMemo(() => {
    if (!skipSame || !db || !dateProp || !name) return new Set<string>();
    const have = new Set(Object.values(getState().pages)
      .filter((p) => p.rowOf === db.id && !p.trashed && (p.title || '') === name)
      .map((p) => String(p.props?.[dateProp.id] ?? '')));
    return new Set(days.filter((d) => have.has(value(d))));
  }, [skipSame, db, dateProp, name, days, timed, from, to]); // eslint-disable-line
  const adding = days.filter((d) => !same.has(d));
  const tooMany = days.length > MAX_OCCURRENCES;

  const toggleDay = (d: number) => setWeekdays((w) => (w.includes(d) ? (w.length > 1 ? w.filter((x) => x !== d) : w) : [...w, d].sort()));
  const problem = !usable.length ? '請先連結一個有日期欄位的資料庫。'
    : !name ? '請輸入行程名稱，或選一個標籤。'
      : !valid ? (end < start ? '結束日期要在開始日期之後。' : '請填好日期和時間。')
        : timed && to && to <= from ? '結束時間要比開始時間晚。'
          : tooMany ? `一次最多新增 ${MAX_OCCURRENCES} 筆，請縮短期間。`
            : !adding.length ? (days.length ? '這段期間每天都已經有這個行程了。' : '這段期間沒有符合的日子。') : '';

  const create = () => {
    if (problem || busy || !src || !db || !dateProp) return;
    setBusy(true);
    const defaults = defaultsFromFilters(db, src);
    addSeries(db.id, adding, (day) => ({
      title: name,
      props: {
        ...defaults,
        [dateProp.id]: value(day),
        ...(tp && optId ? { [tp.id]: tp.type === 'multi_select' ? [optId] : optId } : {}),
      },
    }));
    toast(`已新增 ${adding.length} 筆「${name}」（按 Ctrl+Z 可以一次復原）`);
    onClose();
  };

  const seg = <T extends string | number>(cur: T, list: [T, string][], set: (v: T) => void, label: string) => (
    <div className="seg rep-seg" role="group" aria-label={label}>
      {list.map(([k, l]) => <button key={String(k)} type="button" className={cur === k ? 'on' : ''} aria-pressed={cur === k} onClick={() => set(k)}>{l}</button>)}
    </div>
  );
  const unit = freq === 'daily' ? '天' : freq === 'weekly' ? '週' : '個月';
  const s0 = toDate(start || first);
  const nth = nthOfMonth(s0);

  return (
    <Modal onClose={onClose} width={500} className="rep-modal">
      <div className="rep-head">
        <Icon.repeat size={18} />
        <div className="rep-title">新增重複行程</div>
        <button className="btn-icon" aria-label="關閉" onClick={onClose}><Icon.x size={16} /></button>
      </div>
      <div className="rep-body">
        <label className="rep-row">
          <span className="rep-label">名稱</span>
          <input className="input" autoFocus value={title} placeholder={opt ? opt.name : '例如：門診、晨會、讀書會'} aria-label="行程名稱"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => { if (!isImeKey(e) && e.key === 'Enter') { e.preventDefault(); create(); } }} />
        </label>

        {usable.length > 1 && (
          <label className="rep-row">
            <span className="rep-label">加到</span>
            <select className="select-sm" value={src?.id} aria-label="加到哪個資料庫" onChange={(e) => { setSrcId(e.target.value); setOptId(null); }}>
              {usable.map((s) => <option key={s.id} value={s.id}>{sourceName(s)}</option>)}
            </select>
          </label>
        )}

        {!!tp?.options?.length && (
          <div className="rep-row">
            <span className="rep-label">標籤</span>
            <div className="pl-tag-pills rep-tags">
              {tp.options.map((o) => (
                <button key={o.id} type="button" className={`tag tag-${o.color} pl-tag-pill` + (optId === o.id ? ' on' : '')} aria-pressed={optId === o.id}
                  onClick={() => setOptId(optId === o.id ? null : o.id)}>{o.name}</button>
              ))}
            </div>
          </div>
        )}

        <div className="rep-row">
          <span className="rep-label">時間</span>
          <div className="rep-col">
            {seg<string>(timed ? 'time' : 'all', [['all', '全天'], ['time', '指定時間']], (v) => setTimed(v === 'time'), '時間')}
            {timed && (
              <div className="rep-line">
                <input className="input sm rep-time" type="time" value={from} aria-label="開始時間" onChange={(e) => setFrom(e.target.value)} />
                <span>到</span>
                <input className="input sm rep-time" type="time" value={to} aria-label="結束時間" onChange={(e) => setTo(e.target.value)} />
              </div>
            )}
            {slots.length > 0 && (
              <div className="rep-line rep-chips">
                {slots.map((s, i) => {
                  const sp = slotAddPair(slots, i);
                  const on = timed && from === sp[0] && to === sp[1];
                  return <button key={s.id} type="button" className={'rep-chip' + (on ? ' on' : '')} title={sp.join('–')}
                    onClick={() => { setTimed(true); setFrom(sp[0]); setTo(sp[1]); }}>{s.label}</button>;
                })}
              </div>
            )}
          </div>
        </div>

        <div className="rep-row">
          <span className="rep-label">重複</span>
          <div className="rep-col">
            {seg<Freq>(freq, [['daily', '每天'], ['weekly', '每週'], ['monthly', '每月']], (f) => { setFreq(f); setInterval(1); }, '重複方式')}
            {freq === 'weekly' && (
              <>
                <div className="rep-line rep-days" role="group" aria-label="星期幾">
                  {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                    <button key={d} type="button" className={'rep-day' + (weekdays.includes(d) ? ' on' : '')} aria-pressed={weekdays.includes(d)}
                      aria-label={`週${WD[d]}`} onClick={() => toggleDay(d)}>{WD[d]}</button>
                  ))}
                </div>
                <div className="rep-line rep-chips">
                  <button type="button" className={'rep-chip' + (weekdays.join() === '1,2,3,4,5' ? ' on' : '')} onClick={() => setWeekdays([1, 2, 3, 4, 5])}>平日</button>
                  <button type="button" className={'rep-chip' + (weekdays.join() === '0,6' ? ' on' : '')} onClick={() => setWeekdays([0, 6])}>週末</button>
                </div>
              </>
            )}
            {freq === 'monthly' && seg<'date' | 'nth'>(monthBy, [['date', `每月 ${s0.getDate()} 號`], ['nth', `每月${nth === 5 ? '最後一個' : `第 ${nth} 個`}週${WD[s0.getDay()]}`]], setMonthBy, '每月哪一天')}
            <div className="rep-line">
              <span>每</span>
              <select className="select-sm" value={interval} aria-label="間隔" onChange={(e) => setInterval(+e.target.value)}>
                {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span>{unit}一次</span>
            </div>
          </div>
        </div>

        <div className="rep-row">
          <span className="rep-label">期間</span>
          <div className="rep-col">
            <div className="rep-line">
              <input className="input sm rep-date" type="date" value={start} aria-label="開始日期" onChange={(e) => setStart(e.target.value)} />
              <span>到</span>
              <input className="input sm rep-date" type="date" value={end} aria-label="結束日期" onChange={(e) => setEnd(e.target.value)} />
            </div>
            <div className="rep-line rep-chips">
              {([['到月底', () => { const d = toDate(start || first); return toLocalIso(new Date(d.getFullYear(), d.getMonth() + 1, 0), false); }],
                ['1 個月', () => shiftMonths(start || first, 1)],
                ['3 個月', () => shiftMonths(start || first, 3)],
                ['半年', () => shiftMonths(start || first, 6)],
                ['到年底', () => `${(start || first).slice(0, 4)}-12-31`]] as [string, () => string][]).map(([l, f]) => (
                <button key={l} type="button" className={'rep-chip' + (end === f() ? ' on' : '')} onClick={() => setEnd(f())}>{l}</button>
              ))}
            </div>
          </div>
        </div>

        <label className="rep-check">
          <input type="checkbox" checked={skipSame} onChange={(e) => setSkipSame(e.target.checked)} /> 略過已經有同一個行程（同名稱、同時間）的日子
        </label>

        <div className={'rep-preview' + (problem ? ' warn' : '')} aria-live="polite">
          {problem || (
            <>
              <div><strong>{describeRule(rule, start)}</strong>{timed ? ` ${from}${to && to > from ? `–${to}` : ''}` : '（全天）'}，共新增 <strong>{adding.length}</strong> 筆
                {same.size > 0 && <span className="muted">（略過 {same.size} 天已有的）</span>}</div>
              <div className="rep-dates">{adding.slice(0, 8).map(short).join('、')}{adding.length > 8 ? `…到 ${short(adding[adding.length - 1])}` : ''}</div>
            </>
          )}
        </div>
      </div>
      <div className="rep-foot">
        <button className="btn-ghost sm" onClick={onClose}>取消</button>
        <button className="btn-primary sm" disabled={!!problem || busy} onClick={create}>{adding.length && !problem ? `新增 ${adding.length} 筆行程` : '新增行程'}</button>
      </div>
    </Modal>
  );
}

/** on an event that belongs to a series: how many there are, and changing / deleting the rest together */
export function SeriesBar({ page, readOnly }: { page: Page; readOnly: boolean }) {
  // re-read when anything changes, so the counts stay right
  useStore((s) => s.pages);
  const all = seriesRows(page);
  if (all.length < 2) return null;
  const later = laterRows(page);
  const idx = all.findIndex((p) => p.id === page.id) + 1;
  const after = later.length - 1;
  const removeRows = async (rows: Page[], what: string) => {
    if (!(await askConfirm(`要把${what}共 ${rows.length} 筆行程移到垃圾桶嗎？（可以從垃圾桶還原，或按 Ctrl+Z 復原）`, '刪除'))) return;
    trashPages(rows.map((p) => p.id));
    if (rows.some((p) => p.id === getUI().peek)) openPeek(null);
    toast(`已刪除 ${rows.length} 筆行程`);
  };
  const apply = async () => {
    if (!(await askConfirm(`要把這筆的名稱、時間和其他欄位，套用到之後的 ${after} 筆行程嗎？（每筆的日期不變）`, '套用'))) return;
    const n = applyToLater(page);
    toast(`已更新之後的 ${n} 筆行程`);
  };
  return (
    <div className="series-bar">
      <Icon.repeat size={14} />
      <span>重複行程：第 {idx} 筆，共 {all.length} 筆</span>
      {!readOnly && (
        <span className="series-actions">
          {after > 0 && <button className="btn-ghost sm" title="名稱、時間和其他欄位都改成跟這筆一樣，日期不變" onClick={apply}>套用到之後的 {after} 筆</button>}
          {after > 0 && idx > 1 && <button className="btn-ghost sm" onClick={() => removeRows(later, '這筆和之後的')}>刪除這筆和之後的</button>}
          <button className="btn-ghost sm danger" onClick={() => removeRows(all, '整個系列')}>刪除整個系列</button>
        </span>
      )}
    </div>
  );
}
