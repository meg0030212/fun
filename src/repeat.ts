/* Recurring events: a rule such as "every Tue and Thu, 09:00–10:00, from 12/1 to 2/28" turns into
   ordinary rows, one per day, all added in one undo step. The rows share a series id so the whole
   series (or what comes after one of them) can be changed or deleted together. */
import type { Page } from './types';
import { getState, makePage, newBlock, update } from './store';
import { datePart, hasTime, parseDateValue, serializeDate, timePart, toDate, toLocalIso } from './dates';
import { uid } from './utils';

export type Freq = 'daily' | 'weekly' | 'monthly';
export interface RepeatRule {
  freq: Freq;
  /** every n days / weeks / months */
  interval: number;
  /** weekly: weekdays, 0 = Sunday */
  weekdays: number[];
  /** monthly: the same date (18 號) or the same weekday of the month (第 3 個週四; 5 = the last one) */
  monthBy: 'date' | 'nth';
}

/** most rows one rule may add */
export const MAX_OCCURRENCES = 1000;

const day0 = (iso: string) => toDate(iso);
const iso = (d: Date) => toLocalIso(d, false);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** whole days between two local dates (safe across daylight-saving changes) */
const diffDays = (a: Date, b: Date) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000);

/** which occurrence of its weekday a date is in its month: 1–4, or 5 for the last one */
export function nthOfMonth(d: Date): number {
  const n = Math.ceil(d.getDate() / 7);
  return addDays(d, 7).getMonth() !== d.getMonth() ? 5 : n;
}

/** the n-th (5 = last) given weekday of a month, or null */
function nthWeekday(year: number, month: number, weekday: number, n: number): Date | null {
  if (n === 5) {
    const last = new Date(year, month + 1, 0);
    return addDays(last, -((last.getDay() - weekday + 7) % 7));
  }
  const first = new Date(year, month, 1);
  const d = addDays(first, (weekday - first.getDay() + 7) % 7 + (n - 1) * 7);
  return d.getMonth() === month ? d : null;
}

/** the days (YYYY-MM-DD) a rule falls on between start and end, both included */
export function occurrences(start: string, end: string, rule: RepeatRule, max = MAX_OCCURRENCES + 1): string[] {
  if (!start || !end || end < start) return [];
  const s = day0(start), e = day0(end);
  const every = Math.max(1, Math.floor(rule.interval) || 1);
  const out: string[] = [];
  if (rule.freq === 'daily') {
    for (let d = s; d <= e && out.length < max; d = addDays(d, every)) out.push(iso(d));
  } else if (rule.freq === 'weekly') {
    const days = new Set(rule.weekdays.length ? rule.weekdays : [s.getDay()]);
    const week0 = addDays(s, -s.getDay());
    for (let d = s; d <= e && out.length < max; d = addDays(d, 1)) {
      const week = Math.floor(diffDays(week0, d) / 7);
      if (week % every === 0 && days.has(d.getDay())) out.push(iso(d));
    }
  } else {
    const n = nthOfMonth(s);
    for (let m = 0; out.length < max; m += every) {
      const y = s.getFullYear(), mo = s.getMonth() + m;
      let d: Date | null;
      if (rule.monthBy === 'nth') {
        const first = new Date(y, mo, 1);
        d = nthWeekday(first.getFullYear(), first.getMonth(), s.getDay(), n);
      } else {
        d = new Date(y, mo, s.getDate());
        if (d.getDate() !== s.getDate()) d = null; // no 31st this month
      }
      if (new Date(y, mo, 1) > e) break;
      if (d && d >= s && d <= e) out.push(iso(d));
    }
  }
  return out;
}

const WD = '日一二三四五六';

/** "每週二、四", "每 2 週的週一", "每月 18 號", "每月第 3 個週四" … */
export function describeRule(rule: RepeatRule, start: string): string {
  const n = Math.max(1, rule.interval || 1);
  if (rule.freq === 'daily') return n === 1 ? '每天' : `每 ${n} 天`;
  if (rule.freq === 'weekly') {
    const ds = [...(rule.weekdays.length ? rule.weekdays : [day0(start).getDay()])].sort();
    const names = ds.join() === '1,2,3,4,5' ? '平日（週一到週五）' : ds.join() === '0,6' ? '週末' : '週' + ds.map((d) => WD[d]).join('、');
    return n === 1 ? `每${names.startsWith('週') ? '' : '個'}${names}` : `每 ${n} 週的${names}`;
  }
  const s = day0(start);
  const every = n === 1 ? '每月' : `每 ${n} 個月`;
  if (rule.monthBy === 'nth') {
    const k = nthOfMonth(s);
    return `${every}${k === 5 ? '最後一個' : `第 ${k} 個`}週${WD[s.getDay()]}`;
  }
  return `${every} ${s.getDate()} 號`;
}

