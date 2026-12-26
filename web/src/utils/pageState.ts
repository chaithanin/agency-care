/**
 * What a page looked like on each step of the browser's history: its search, filters, sort, page
 * number, open sections and scroll position (owner, 2026-12-24: "when a user searches, applies
 * filters ... opens a record ... and then clicks the browser Back button, the system does not
 * properly remember the previous page state").
 *
 * Why it was lost. Every list page kept its filters in `useState`, which lives only as long as the
 * page is on screen: opening a record unmounts the list, and Back mounts a new one with every filter
 * at its default. The browser could not put the scroll back either: it tries the moment Back is
 * pressed, while the list is still a spinner, and finds nothing to scroll.
 *
 * What this keeps. One record per history entry, in sessionStorage, keyed by React Router's
 * `location.key`. Each entry of the history has its own key, and the key comes back with the entry
 * on Back, Forward and a reload, so the record does too. A new tab starts empty. The record never
 * holds the data a page shows, only the choices made on it: the rows are fetched again with the
 * restored filters, so nothing out of date is shown.
 *
 * `hooks/usePageState` is the `useState` that reads and writes these records; `components/
 * NavigationMemory` keeps the scroll and moves a record when a page replaces its own address. The
 * rules are here, in a `.ts` file, so the API suite can test them.
 */

/** The few calls of `Storage` these rules need; a Map stands in for it in the tests. */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

/** sessionStorage, or nothing at all where it is refused (private mode, a sandboxed frame). */
export function sessionKeyValue(): KeyValue | null {
  try {
    const s = window.sessionStorage;
    const probe = '__ac_nav_probe';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return {
      getItem: (k) => s.getItem(k),
      setItem: (k, v) => s.setItem(k, v),
      removeItem: (k) => s.removeItem(k),
      keys: () => Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => k !== null),
    };
  } catch {
    return null;
  }
}

export const ENTRY_PREFIX = 'ac_nav:';
/** The history entries kept, most recent first; older ones are dropped. */
export const MAX_ENTRIES = 80;

/** Where an inner scrolling box was: which box (its place among the page's boxes) and how far down. */
export type BoxScroll = [index: number, top: number];

export interface EntryRecord {
  /** The page (pathname) the entry was on. A record read on another page is not used. */
  p: string;
  /** When it was last written: the oldest records go first. */
  t: number;
  /** The page's own choices, by name. */
  s: Record<string, unknown>;
  /** How far down the window was scrolled. */
  y?: number;
  /** How far down the inner scrolling boxes (tables with their own scrollbar) were. */
  b?: BoxScroll[];
}

/* ---------------------------------------------------------------------------------------------
 * Values. JSON, with a Set written as { $set: [...] } — open sections and chosen rows are often a
 * Set, and JSON alone would turn one into {}.
 * ------------------------------------------------------------------------------------------- */

export function encodeValue(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (v instanceof Set ? { $set: [...v] } : v));
}

export function decodeValue(raw: string): unknown {
  return JSON.parse(raw, (_k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === '$set' && Array.isArray((v as { $set: unknown }).$set)) {
        return new Set((v as { $set: unknown[] }).$set);
      }
    }
    return v;
  });
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  try { return encodeValue(a) === encodeValue(b); } catch { return false; }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Set);

/**
 * A remembered value, if it can stand where `initial` stands. An address can be typed by hand and a
 * record can be from an older version of a page, so a value of another shape is not used: a list
 * for a list, a Set for a Set, an object for an object (with any field it lacks taken from
 * `initial`), and a plain value for a plain value. A default of `null` says nothing about the shape —
 * "no seller picked yet" — so anything stands there.
 */
export function fitValue<T>(value: unknown, initial: T): T | undefined {
  if (value === undefined) return undefined;
  if (initial === null) return typeof value === 'number' && !Number.isFinite(value) ? undefined : (value as T);
  if (initial instanceof Set) return value instanceof Set ? (value as T) : undefined;
  if (Array.isArray(initial)) return Array.isArray(value) ? (value as T) : undefined;
  if (isPlainObject(initial)) return isPlainObject(value) ? ({ ...initial, ...value } as T) : undefined;
  // a plain value (string, number, boolean) or null: any plain value, so `number | 'all'` works
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    if (typeof value === 'number' && !Number.isFinite(value)) return undefined;
    return value as T;
  }
  return undefined;
}

