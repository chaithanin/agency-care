import { clean } from './mango-sales.rules';

/**
 * Matching a closed deal in Agency Care to the sale Mango holds for it (owner, 2026-10-26):
 * "map the data on this page from Mango".
 *
 * Closed Deals shows what somebody typed into Agency Care. Mango is where the sale legally exists —
 * its contract number, its dates, its money. The two are not reconciled anywhere, so a deal can sit
 * on this page as won while Mango has it cancelled, or has no record of it at all, and nobody finds
 * out until a figure is read out at a meeting.
 *
 * ── The one thing this must not do ─────────────────────────────────────────────────────────────
 *
 * When Mango has NO rows — never synced, credentials wrong, the nightly job failing — every deal
 * would come back "not in Mango", which reads as a reconciliation finding on every line and is in
 * fact a broken integration. That is the silent-zero shape, and it is worse than showing nothing,
 * because it manufactures a hundred findings out of one failure. So the Mango side's own health
 * travels with the result, and `MANGO_UNAVAILABLE` is a distinct state from `NOT_IN_MANGO`.
 */

export type MatchStatus =
  /** Mango has this sale and the figures agree. */
  | 'matched'
  /** Mango has it, but cancelled. We are showing a sale that Mango says fell through. */
  | 'cancelled_in_mango'
  /** Mango has it, and the money disagrees beyond the tolerance. */
  | 'amount_differs'
  /** Mango has rows, but none of them is this deal. */
  | 'not_in_mango'
  /** Mango has no usable data at all — this says nothing about the deal. */
  | 'mango_unavailable';

export interface DealToMatch {
  id: string;
  bookingNo?: string | null;
  projectName?: string | null;
  unit?: string | null;
  customerName?: string | null;
  /** Our contract value, through `contractValueOf` — never recomputed here. */
  value: number;
}

export interface MangoRowToMatch {
  maincode: string;
  docno: string;
  bookNumber?: string | null;
  contractNumber?: string | null;
  projectName?: string | null;
  unitCode?: string | null;
  room?: string | null;
  /** "A", "B", "อาคาร A", "Apollo" — Mango keeps the building apart from the room number. */
  building?: string | null;
  customerName?: string | null;
  saleName?: string | null;
  bookDate?: Date | string | null;
  contractDate?: Date | string | null;
  transferDate?: Date | string | null;
  cancelled?: boolean;
  netAmount?: number | null;
}

export interface MangoHealth {
  connected: boolean;
  rows: number;
  lastSyncedAt?: Date | string | null;
}

export interface DealMatch {
  status: MatchStatus;
  /** How it was matched, so a wrong match can be argued with rather than guessed at. */
  on: 'contract_number' | 'project_and_unit' | 'unit_only' | null;
  docno: string | null;
  maincode: string | null;
  contractNumber: string | null;
  mangoNetAmount: number | null;
  mangoSaleName: string | null;
  bookDate: Date | string | null;
  contractDate: Date | string | null;
  transferDate: Date | string | null;
  /** Ours minus Mango's, when both are known. Positive means we are showing more than Mango has. */
  amountDiff: number | null;
}

/**
 * Mango's text comes back with zero-width junk in it (`clean` strips that), and the two systems
 * punctuate a room differently: "A/1201", "A-1201", "1201 ". Compare on letters and digits only,
 * upper-cased.
 */