/** a date value on a day: all day, or from–to times ("09:00", "10:30") */
export function valueOn(day: string, from?: string, to?: string): string {
  if (!from) return day;
  if (!to || to <= from) {
    const e = toDate(`${day}T${from}`);
    e.setHours(e.getHours() + 1);
    // an hour past 23:00 would roll into the next day: stop at 23:59 instead
    return `${day}T${from}/${datePart(toLocalIso(e, true)) === day ? toLocalIso(e, true) : `${day}T23:59`}`;
  }
  return `${day}T${from}/${day}T${to}`;
}

/** add one row per day in a single undo step; returns the series id */
export function addSeries(dbId: string, days: string[], make: (day: string) => { title: string; props: Record<string, any> }): string {
  const series = uid();
  const s = getState();
  const rows = Object.values(s.pages).filter((p) => p.rowOf === dbId);
  let sort = rows.length ? Math.max(...rows.map((r) => r.sort)) + 1 : 0;
  const pages = days.map((day) => {
    const { title, props } = make(day);
    return makePage({ rowOf: dbId, title, props, sort: sort++, blocks: [newBlock()], series });
  });
  update((d) => { pages.forEach((p) => { d.pages[p.id] = p; }); });
  return series;
}

/* ---------------- an existing series ---------------- */

/** the first date property with a value on a row */
export function rowDateProp(row: Page): string | null {
  const db = getState().dbs[row.rowOf || ''];
  const p = db?.properties.find((x) => x.type === 'date' && parseDateValue(row.props?.[x.id]));
  return p?.id || null;
}

/** the row's start day, for ordering a series */
function rowDay(row: Page, propId: string | null): string {
  const d = propId ? parseDateValue(row.props?.[propId]) : null;
  return d ? datePart(d.start) : '';
}

/** the other rows of a row's series (not in the trash), in date order, including the row itself */
export function seriesRows(row: Page): Page[] {
  if (!row.series) return [];
  const prop = rowDateProp(row);
  return Object.values(getState().pages)
    .filter((p) => p.series === row.series && p.rowOf === row.rowOf && !p.trashed)
    .sort((a, b) => rowDay(a, prop).localeCompare(rowDay(b, prop)) || a.sort - b.sort);
}

/** this row and the ones after it */
export function laterRows(row: Page): Page[] {
  const prop = rowDateProp(row);
  const from = rowDay(row, prop);
  return seriesRows(row).filter((p) => p.id === row.id || rowDay(p, prop) > from);
}

/** the same date value moved to another day, keeping its times (and its length in days) */
function onDay(v: string, day: string): string {
  const d = parseDateValue(v);
  if (!d) return v;
  const shift = diffDays(toDate(datePart(d.start)), toDate(day));
  const move = (x: string) => {
    const nd = iso(addDays(toDate(datePart(x)), shift));
    return hasTime(x) ? `${nd}T${timePart(x)}` : nd;
  };
  return serializeDate({ start: move(d.start), end: d.end ? move(d.end) : undefined })!;
}

/** copy this row's name, icon, time of day and other properties to the rows after it (each keeps its own day) */
export function applyToLater(row: Page): number {
  const later = laterRows(row).filter((p) => p.id !== row.id);
  if (!later.length) return 0;
  const db = getState().dbs[row.rowOf || ''];
  if (!db) return 0;
  const dateIds = new Set(db.properties.filter((p) => p.type === 'date').map((p) => p.id));
  const skip = new Set(db.properties.filter((p) => p.type === 'created_time' || p.type === 'last_edited_time' || p.type === 'formula').map((p) => p.id));
  update((d) => {
    later.forEach((r) => {
      const p = d.pages[r.id];
      if (!p) return;
      p.title = row.title;
      p.icon = row.icon;
      const props: Record<string, any> = { ...(p.props || {}) };
      Object.entries(row.props || {}).forEach(([k, v]) => {
        if (skip.has(k)) return;
        if (dateIds.has(k)) {
          const own = parseDateValue(p.props?.[k]);
          props[k] = own && typeof v === 'string' ? onDay(v, datePart(own.start)) : v;
        } else props[k] = Array.isArray(v) ? [...v] : v;
      });
      p.props = props;
    });
  });
  return later.length;
}
