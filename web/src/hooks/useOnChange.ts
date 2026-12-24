import { useEffect, useRef, type DependencyList } from 'react';

/**
 * Run `effect` when one of `deps` changes — and not when the page first appears.
 *
 * For "back to the first page when a filter changes". Written as
 * `useEffect(() => setPage(0), [q, status])` it also runs as the page mounts, and so threw away the
 * page number a page came Back with (usePageState). Here the first run only notes the values, and a
 * second run with the same values (React's StrictMode runs every effect twice) does nothing either.
 *
 * Name what somebody chooses, never the rows: `rows.length` changes when the data arrives, and that
 * is not a reason to leave page 3.
 */
export function useOnChange(effect: () => void, deps: DependencyList): void {
  const before = useRef<DependencyList | null>(null);
  const run = useRef(effect);
  run.current = effect;
  useEffect(() => {
    const prev = before.current;
    before.current = deps;
    if (prev === null) return;
    if (prev.length === deps.length && prev.every((d, i) => Object.is(d, deps[i]))) return;
    run.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
