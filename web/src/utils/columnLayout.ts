/**
 * Which columns of a table are shown, and in what order: the decisions, without React or the DOM,
 * so they can be tested. The wiring is in `components/table/ColumnTable.tsx`.
 *
 * Owner, 2026-12-21: every table heading can be dragged to another place, and every column can be
 * hidden or shown, on every page that has a table. There are over 330 of them, so no page declares
 * anything: a table is recognised by the headings it has, and a column by the words in its heading.
 *
 * Each person's choice is kept in their browser, per page. A table nobody has changed has no entry
 * here and is drawn exactly as its page wrote it.
 */

/** What is kept for one table. `cols` is every heading seen, in the chosen order. */
export interface ColumnEntry { cols: string[]; hidden: string[] }
type Saved = Record<string, ColumnEntry[]>;

export interface ColumnStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Two sets of headings are the same table when at least half of all their headings are shared. */
const SAME_TABLE = 0.5;
/** Enough for any page; stops one that builds its headings from data growing for ever. */
const MAX_TABLES_PER_PAGE = 30;

/** The page a table is on. `/agencies/<id>` is one page, whichever agency is open. */
export function pageKey(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean).map((p) => (
    /^\d+$/.test(p) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(p) || (p.length >= 16 && /\d/.test(p) && /^[a-z0-9_-]+$/i.test(p)) ? ':id' : p
  ));
  return `/${parts.join('/')}`;
}

/** A heading as a name that survives a changing count: "Agencies (12)" is "agencies". */
export function headingId(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/\s*\([\d.,\s]+(?:of[\d.,\s]+)?\)$/i, '').toLowerCase();
}

