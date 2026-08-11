import { useCallback, useMemo, useState } from 'react';

// Better tables (#9): remember which columns are shown and in what order, per table,
// in localStorage. Non-invasive — a page defines its columns once and renders in
// `orderedColumns` order, skipping hidden ones.

export interface ColumnDef { key: string; label: string; alwaysVisible?: boolean; }

interface Stored { hidden: string[]; order: string[]; }
const PREFIX = 'ac_table_';

function load(id: string): Stored {
  try { return JSON.parse(localStorage.getItem(PREFIX + id) || '{}'); } catch { return {} as Stored; }
}
function save(id: string, s: Stored) {
  try { localStorage.setItem(PREFIX + id, JSON.stringify(s)); } catch { /* ignore */ }
}

export function useTablePrefs(tableId: string, columns: ColumnDef[]) {
  const [stored, setStored] = useState<Stored>(() => load(tableId));

  const update = useCallback((next: Stored) => { setStored(next); save(tableId, next); }, [tableId]);

  const hidden = useMemo(() => new Set(stored.hidden ?? []), [stored.hidden]);

  // Apply saved order; unknown/new columns keep their natural position at the end.
  const orderedColumns = useMemo(() => {
    const order = stored.order ?? [];
    const byKey = new Map(columns.map((c) => [c.key, c]));
    const seen = new Set<string>();
    const out: ColumnDef[] = [];
    for (const k of order) { const c = byKey.get(k); if (c) { out.push(c); seen.add(k); } }
    for (const c of columns) if (!seen.has(c.key)) out.push(c);
    return out;
  }, [columns, stored.order]);

  const visibleColumns = useMemo(() => orderedColumns.filter((c) => c.alwaysVisible || !hidden.has(c.key)), [orderedColumns, hidden]);

  const isVisible = useCallback((key: string) => {
    const c = columns.find((x) => x.key === key);
    return !!c && (c.alwaysVisible || !hidden.has(key));
  }, [columns, hidden]);

  const toggle = useCallback((key: string) => {
    const c = columns.find((x) => x.key === key);
    if (c?.alwaysVisible) return;
    const h = new Set(hidden);
    if (h.has(key)) h.delete(key); else h.add(key);
    update({ hidden: [...h], order: orderedColumns.map((x) => x.key) });
  }, [columns, hidden, orderedColumns, update]);

  const move = useCallback((key: string, dir: -1 | 1) => {
    const keys = orderedColumns.map((c) => c.key);
    const i = keys.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    update({ hidden: [...hidden], order: keys });
  }, [orderedColumns, hidden, update]);

  const reset = useCallback(() => update({ hidden: [], order: columns.map((c) => c.key) }), [columns, update]);

  return { orderedColumns, visibleColumns, isVisible, toggle, move, reset };
}