export function normaliseKey(v: unknown): string {
  return clean(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Project names are written differently in the two systems ("Marina Golden Bay" vs "MARINA GOLDEN
 * BAY 1"), so a project is compared on its first meaningful run of letters rather than whole. This
 * is looser than exact and deliberately so: the unit number does the real work, and the project
 * only has to stop room 1201 of one project matching room 1201 of another.
 */
export function projectKey(v: unknown): string {
  return normaliseKey(v).slice(0, 12);
}

/**
 * Do two project names name the same project? (2026-11-26: 0 of 109 sold deals matched.)
 *
 * Ours says "Love It", Mango says "Love It Wongamat Beach Pattaya". `projectKey` cut both to twelve
 * characters — "LOVEIT" against "LOVEITWONGAM" — so they never agreed, and every Love It deal fell
 * through to the unit-only rule, where a room number shared by two buildings refuses to match. One
 * name being the start of the other is the rule now, with four characters at least so "A" or "The"
 * cannot agree with everything.
 */
export function projectsAgree(a: unknown, b: unknown): boolean {
  const ka = normaliseKey(a);
  const kb = normaliseKey(b);
  if (ka.length < 4 || kb.length < 4) return false;
  return ka.startsWith(kb) || kb.startsWith(ka);
}

/** Cyrillic capitals that look exactly like Latin ones — "А713" was typed with a Cyrillic А. */
const LOOKALIKE: Record<string, string> = {
  'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Н': 'H', 'К': 'K', 'М': 'M', 'О': 'O', 'Р': 'P', 'Т': 'T', 'Х': 'X',
};
const foldLookalikes = (v: string) => v.toUpperCase().replace(/[АВСЕНКМОРТХ]/g, (c) => LOOKALIKE[c] ?? c);

/** The building as a key: "อาคาร A" → "A", "Apollo" → "APOLLO" (the Thai word for "building" is dropped). */
export function buildingKey(v: unknown): string {
  return foldLookalikes(clean(v)).replace(/[^A-Z0-9]/g, '');
}

/** "408-409" → ["408", "409"]; "1201" → ["1201"]. A range wider than 20 rooms is not a range of rooms. */
function expandRooms(room: unknown): string[] {
  const r = clean(room);
  const m = r.match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (b > a && b - a <= 20) return Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
  }
  return r ? [r] : [];
}

/**
 * The units a deal names, as keys (2026-11-26). Typed by people, so: "B320", "B 416", "LOV B824",
 * "LOVE IT A710", "B 101, B 104", "APUS 802-803", "Castro 114", "А713" (Cyrillic). Each building
 * letter-run plus number becomes one key — a leading project word without a number ("LOV") is
 * dropped by the pattern itself — and a range gives each room in it. The whole text, normalised,
 * is kept as well, so anything that matched before still does.
 */
export function dealUnitKeys(unit: unknown): string[] {
  const text = foldLookalikes(clean(unit));
  const keys = new Set<string>();
  const whole = normaliseKey(text);
  if (whole) keys.add(whole);
  const re = /([A-Z]*)\s*[-/]?\s*(\d+)(?:\s*-\s*(\d+))?/g;
  for (const m of text.matchAll(re)) {
    const prefix = m[1] ?? '';
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    const rooms = to > from && to - from <= 20 ? Array.from({ length: to - from + 1 }, (_, i) => String(from + i)) : [m[2]];
    for (const r of rooms) keys.add(`${prefix}${r}`);
  }
  return [...keys];
}

/**
 * Building NAMES the team types where Mango uses letters (owner, 2026-11-26), per project — a name
 * means its letter only inside its own project ("A" in another project is another building).
 *   Harmonia City Garden: A=APUS, B=BELLA, C=CASTRO, D=DIAMOND
 *   Olympus City Garden:  A=APOLLO, B=BARCELON, C=CORSICA, D=DELOS, E=EDEN, F=FLORENCE
 * Spelling variants seen or likely: "Apu 103" (APU) on production, BARCELONA in full.
 * (An earlier message that day put Castro on B and the Olympus names under Harmonia; this list is
 * the owner's correction and replaces both.)
 */
const BUILDING_ALIASES: { project: string; names: Record<string, string> }[] = [
  { project: 'Harmonia City Garden', names: { APUS: 'A', APU: 'A', BELLA: 'B', CASTRO: 'C', DIAMOND: 'D' } },
  {
    project: 'Olympus City Garden',
    names: { APOLLO: 'A', BARCELON: 'B', BARCELONA: 'B', CORSICA: 'C', DELOS: 'D', EDEN: 'E', FLORENCE: 'F' },
  },
];

/** `dealUnitKeys`, plus the Mango letter for a building the team names, inside its project. */
export function dealUnitKeysIn(unit: unknown, project: unknown): string[] {
  const keys = dealUnitKeys(unit);
  const alias = BUILDING_ALIASES.find((a) => projectsAgree(project, a.project));
  if (!alias) return keys;
  const out = new Set(keys);
  for (const k of keys) {
    const m = k.match(/^([A-Z]+)(\d+)$/);
    const letter = m ? alias.names[m[1]] : undefined;
    if (m && letter) out.add(`${letter}${m[2]}`);
  }
  return [...out];
}

/** Just the room numbers a deal names — the last resort, inside one project only. */
function dealRoomNumbers(unit: unknown): string[] {
  return [...new Set(dealUnitKeys(unit).map((k) => k.replace(/^[A-Z]+/, '')).filter(Boolean))];
}

/** Money agrees within the larger of ฿1 and 0.5% — Mango and our forms round differently. */
export function moneyAgrees(ours: number, theirs: number): boolean {
  const tolerance = Math.max(1, Math.abs(theirs) * 0.005);
  return Math.abs(ours - theirs) <= tolerance;
}

/** True when Mango has nothing usable to compare against, whatever the reason. */
export function mangoUnusable(health: MangoHealth): boolean {
  return !health.connected || health.rows === 0;
}

interface Index {
  byContract: Map<string, MangoRowToMatch>;
  byProjectUnit: Map<string, MangoRowToMatch[]>;
  byUnit: Map<string, MangoRowToMatch[]>;
  /** Bare room number → rows, for the last-resort match inside one project. */
  byRoom: Map<string, MangoRowToMatch[]>;
  rows: MangoRowToMatch[];
  /** The buildings of each project, found once: a year of sales is matched against every deal near them. */
  buildings: Map<string, Set<string>>;
}

function buildingsOf(index: Index, project: unknown): Set<string> {
  const key = normaliseKey(project);
  const had = index.buildings.get(key);
  if (had) return had;
  const found = new Set(index.rows.filter((r) => projectsAgree(project, r.projectName)).map((r) => buildingKey(r.building)));
  index.buildings.set(key, found);
  return found;
}

function unitKeysOf(r: MangoRowToMatch): string[] {
  const keys = [normaliseKey(r.room), normaliseKey(r.unitCode)];
  // Mango keeps the building apart ("B" + "320"); ours is typed together ("B320"). Index both.
  const b = buildingKey(r.building);
  for (const room of expandRooms(r.room)) {
    keys.push(normaliseKey(room));
    if (b) keys.push(`${b}${normaliseKey(room)}`);
  }
  return [...new Set(keys.filter(Boolean))];
}

export function indexMango(rows: MangoRowToMatch[]): Index {
  const byContract = new Map<string, MangoRowToMatch>();
  const byProjectUnit = new Map<string, MangoRowToMatch[]>();
  const byUnit = new Map<string, MangoRowToMatch[]>();
  const byRoom = new Map<string, MangoRowToMatch[]>();
  const push = (m: Map<string, MangoRowToMatch[]>, k: string, r: MangoRowToMatch) => {
    if (!k) return;
    const list = m.get(k) ?? [];
    if (!list.includes(r)) list.push(r);
    m.set(k, list);
  };
  for (const r of rows) {
    for (const n of [r.contractNumber, r.bookNumber]) {
      const k = normaliseKey(n);
      // first writer wins: a later duplicate contract number is a Mango data problem, and
      // overwriting would make which row we matched depend on read order
      if (k && !byContract.has(k)) byContract.set(k, r);
    }
    for (const u of unitKeysOf(r)) {
      push(byProjectUnit, `${projectKey(r.projectName)}|${u}`, r);
      push(byUnit, u, r);
    }
    for (const room of expandRooms(r.room)) push(byRoom, normaliseKey(room), r);
  }
  return { byContract, byProjectUnit, byUnit, byRoom, rows, buildings: new Map() };
}

const NO_MATCH: DealMatch = {
  status: 'not_in_mango', on: null, docno: null, maincode: null, contractNumber: null,
  mangoNetAmount: null, mangoSaleName: null, bookDate: null, contractDate: null,
  transferDate: null, amountDiff: null,
};

/**
 * One deal against the Mango index.
 *
 * In priority order: an exact contract or booking number (unambiguous when it exists), then project
 * plus unit, then the unit on its own — and the unit alone ONLY when exactly one Mango row carries
 * it. Room 1201 exists in every building; matching on a number that two rows share would attribute
 * a sale to the wrong deal, which is worse than reporting no match.
 */
export function matchDeal(deal: DealToMatch, index: Index, health: MangoHealth): DealMatch {
  if (mangoUnusable(health)) return { ...NO_MATCH, status: 'mango_unavailable' };

  const contractKey = normaliseKey(deal.bookingNo);
  let row = contractKey ? index.byContract.get(contractKey) : undefined;
  let on: DealMatch['on'] = row ? 'contract_number' : null;

  if (!row) {
    // Each unit the deal names, in the order typed. Inside the deal's project first; the unit alone
    // only when no row of that project has it and exactly one row anywhere does. More than one
    // candidate in the project is a Mango problem (or a room number shared by two buildings) —
    // reporting no match is honest, picking one is not.
    const hasProject = normaliseKey(deal.projectName).length >= 4;
    for (const key of dealUnitKeysIn(deal.unit, deal.projectName)) {
      const cands = index.byUnit.get(key) ?? [];
      const inProject = hasProject ? cands.filter((r) => projectsAgree(deal.projectName, r.projectName)) : [];
      if (inProject.length === 1) { row = inProject[0]; on = 'project_and_unit'; break; }
      if (inProject.length > 1) continue;
      if (cands.length === 1) { row = cands[0]; on = 'unit_only'; break; }
    }
    // Last resort, and only inside a project Mango knows as ONE building: the bare room number, when
    // that project has exactly one room with it — a single-building project whose building we spell differently ("VTR909"
    // against Mango's "อาคาร A" + "909").
    const buildings = !row && hasProject ? buildingsOf(index, deal.projectName) : new Set<string>();
    // never across buildings: B320 must not take A320's sale because B320 is not in Mango yet
    if (!row && hasProject && buildings.size <= 1) {
      // A single letter in front of the number IS a building ("B320"); one that differs from the
      // project's only building names a building Mango has no sale in — no match. A longer prefix
      // ("VTR909") is the team's nickname for the building and does not count against it.
      const only = [...buildings][0] ?? '';
      const letters = dealUnitKeysIn(deal.unit, deal.projectName).map((k) => (k.match(/^([A-Z]+)\d/) ?? [])[1]).filter((x): x is string => !!x);
      const otherBuilding = letters.some((l) => l.length === 1 && only.length === 1 && l !== only);
      for (const room of otherBuilding ? [] : dealRoomNumbers(deal.unit)) {
        const inProject = (index.byRoom.get(room) ?? []).filter((r) => projectsAgree(deal.projectName, r.projectName));
        if (inProject.length === 1) { row = inProject[0]; on = 'project_and_unit'; break; }
      }
    }
  }

  if (!row) return NO_MATCH;

  const net = typeof row.netAmount === 'number' ? row.netAmount : null;
  const diff = net === null ? null : Math.round((deal.value - net) * 100) / 100;
  const base: DealMatch = {
    status: 'matched',
    on,
    docno: row.docno,
    maincode: row.maincode,
    contractNumber: clean(row.contractNumber) || clean(row.bookNumber) || null,
    mangoNetAmount: net,
    mangoSaleName: clean(row.saleName) || null,
    bookDate: row.bookDate ?? null,
    contractDate: row.contractDate ?? null,
    transferDate: row.transferDate ?? null,
    amountDiff: diff,
  };

  // Cancelled outranks a money disagreement: if Mango says the sale fell through, the amount is
  // beside the point and showing "amount differs" would bury the thing that matters.
  if (row.cancelled) return { ...base, status: 'cancelled_in_mango' };
  if (net !== null && !moneyAgrees(deal.value, net)) return { ...base, status: 'amount_differs' };
  return base;
}

/**
 * The window the two sides are compared over.
 *
 * Without one, "in Mango with no deal here" compares every Mango sale ever made against the deals
 * on one page — and Mango holds EVERY sale the company made, while Agency Care holds the ones it
 * was asked to track. Most of that difference is ordinary direct business, so an unbounded list
 * reads as hundreds of findings and is almost entirely noise. The window is derived from the deals
 * actually shown, so both sides always cover the same period.
 */
export interface Window { from: Date; to: Date }

/** Mango's own date for a sale, most definite first. A row with no date cannot be placed at all. */
export function mangoDateOf(r: MangoRowToMatch): Date | null {
  for (const d of [r.transferDate, r.contractDate, r.bookDate]) {
    if (d) {
      const t = new Date(d);
      if (!Number.isNaN(t.getTime())) return t;
    }
  }
  return null;
}

/**
 * The span of what is on the page, padded by a month at each end.
 *
 * The padding is the point: a deal closed here on 1 October whose Mango contract is dated 28
 * September is the same sale, and an exact span would report it as an orphan. A month is wider than
 * any paperwork lag seen in this data and still narrow enough that the list stays about this period.
 */
export function windowOf(closedAt: (Date | string | null | undefined)[]): Window | null {
  const times = closedAt
    .map((d) => (d ? new Date(d).getTime() : NaN))
    .filter((t) => !Number.isNaN(t));
  if (!times.length) return null;
  const MONTH = 31 * 86_400_000;
  return {
    from: new Date(Math.min(...times) - MONTH),
    to: new Date(Math.max(...times) + MONTH),
  };
}

export interface Reconciliation<T extends DealToMatch> {
  items: (T & { mango: DealMatch })[];
  /** Mango sales that no deal on this page claims — sold, with nobody credited here. */
  mangoOnly: MangoRowToMatch[];
  summary: Record<MatchStatus, number> & { mangoOnly: number };
}

/**
 * Both directions at once, because each answers a different question a manager has: "is what we
 * show real" and "did we miss a sale".
 *
 * `mangoOnly` excludes cancelled rows — a cancelled Mango sale that we never recorded is not a
 * missed sale, it is a sale that did not happen.
 */
export function reconcile<T extends DealToMatch>(
  deals: T[],
  rows: MangoRowToMatch[],
  health: MangoHealth,
  window?: Window | null,
): Reconciliation<T> {
  // Matching uses EVERY Mango row: a deal should find its sale whatever the date on it, and a
  // paperwork lag is not a reason to call a matched deal unmatched.
  const index = indexMango(rows);
  const items = deals.map((d) => ({ ...d, mango: matchDeal(d, index, health) }));

  const claimed = new Set(
    items.map((i) => (i.mango.docno ? `${i.mango.maincode}/${i.mango.docno}` : '')).filter(Boolean),
  );
  // The orphan list is the half that NEEDS a window, for the reason on `Window` above. With no
  // window there is nothing honest to report, so it reports nothing rather than everything.
  const inWindow = (r: MangoRowToMatch) => {
    if (!window) return false;
    const d = mangoDateOf(r);
    return !!d && d >= window.from && d <= window.to;
  };
  const mangoOnly = mangoUnusable(health)
    ? []
    : rows.filter((r) => !r.cancelled && !claimed.has(`${r.maincode}/${r.docno}`) && inWindow(r));

  const summary = {
    matched: 0, cancelled_in_mango: 0, amount_differs: 0, not_in_mango: 0, mango_unavailable: 0,
    mangoOnly: mangoOnly.length,
  };
  for (const i of items) summary[i.mango.status] += 1;
  return { items, mangoOnly, summary };
}

/** What the page prints, so neither side is mistaken for the authority on the other's question. */
export const MANGO_MATCH_BASIS =
  'Agency Care holds what was entered here; Mango holds the sale itself — its contract number, its '
  + 'dates and its money. Matched on contract or booking number first, then project and unit, and on '
  + 'a unit alone only when exactly one Mango row carries it. A row Mango has cancelled is shown as '
  + 'cancelled rather than as a figure. When Mango has no rows at all, every line says so instead of '
  + 'claiming the deal is missing from it.';

/**
 * The caption on the orphan list.
 *
 * It has to say what Mango IS, or the list reads as an accusation. Mango holds every sale the
 * company made; Agency Care holds the ones it was asked to track. Most of the difference is
 * ordinary direct business, not a missed credit — the list is worth scanning, not worth alarm.
 */
export const MANGO_ONLY_BASIS =
  'Mango records every sale the company made, including ones Agency Care was never asked to track — '
  + 'a direct sale with no agency involved has no deal here and never should. These are the Mango '
  + 'sales from around this period that nothing on this page matches: worth scanning for one that '
  + 'should have been credited to an agency, not a list of errors.';