/** One id per column. A second "Total" is "total#2"; a heading with no words goes by its place. */
export function columnIds(columns: { text: string; key: string }[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((c) => {
    const base = headingId(c.text) || `~${c.key}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

const ROW_NUMBER = /^(no\.?|#)$/;

/**
 * The entry of the table with these headings, or null.
 *
 * Near enough will do, because a table can have a column more for some roles or on some tabs. But
 * the first column says what a row is, so "Month, Units, Share" is never "Seller, Units, Share".
 */
export function matchEntry(entries: ColumnEntry[] | undefined, ids: string[]): ColumnEntry | null {
  let best: ColumnEntry | null = null;
  let bestScore = 0;
  const subject = ids.find((id) => !id.startsWith('~') && !ROW_NUMBER.test(id));
  for (const e of entries ?? []) {
    const has = new Set(e.cols);
    if (subject && !has.has(subject)) continue;
    const common = ids.filter((id) => has.has(id)).length;
    const score = common / (ids.length + e.cols.length - common || 1);
    if (score >= SAME_TABLE && score > bestScore) { best = e; bestScore = score; }
  }
  return best;
}

/**
 * Every column of the table in the chosen order.
 *
 * A column added to the page since the choice was made comes after the one it follows on the page,
 * or last when it is last there (the buttons of a row).
 * The first `left` and the last `right` columns are pinned to the edge of the table while it scrolls,
 * so they stay where the page put them.
 */
export function orderColumns(ids: string[], chosen: string[], left = 0, right = 0): string[] {
  const place = new Map(chosen.map((id, i) => [id, i]));
  const out = ids.filter((id) => place.has(id)).sort((a, b) => place.get(a)! - place.get(b)!);
  const lastKnown = ids.reduce((n, id, i) => (place.has(id) ? i : n), ids.length);
  ids.forEach((id, i) => {
    if (place.has(id)) return;
    if (i > lastKnown) out.push(id);
    else out.splice(i === 0 ? 0 : out.indexOf(ids[i - 1]) + 1, 0, id);
  });
  const first = ids.slice(0, left);
  const last = right ? ids.slice(ids.length - right) : [];
  const pinned = new Set([...first, ...last]);
  return [...first, ...out.filter((id) => !pinned.has(id)), ...last];
}

/** `id` moved next to `target`. */
export function moveColumn(order: string[], id: string, target: string, side: 'before' | 'after'): string[] {
  if (id === target) return order;
  const rest = order.filter((x) => x !== id);
  const at = rest.indexOf(target);
  if (at < 0 || rest.length === order.length) return order;
  rest.splice(side === 'before' ? at : at + 1, 0, id);
  return rest;
}

/** What to keep: the new order, with headings the table does not have today left in their places. */
export function mergeEntry(old: ColumnEntry | null, order: string[], hidden: string[]): ColumnEntry {
  const here = new Set(order);
  const queue = [...order];
  const cols = (old?.cols ?? []).map((id) => (here.has(id) ? queue.shift()! : id));
  return { cols: [...cols, ...queue], hidden: [...(old?.hidden ?? []).filter((id) => !here.has(id)), ...hidden] };
}

/** One cell to draw. `cell` is its place in the row as the page wrote it; null is an empty cell. */
export interface Slot { cell: number | null; span: number }

/**
 * A row, rearranged.
 *
 * `spans` are the row's cells by how many columns each covers, `order` the columns to show, `total`
 * how many columns the table has. A cell over several columns ("Total" in the last row) keeps its
 * words at the first of them that is shown; the others are left empty, so every figure stays under
 * its own heading. In a heading row (`repeat`) the words are said again instead: a group name has to
 * stand over each part of its group.
 */
export function planRow(spans: number[], order: number[], total: number, repeat = false): Slot[] {
  // "Nothing here" is one cell over the whole table, however many columns are left.
  if (spans.length === 1 && spans[0] > 1) return [{ cell: 0, span: order.length }];
  const covers: (number | null)[] = Array.from({ length: total }, () => null);
  const extra: Slot[] = [];
  let at = 0;
  spans.forEach((span, cell) => {
    if (at >= total) extra.push({ cell, span });
    for (let c = at; c < Math.min(at + span, total); c++) covers[c] = cell;
    at += span;
  });
  const out: Slot[] = [];
  const said = new Set<number>();
  let last: number | null = null;
  for (const col of order) {
    const cell = covers[col] ?? null;
    if (cell !== null && cell === last && out.length) { out[out.length - 1].span += 1; continue; }
    out.push({ cell: cell !== null && said.has(cell) && !repeat ? null : cell, span: 1 });
    if (cell !== null) said.add(cell);
    last = cell;
  }
  return [...out, ...extra];
}

/** Everything one person chose, for every page. */
export function createColumnStore(storage: ColumnStorage, key: string) {
  let saved: Saved | null = null;
  let version = 0;
  const listeners = new Set<() => void>();
  const read = (): Saved => {
    if (!saved) {
      try {
        const v = JSON.parse(storage.getItem(key) ?? '{}');
        saved = v && typeof v === 'object' && !Array.isArray(v) ? v as Saved : {};
      } catch { saved = {}; }
    }
    return saved;
  };
  const write = (next: Saved) => {
    saved = next;
    version += 1;
    try { storage.setItem(key, JSON.stringify(next)); } catch { /* private window: kept until reload */ }
    listeners.forEach((l) => l());
  };
  const entriesOf = (page: string): ColumnEntry[] => {
    const v = read()[page];
    return Array.isArray(v) ? v.filter((e) => Array.isArray(e?.cols) && Array.isArray(e?.hidden)) : [];
  };

  return {
    version: () => version,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    get: (page: string, ids: string[]) => matchEntry(entriesOf(page), ids),
    /** Keep this order and these hidden columns for the table with these headings. */
    save(page: string, ids: string[], order: string[], hidden: string[]) {
      const entries = entriesOf(page);
      const old = matchEntry(entries, ids);
      const others = entries.filter((e) => e !== old);
      write({ ...read(), [page]: [mergeEntry(old, order, hidden), ...others].slice(0, MAX_TABLES_PER_PAGE) });
    },
    /** Back to the way the page wrote it. */
    reset(page: string, ids: string[]) {
      const entries = entriesOf(page);
      const old = matchEntry(entries, ids);
      if (!old) return;
      const next = { ...read() };
      const others = entries.filter((e) => e !== old);
      if (others.length) next[page] = others; else delete next[page];
      write(next);
    },
  };
}
export type ColumnStore = ReturnType<typeof createColumnStore>;

/**
 * The Deals list had column settings of its own before this. Carry a person's choice over, once.
 * It was kept by a short key ("owner"); here a column goes by its heading.
 */
export function adoptOldSettings(
  store: ColumnStore, storage: ColumnStorage & { removeItem(key: string): void },
  page: string, oldKey: string, columns: { key: string; label: string }[],
): boolean {
  try {
    const old = JSON.parse(storage.getItem(oldKey) ?? 'null') as { hidden?: string[]; order?: string[] } | null;
    if (!old) return false;
    storage.removeItem(oldKey);
    const ids = columns.map((c) => headingId(c.label));
    const idOf = new Map(columns.map((c) => [c.key, headingId(c.label)]));
    const toIds = (keys?: string[]) => (keys ?? []).map((k) => idOf.get(k)).filter((x): x is string => !!x);
    const order = orderColumns(ids, toIds(old.order));
    const hidden = toIds(old.hidden);
    if (store.get(page, ids) || (!hidden.length && order.join() === ids.join())) return false;
    store.save(page, ids, order, hidden);
    return true;
  } catch { return false; }
}
