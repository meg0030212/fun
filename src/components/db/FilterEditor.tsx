import React from 'react';
import type { Database, Filter, FilterItem, FilterMode, FilterSet } from '../../types';
import { uid } from '../../utils';
import { Icon } from '../Icons';
import { isGroup, opsFor } from './dbutils';

const WORD: Record<FilterMode, string> = { and: '且', or: '或' };
const EXPLAIN = '「且」：每個條件都要符合；「或」：符合其中一個就可以。';

/** a new condition, on a select / status property when there is one: that is what people filter by most */
function newCondition(db: Database): Filter {
  const p = db.properties.find((x) => x.type === 'select' || x.type === 'status' || x.type === 'multi_select') || db.properties[0];
  return { id: uid(), propId: p.id, op: opsFor(p.type)[0].op };
}

/**
 * Editable filter conditions, used by views and by sources linked into a planner or calendar.
 * Conditions next to each other combine with 且 (every one must match) or 或 (any one is enough);
 * a group brackets a few conditions with their own 且／或, e.g. 狀態 是 完成 且（類別 是 工作 或 類別 是 個人）.
 */
export function FilterRows({ db, value, onChange, empty = '此檢視尚無篩選條件' }: {
  db: Database; value: FilterSet; onChange: (next: FilterSet) => void; empty?: string;
}) {
  const items = value.filters;
  const mode: FilterMode = value.filterMode === 'or' ? 'or' : 'and';
  const emit = (filters: FilterItem[], m: FilterMode) => onChange({ filters, filterMode: m === 'or' && filters.length > 0 ? 'or' : undefined });
  // a new group starts with the other word, which is what brackets are for: A 且（B 或 C）, A 或（B 且 C）
  const addGroup = () => emit([...items, { id: uid(), mode: mode === 'or' ? 'and' : 'or', filters: [newCondition(db)] }], mode);
  const choosing = items.length > 1 || items.some((x) => isGroup(x) && x.filters.length > 1);
  return (
    <div className="fs-pop">
      {items.length === 0 && <div className="muted small" style={{ padding: '6px 4px' }}>{empty}</div>}
      <FilterList db={db} items={items} mode={mode} onChange={emit} />
      <div className="fs-actions">
        <span className="fs-adds">
          <button className="btn-ghost sm" onClick={() => emit([...items, newCondition(db)], mode)}><Icon.plus size={14} /> 新增篩選條件</button>
          <button className="btn-ghost sm" onClick={addGroup} title="用括號把幾個條件包成一組，例如：狀態 是 完成 且（類別 是 工作 或 類別 是 個人）">
            <Icon.plus size={14} /> 新增條件群組
          </button>
        </span>
        {items.length > 0 && <button className="btn-ghost sm danger" onClick={() => emit([], 'and')}><Icon.trash size={14} /> 清除全部</button>}
      </div>
      {choosing && <div className="fs-hint">{EXPLAIN}</div>}
    </div>
  );
}

/** one level of conditions: the first row reads 條件, the second picks 且／或 for the whole level, later rows repeat it */
function FilterList({ db, items, mode, onChange }: {
  db: Database; items: FilterItem[]; mode: FilterMode; onChange: (items: FilterItem[], mode: FilterMode) => void;
}) {
  const put = (id: string, next: FilterItem | null) => onChange(next ? items.map((x) => (x.id === id ? next : x)) : items.filter((x) => x.id !== id), mode);
  return (
    <>
      {items.map((it, i) => (
        <div key={it.id} className={'fs-row' + (isGroup(it) ? ' fs-group-row' : '')}>
          <span className="fs-where">
            {i === 0 ? '條件' : i === 1 ? (
              <select className="select-sm" value={mode} aria-label="組合方式" title={EXPLAIN} onChange={(e) => onChange(items, e.target.value as FilterMode)}>
                <option value="and">且</option>
                <option value="or">或</option>
              </select>
            ) : <span className="fs-word" title="同一層的條件用同一種方式組合，要改請用上面的「且／或」選單">{WORD[mode]}</span>}
          </span>
          {isGroup(it) ? (
            <>
              <div className="fs-group">
                <FilterList db={db} items={it.filters} mode={it.mode === 'or' ? 'or' : 'and'}
                  onChange={(filters, m) => put(it.id, filters.length ? { ...it, filters, mode: m } : null)} />
                <button className="btn-ghost sm fs-group-add" onClick={() => put(it.id, { ...it, filters: [...it.filters, newCondition(db)] })}>
                  <Icon.plus size={13} /> 在群組中新增條件
                </button>
              </div>
              <button className="btn-icon" title="移除整個群組" aria-label="移除整個群組" onClick={() => put(it.id, null)}><Icon.x size={14} /></button>
            </>
          ) : (
            <Condition db={db} f={it} onChange={(f) => put(it.id, f)} />
          )}
        </div>
      ))}
    </>
  );
}

function Condition({ db, f, onChange }: { db: Database; f: Filter; onChange: (next: Filter | null) => void }) {
  const p = db.properties.find((x) => x.id === f.propId) || db.properties[0];
  const ops = opsFor(p.type);
  const op = ops.find((o) => o.op === f.op) || ops[0];
  const set = (patch: Partial<Filter>) => onChange({ ...f, ...patch });
  return (
    <>
      <select className="select-sm" value={p.id} aria-label="屬性" onChange={(e) => {
        const np = db.properties.find((x) => x.id === e.target.value)!;
        set({ propId: np.id, op: opsFor(np.type)[0].op, value: undefined });
      }}>
        {db.properties.map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
      </select>
      <select className="select-sm" value={op.op} aria-label="條件" onChange={(e) => set({ op: e.target.value })}>
        {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
      </select>
      {!op.noValue && (
        (p.type === 'select' || p.type === 'status' || p.type === 'multi_select') ? (
          <select className="select-sm grow" value={f.value || ''} aria-label="值" onChange={(e) => set({ value: e.target.value })}>
            <option value="">選擇選項…</option>
            {(p.options || []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        ) : (
          <input className="input sm grow" aria-label="值" type={p.type === 'number' ? 'number' : ['date', 'created_time', 'last_edited_time'].includes(p.type) ? 'date' : 'text'}
            placeholder="輸入值…" value={f.value ?? ''} onChange={(e) => set({ value: e.target.value })} />
        )
      )}
      {op.noValue && <span className="grow" />}
      <button className="btn-icon" title="移除條件" onClick={() => onChange(null)}><Icon.x size={14} /></button>
    </>
  );
}
