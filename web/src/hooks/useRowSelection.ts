import { useCallback, useMemo, useState } from 'react';

// Bulk actions (#5): track a set of selected row ids with select-all / clear helpers.
// `allIds` is the current (filtered) page of ids so "select all" respects filters.

export function useRowSelection(allIds: string[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const has = useCallback((id: string) => selected.has(id), [selected]);

  const toggle = useCallback((id: string) => {
    setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);

  const clear = useCallback(() => setSelected(new Set()), []);

  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someSelected = allIds.some((id) => selected.has(id)) && !allSelected;

  const toggleAll = useCallback(() => {
    setSelected((prev) => {
      const everyOn = allIds.length > 0 && allIds.every((id) => prev.has(id));
      if (everyOn) { const n = new Set(prev); allIds.forEach((id) => n.delete(id)); return n; }
      const n = new Set(prev); allIds.forEach((id) => n.add(id)); return n;
    });
  }, [allIds]);

  const ids = useMemo(() => [...selected], [selected]);

  return { selected, ids, count: selected.size, has, toggle, clear, toggleAll, allSelected, someSelected };
}
