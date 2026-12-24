import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useLocation, useNavigate, useNavigationType, type Location } from 'react-router-dom';
import { fitValue, fromParam, sameValue, toParam } from '../utils/pageState';
import { navStore, queueParam } from '../utils/navMemory';

/**
 * `useState` for a choice somebody makes on a page — its search, a filter, the sort, the page of a
 * table, which sections are open — that is still there when they come Back to the page, go Forward
 * to it again, or reload it (owner, 2026-12-24; the reasons are in utils/pageState.ts).
 *
 *   const [q, setQ] = usePageState('agencies.q', '', { url: 'q' });
 *   const [status, setStatus] = usePageState('agencies.status', '');
 *   const [open, setOpen] = usePageState('agencies.openGroups', () => new Set<string>());
 *
 * The name is the value's name in this history entry's record: give it the page's prefix, so two
 * parts of one page never share one. `url` also writes the value into the address (a text value as
 * it is, `?q=somchai`; anything else as JSON), so the list can be shared and a link can arrive with
 * it chosen; left out while the value is at its default.
 *
 * Where the first value comes from, in order:
 *   1. this history entry's record — Back, Forward, a reload: what was on screen when it was left,
 *      even if its address had not caught up yet (it is written a moment late);
 *   2. the address, for a `url` value that is in it — a shared link, or a link from another page
 *      (a new entry, with no record yet);
 *   3. the record of the list an in-page "Back to …" button returned to (`useBackTo`);
 *   4. the default, exactly as `useState` would.
 *
 * Only for choices. Data fetched from the server stays in `useState` and is fetched again, so a page
 * that comes back shows today's rows through yesterday's filters, never yesterday's rows. Nor for a
 * dialog's form, which should start empty.
 *
 * `remember: false` makes it a plain `useState`, for a shared hook (useTextFilter) whose caller may
 * be a dialog.
 */
export function usePageState<T>(
  name: string,
  initial: T | (() => T),
  options: { url?: string | boolean; remember?: boolean } = {},
): [T, Dispatch<SetStateAction<T>>] {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const on = options.remember !== false && !!name;
  const param = !on ? null : options.url === true ? name : typeof options.url === 'string' ? options.url : null;

  const [base] = useState<T>(() => (typeof initial === 'function' ? (initial as () => T)() : initial));
  const [first] = useState(() => (on ? recall(location, name, base, param, true) : null));
  const [value, setValue] = useState<T>(first ? first.value : base);

  /** The entry this value belongs to; moved along when the history moves under a page still on screen. */
  const where = useRef({ key: location.key, path: location.pathname, search: location.search });
  const latest = useRef(value);
  latest.current = value;
  /** The value on screen was put there from memory, not chosen: nothing to write back. */
  const recalled = useRef(true);

  // A value that came from the address or from the list's last visit belongs to this entry too, so
  // that Back to it later finds it in the entry's own record; one returned to by "Back to …" goes
  // into the address as well, which it was not in.
  // A value at its default is written down too, so a part of the page drawn afresh under the same entry
  // (a list remounted to clear it) is not later brought back as it was before.
  useEffect(() => {
    if (on && !first) navStore.set(location.key, location.pathname, name, base);
    if (!first || first.source === 'own') return;
    navStore.set(location.key, location.pathname, name, first.value);
    if (param && first.source === 'from') queueParam(navigate, location.key, location.pathname, param, toParam(first.value, base));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The history moved while the page stayed mounted: a tab in the address, `?open=<id>`, our own
  // replace of the address. Back or Forward to an entry brings that entry's value; a new entry or a
  // replaced one takes the value on screen with it (and its address is brought up to date with it), so
  // Forward to it later finds it there — except that a link followed while the page is on screen
  // (`/deals?agencyId=…` from a notification) still chooses what it names, as it does when it opens
  // the page. A new entry that only copies the address it came from (a tab that keeps the query) names
  // nothing new, and the value on screen stays.
  useEffect(() => {
    const was = where.current;
    if (!on || (was.key === location.key && was.path === location.pathname)) return;
    where.current = { key: location.key, path: location.pathname, search: location.search };
    if (navigationType === 'POP') {
      const back = recall(location, name, base, param, false);
      if (back && !sameValue(back.value, latest.current)) {
        recalled.current = true;
        setValue(back.value);
      }
      return;
    }
    const raw = param ? new URLSearchParams(location.search).get(param) : null;
    const named = navigationType === 'PUSH' && param && raw !== null && raw !== new URLSearchParams(was.search).get(param);
    const linked = named ? fromParam(raw, base) : undefined;
    if (linked !== undefined && !sameValue(linked, latest.current)) {
      navStore.set(location.key, location.pathname, name, linked);
      recalled.current = true;
      setValue(linked);
      return;
    }
    navStore.set(location.key, location.pathname, name, latest.current);
    const shown = param ? toParam(latest.current, base) : null;
    if (param && shown !== raw) queueParam(navigate, location.key, location.pathname, param, shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, location.pathname]);

  // A choice made on the page: into the record at once, into the address a moment later.
  useEffect(() => {
    if (recalled.current) { recalled.current = false; return; }
    if (!on) return;
    const { key, path } = where.current;
    navStore.set(key, path, name, value);
    if (param) queueParam(navigate, key, path, param, toParam(value, base));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return [value, setValue];
}

type Recalled<T> = { value: T; source: 'url' | 'own' | 'from' };

function recall<T>(location: Location, name: string, base: T, param: string | null, mounting: boolean): Recalled<T> | null {
  const own = navStore.get(location.key, location.pathname, name);
  if (own.found) {
    const v = fitValue(own.value, base);
    if (v !== undefined) return { value: v, source: 'own' };
  }
  if (param) {
    const v = fromParam(new URLSearchParams(location.search).get(param), base);
    if (v !== undefined) return { value: v, source: 'url' };
  }
  if (mounting) {
    const from = (location.state as { restoreFrom?: unknown } | null)?.restoreFrom;
    if (typeof from === 'string') {
      const r = navStore.get(from, location.pathname, name);
      if (r.found) {
        const v = fitValue(r.value, base);
        if (v !== undefined) return { value: v, source: 'from' };
      }
    }
  }
  return null;
}
