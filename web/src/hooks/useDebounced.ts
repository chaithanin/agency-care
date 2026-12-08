import { useEffect, useState } from 'react';

/**
 * A value that follows `value` once it has stopped changing. For a search box whose search runs on the
 * server: one request for the word typed, not one for each letter of it.
 */
export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}