/* ---------------------------------------------------------------------------------------------
 * The address. A text value is written as it is (`?q=somchai`), anything else as JSON
 * (`?page=3`, `?sellers=["a","b"]`). A value back at its default is left out, so a page with
 * nothing chosen keeps the bare address it always had.
 * ------------------------------------------------------------------------------------------- */

export function toParam(value: unknown, initial: unknown): string | null {
  if (sameValue(value, initial)) return null;
  if (typeof initial === 'string' && typeof value === 'string') return value;
  try { return encodeValue(value); } catch { return null; }
}

export function fromParam<T>(raw: string | null, initial: T): T | undefined {
  if (raw === null) return undefined;
  if (typeof initial === 'string') return raw as T;
  try { return fitValue(decodeValue(raw), initial); } catch { return undefined; }
}

/** `search` with `params` set (a string) or removed (null), the others as they were. */
export function withParams(search: string, params: Record<string, string | null>): string {
  const sp = new URLSearchParams(search);
  for (const [k, v] of Object.entries(params)) {
    if (v === null) sp.delete(k); else sp.set(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/* ---------------------------------------------------------------------------------------------
 * The records.
 * ------------------------------------------------------------------------------------------- */

export function createNavStore(kv: KeyValue | null, now: () => number = () => Date.now()) {
  const slot = (key: string) => `${ENTRY_PREFIX}${key}`;

  const load = (key: string): EntryRecord | null => {
    if (!kv || !key) return null;
    try {
      const raw = kv.getItem(slot(key));
      if (!raw) return null;
      const r = decodeValue(raw) as EntryRecord;
      return r && typeof r === 'object' && typeof r.p === 'string' && isPlainObject(r.s) ? r : null;
    } catch {
      return null;
    }
  };

  const save = (key: string, r: EntryRecord) => {
    if (!kv || !key) return;
    try {
      kv.setItem(slot(key), encodeValue({ ...r, t: now() }));
    } catch {
      // full: make room and try once more; a page that cannot remember still works
      prune(Math.floor(MAX_ENTRIES / 2));
      try { kv.setItem(slot(key), encodeValue({ ...r, t: now() })); } catch { /* ignore */ }
    }
  };

  /** Keep the `keep` most recently written records. */
  const prune = (keep = MAX_ENTRIES) => {
    if (!kv) return;
    const all = kv.keys().filter((k) => k.startsWith(ENTRY_PREFIX));
    if (all.length <= keep) return;
    const dated = all.map((k) => {
      try { return { k, t: Number((JSON.parse(kv.getItem(k) ?? '{}') as { t?: number }).t) || 0 }; } catch { return { k, t: 0 }; }
    }).sort((a, b) => b.t - a.t);
    for (const { k } of dated.slice(keep)) kv.removeItem(k);
  };

  /** The entry's record, if it was written on this page. */
  const read = (key: string, path: string): EntryRecord | null => {
    const r = load(key);
    return r && r.p === path ? r : null;
  };

  const blank = (path: string): EntryRecord => ({ p: path, t: now(), s: {} });

  return {
    read,

    /** One remembered value: `found` false when the entry has none by that name. */
    get(key: string, path: string, name: string): { found: boolean; value?: unknown } {
      const r = read(key, path);
      return r && Object.prototype.hasOwnProperty.call(r.s, name) ? { found: true, value: r.s[name] } : { found: false };
    },

    set(key: string, path: string, name: string, value: unknown) {
      const r = read(key, path) ?? blank(path);
      r.s = { ...r.s, [name]: value };
      save(key, r);
      prune();
    },

    setScroll(key: string, path: string, y: number, boxes: BoxScroll[]) {
      const r = read(key, path) ?? blank(path);
      r.y = y;
      r.b = boxes;
      save(key, r);
    },

    /**
     * A page that changes its own address with `replace` gets a new key for the same entry: carry
     * the record over. What the new key already holds was written after, so it wins.
     */
    move(fromKey: string, toKey: string, path: string) {
      if (!fromKey || !toKey || fromKey === toKey) return;
      const from = read(fromKey, path);
      if (!from) return;
      const to = read(toKey, path);
      save(toKey, {
        p: path,
        t: now(),
        s: { ...from.s, ...(to?.s ?? {}) },
        y: to?.y ?? from.y,
        b: to?.b ?? from.b,
      });
      kv?.removeItem(slot(fromKey));
    },

    /** The key of the most recent record written on `path`, other than `except`. */
    latestFor(path: string, except?: string): string | null {
      if (!kv) return null;
      let best: { key: string; t: number } | null = null;
      for (const k of kv.keys()) {
        if (!k.startsWith(ENTRY_PREFIX)) continue;
        const key = k.slice(ENTRY_PREFIX.length);
        if (key === except) continue;
        const r = load(key);
        if (r && r.p === path && (!best || r.t > best.t)) best = { key, t: r.t };
      }
      return best?.key ?? null;
    },

    /** Forget every entry: a tab opened afresh (a new tab, a typed address) starts with nothing. */
    clear() {
      if (!kv) return;
      for (const k of kv.keys()) if (k.startsWith(ENTRY_PREFIX)) kv.removeItem(k);
    },

    prune,
  };
}

export type NavStore = ReturnType<typeof createNavStore>;

/* ---------------------------------------------------------------------------------------------
 * The steps of this tab's history, by position (React Router's `history.state.idx`), so an in-page
 * "Back to agencies" can tell whether the step behind is the agency list — and go back to it, with
 * everything as it was, rather than open the list afresh.
 * ------------------------------------------------------------------------------------------- */

export const STACK_KEY = 'ac_nav_stack';

export interface StackStep { k: string; p: string }

export function readStack(kv: KeyValue | null): Record<string, StackStep> {
  if (!kv) return {};
  try {
    const v = JSON.parse(kv.getItem(STACK_KEY) ?? '{}');
    return isPlainObject(v) ? (v as Record<string, StackStep>) : {};
  } catch {
    return {};
  }
}

/**
 * Note where the tab is now. A new step (PUSH) at position `idx` throws away every step that was
 * ahead of it, exactly as the browser does with its Forward list.
 */
export function noteStep(
  kv: KeyValue | null,
  idx: number,
  step: StackStep,
  action: 'PUSH' | 'REPLACE' | 'POP',
): void {
  if (!kv || !Number.isInteger(idx) || idx < 0) return;
  const stack = readStack(kv);
  if (action === 'PUSH') for (const i of Object.keys(stack)) if (Number(i) > idx) delete stack[i];
  stack[String(idx)] = step;
  // a tab can wander far: keep the 100 steps nearest to where it is
  const near = Object.keys(stack).map(Number).sort((a, b) => Math.abs(a - idx) - Math.abs(b - idx)).slice(0, 100);
  const kept: Record<string, StackStep> = {};
  for (const i of near) kept[String(i)] = stack[String(i)];
  try { kv.setItem(STACK_KEY, JSON.stringify(kept)); } catch { /* ignore */ }
}

/** The step behind `idx`, when this tab has one of ours there. */
export function stepBehind(kv: KeyValue | null, idx: number): StackStep | null {
  if (!Number.isInteger(idx) || idx < 1) return null;
  return readStack(kv)[String(idx - 1)] ?? null;
}

/**
 * A page that only fills in a form: a new record, or changes to one. It is never gone Back to from
 * the record it made, which would open the empty form again.
 */
export function isFormPath(path: string): boolean {
  return /\/(new|create|edit|form)$/.test(pathOf(path));
}

/**
 * What an in-page "Back to …" does (owner, 2026-12-26: "if we click click and then want to go back
 * send us to the back page we been"): Back, as the browser's button, whenever this tab has a page of
 * ours behind - the list, a report, a dashboard, a box of records it was opened from. Only a page
 * opened afresh (a link from LINE, a new tab), or one whose step behind is a form, opens the list.
 */
export function backGoesBack(behind: StackStep | null): boolean {
  return !!behind && typeof behind.p === 'string' && behind.p.startsWith('/') && !isFormPath(behind.p);
}

/** Just the path of an address: `/agencies?tab=x#y` → `/agencies`. */
export function pathOf(to: string): string {
  const cut = to.search(/[?#]/);
  const p = cut === -1 ? to : to.slice(0, cut);
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/* ---------------------------------------------------------------------------------------------
 * Back to the page a session ended on. When a session runs out the app reloads on /login, and
 * signing in used to land on Home whatever the person had been doing.
 * ------------------------------------------------------------------------------------------- */

export const RETURN_KEY = 'ac_return_to';

/** Only an address inside this app is ever returned to, and never the sign-in page itself. */
export function safeReturnPath(to: string | null | undefined): string | null {
  if (!to || typeof to !== 'string') return null;
  if (!to.startsWith('/') || to.startsWith('//') || to.startsWith('/\\')) return null;
  const path = pathOf(to);
  if (path === '/login' || path === '/' || path === '/sso/booking' || path === '/line' || path === '/line-link') return null;
  return to;
}
