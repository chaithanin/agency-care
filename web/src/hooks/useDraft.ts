import { useEffect, useRef, useState } from 'react';

// Auto-save draft (#11): persists a form's in-progress value to localStorage (debounced)
// so an accidental refresh / navigation doesn't lose typing. The form decides when to
// offer "Restore" using `saved`, and calls clear() after a successful submit.

const PREFIX = 'ac_draft_';

export interface DraftApi<T> {
  /** A draft found in storage at mount time (null if none). Snapshot — does not change as the user types. */
  saved: T | null;
  /** Remove the stored draft (call after successful submit, or when the user discards). */
  clear: () => void;
  /** Write the current value now, skipping the debounce — for an explicit "Save as Draft" button. */
  save: () => void;
}

/**
 * @param key    stable draft key (e.g. 'new-lead', `deal-${id}`). Pass null to disable (e.g. while editing an existing record you don't want drafted).
 * @param value  the current form value to persist.
 * @param enabled turn saving on/off (e.g. only while a dialog is open).
 */
export function useDraft<T>(key: string | null, value: T, enabled = true, debounceMs = 600): DraftApi<T> {
  const storageKey = key ? PREFIX + key : null;
  const [saved, setSaved] = useState<T | null>(null);
  const mounted = useRef(false);
  // Latest value, so save() can write without waiting for the debounce to come round.
  const latest = useRef(value);
  latest.current = value;

  // Read any existing draft once, at mount / when the key changes.
  useEffect(() => {
    if (!storageKey) { setSaved(null); return; }
    try {
      const raw = localStorage.getItem(storageKey);
      setSaved(raw ? (JSON.parse(raw) as T) : null);
    } catch { setSaved(null); }
    mounted.current = false; // skip the first save after (re)loading a key
  }, [storageKey]);

  // Debounced persist on value change.
  useEffect(() => {
    if (!storageKey || !enabled) return;
    if (!mounted.current) { mounted.current = true; return; } // don't re-write what we just read
    const t = setTimeout(() => {
      try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* quota — ignore */ }
    }, debounceMs);
    return () => clearTimeout(t);
  }, [storageKey, enabled, value, debounceMs]);

  const clear = () => {
    if (storageKey) { try { localStorage.removeItem(storageKey); } catch { /* ignore */ } }
    setSaved(null);
  };

  const save = () => {
    if (!storageKey) return;
    mounted.current = true; // an explicit save counts as the first write
    try { localStorage.setItem(storageKey, JSON.stringify(latest.current)); } catch { /* quota — ignore */ }
  };

  return { saved, clear, save };
}
