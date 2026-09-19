import { useCallback, useEffect, useState } from 'react';

/**
 * Persist a user preference (page size, filters, sort, view mode, column layout…) to
 * localStorage so it's restored automatically. Namespaced under `ac_pref_`.
 *
 *   const [pageSize, setPageSize] = usePref('calls.pageSize', 100);
 */
export function usePref<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const storageKey = `ac_pref_${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw !== null ? (JSON.parse(raw) as T) : initial;
    } catch { return initial; }
  });

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* ignore */ }
  }, [storageKey, value]);

  const set = useCallback((v: T | ((prev: T) => T)) => setValue(v), []);
  return [value, set];
}
