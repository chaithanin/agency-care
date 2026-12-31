import { useCallback, useEffect, useState } from 'react';
import { NO_MENU_PREFS, menuPrefsKey, parseMenuPrefs, type MenuPrefs } from '../utils/menuPrefs';

function read(key: string | null): MenuPrefs {
  if (!key) return NO_MENU_PREFS;
  try { return parseMenuPrefs(window.localStorage.getItem(key)); } catch { return NO_MENU_PREFS; }
}

/**
 * The signed-in person's pinned pages and page colours (utils/menuPrefs.ts), kept in this browser.
 * A change made in another tab shows here too. If the browser refuses to store it (private mode,
 * full storage), the change still holds until the page is reloaded.
 */
export function useMenuPrefs(userId: string | null | undefined) {
  const key = userId ? menuPrefsKey(userId) : null;
  const [prefs, setPrefs] = useState<MenuPrefs>(() => read(key));

  useEffect(() => {
    setPrefs(read(key));
    if (!key) return undefined;
    const onStorage = (e: StorageEvent) => { if (e.key === key) setPrefs(parseMenuPrefs(e.newValue)); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const update = useCallback((change: (p: MenuPrefs) => MenuPrefs) => {
    setPrefs((p) => {
      const next = change(p);
      if (next !== p && key) {
        try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* kept until reload */ }
      }
      return next;
    });
  }, [key]);

  return [prefs, update] as const;
}
