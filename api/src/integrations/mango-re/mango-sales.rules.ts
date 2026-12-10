/**
 * Mango RE sales, turned into rows Agency Care can report (owner, 2026-10-16/17).
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 *
 * Sales told the owner they sold 69 rooms last month; Agency Care showed 10. The 10 was right for
 * what Agency Care contained — nine deals at the only won stage — and the 69 lives in Mango, across
 * the four companies MG1–MG4, where the sale is actually booked, contracted and transferred.
 * Agency Care could not see any of it, so the two numbers were never going to agree.
 *
 * ── The judgements, because Mango offers three "sold" dates ─────────────────
 *
 * One transaction carries `book_date` (reserved), `contract_start_date` (contract signed) and
 * `transfer_date` (ownership transferred). They are months apart, so "sold in September" is three
 * different numbers and the question is which one a sales team means.
 *
 * ASSUMPTION — a sales team counts what it BOOKED in the month, so `book_date` is the default
 * basis. The other two are kept on every row and selectable, because finance counts transfers and
 * neither is wrong; what is wrong is a page that shows one and lets the reader assume the other.
 * Every figure therefore travels with the basis that produced it, and the screen prints it.
 *
 * ASSUMPTION — a cancelled transaction is NOT a sale, however it was counted before. Mango marks
 * it with `cancel_status`/`cancel_date`, and it is reported as its own figure rather than quietly
 * dropped: a month with 4 cancellations out of 69 is a different month from one with none.
 *
 * ASSUMPTION — the price is `netamount` (gross less discount), which is what CollectPro settles
 * against receipts. `amount` and `disamount` are kept so anybody can check the subtraction.
 *
 * No I/O here: the service hands these the rows it fetched.
 */

import { normalizeSellerName } from '../../deals/seller-link.rules';

export type SoldBasis = 'book' | 'contract' | 'transfer';
export const SOLD_BASES: SoldBasis[] = ['book', 'contract', 'transfer'];

export const BASIS_LABEL: Record<SoldBasis, string> = {
  book: 'Booked (book_date) — what the sales team counts',
  contract: 'Contract signed (contract_start_date)',
  transfer: 'Ownership transferred (transfer_date)',
};

export function isSoldBasis(v: unknown): v is SoldBasis {
  return typeof v === 'string' && (SOLD_BASES as string[]).includes(v);
}

/** One row of `All_Transaction_Data.transaction`, as Mango sends it. */
export interface MangoTransaction {
  maincode?: string | null;
  docno?: string | null;
  book_number?: string | null;
  contract_number?: string | null;
  book_date?: string | null;
  contract_start_date?: string | null;
  transfer_date?: string | null;
  cancel_date?: string | null;
  cancel_status?: string | null;
  cancel_docno?: string | null;
  active?: string | null;
  customer_code?: string | null;
  customer_name?: string | null;
  pre_event?: string | null;
  pre_event2?: string | null;
  salecode?: string | null;
  salename?: string | null;
  amount?: number | string | null;
  disamount?: number | string | null;
  netamount?: number | string | null;
}

/** A row of `ProjectData_ProjectModal` — projects have projrunno 0, everything else is a unit. */
export interface MangoUnitRow {
  maincode?: string | null;
  pre_event?: string | null;
  pre_event2?: string | null;
  projrunno?: number | string | null;
  pre_des?: string | null;
  room?: string | null;
  area_code?: string | null;
  area_name?: string | null;
  unit_type_name?: string | null;
}

export interface MangoSaleRow {
  maincode: string;
  docno: string;
  bookNumber: string | null;
  contractNumber: string | null;
  projectCode: string | null;
  projectName: string | null;
  unitCode: string | null;
  /** The room number, when the registry row is a room rather than a building. */
  room: string | null;
  building: string | null;
  roomType: string | null;
  customerCode: string | null;
  customerName: string | null;
  saleCode: string | null;
  saleName: string | null;
  bookDate: Date | null;
  contractDate: Date | null;
  transferDate: Date | null;
  cancelDate: Date | null;
  cancelled: boolean;
  amount: number;
  discount: number;
  netAmount: number;
}

/** Zero-width junk comes back from Mango's text fields; it breaks every comparison downstream. */
export function clean(v: unknown): string {
  return String(v ?? '').replace(/[​-‍⁠-⁯﻿]/g, '').trim();
}

export function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function date(v: unknown): Date | null {
  const s = clean(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Project names and unit rows, indexed the way the transaction joins to them:
 * `pre_event2` → project name, `pre_event` → the unit's own row.
 */
export function buildRegistry(rows: MangoUnitRow[]) {
  const projectName = new Map<string, string>();
  const unit = new Map<string, MangoUnitRow>();
  for (const r of rows) {
    const key2 = clean(r.pre_event2);
    if (String(r.projrunno) === '0') {
      if (key2) projectName.set(key2, clean(r.pre_des));
      continue;
    }
    const key = clean(r.pre_event);
    if (key) unit.set(key, r);
  }
  return { projectName, unit };
}

/**
 * Is this registry row a building rather than a room?
 *
 * CollectPro learned this one against the live data: a building row either has no room, or its
 * room repeats its own area code ("Apollo" / "APOLLO"). Treating a building as a room number puts
 * "Apollo" in a column of 1722s, which looks like a data fault on every screen that shows it.
 */
export function isBuildingRow(u: MangoUnitRow | undefined): boolean {
  if (!u) return true;
  const room = clean(u.room);
  if (!room) return true;
  return room.toUpperCase() === clean(u.area_code).toUpperCase();
}

export function saleRow(t: MangoTransaction, reg: ReturnType<typeof buildRegistry>): MangoSaleRow | null {
  const docno = clean(t.docno);
  if (!docno) return null; // nothing to key on, so nothing that can be re-synced idempotently
  const code2 = clean(t.pre_event2);
  const unit = reg.unit.get(clean(t.pre_event));
  const building = isBuildingRow(unit) ? clean(unit?.room) || clean(unit?.area_name) : clean(unit?.area_name);
  return {
    maincode: clean(t.maincode) || 'MG?',
    docno,
    bookNumber: clean(t.book_number) || null,
    contractNumber: clean(t.contract_number) || null,
    projectCode: code2 || null,
    projectName: reg.projectName.get(code2) || clean(unit?.pre_des) || null,
    unitCode: clean(t.pre_event) || null,
    room: isBuildingRow(unit) ? null : clean(unit?.room) || null,
    building: building || null,
    roomType: clean(unit?.unit_type_name) || null,
    customerCode: clean(t.customer_code) || null,
    customerName: clean(t.customer_name) || null,
    saleCode: clean(t.salecode) || null,
    saleName: clean(t.salename) || null,
    bookDate: date(t.book_date),
    contractDate: date(t.contract_start_date),
    transferDate: date(t.transfer_date),
    cancelDate: date(t.cancel_date),
    // Mango says cancelled three ways; any of them counts, because a sale that is cancelled by one
    // field and not another is still not a sale.
    cancelled: !!date(t.cancel_date) || clean(t.cancel_status).toUpperCase() === 'Y' || !!clean(t.cancel_docno),
    amount: num(t.amount),
    discount: num(t.disamount),
    netAmount: num(t.netamount),
  };
}

/**
 * Whether Mango still says the same about a sale. Compared field by field over what WE read, so a
 * column the database adds (id, syncedAt) cannot make every row look changed.
 */
export function sameSale(stored: MangoSaleRow, fresh: MangoSaleRow): boolean {
  return (Object.keys(fresh) as (keyof MangoSaleRow)[]).every((k) => {
    const [a, b] = [stored[k] ?? null, fresh[k] ?? null];
    if (a instanceof Date || b instanceof Date) return (a ? new Date(a as Date).getTime() : null) === (b ? new Date(b as Date).getTime() : null);
    return typeof b === 'number' ? num(a) === b : a === b;
  });
}

export function dateOf(row: MangoSaleRow, basis: SoldBasis): Date | null {
  return basis === 'contract' ? row.contractDate : basis === 'transfer' ? row.transferDate : row.bookDate;
}

/** Sold in [from, to) on this basis, cancellations excluded. */
export function soldIn(rows: MangoSaleRow[], basis: SoldBasis, from: Date, to: Date): MangoSaleRow[] {
  return rows.filter((r) => {
    if (r.cancelled) return false;
    const d = dateOf(r, basis);
    return !!d && d >= from && d < to;
  });
}

export function cancelledIn(rows: MangoSaleRow[], from: Date, to: Date): MangoSaleRow[] {
  return rows.filter((r) => r.cancelled && !!r.cancelDate && r.cancelDate >= from && r.cancelDate < to);
}

export interface MangoSalesTotals {
  rooms: number;
  value: number;
  sellers: number;
  projects: number;
  companies: number;
  cancelled: number;
  cancelledValue: number;
  /** Rows whose chosen date is missing — they are in no month at all, so they are counted aloud. */
  noDate: number;
}

/**
 * The one thing that decides "same seller", used by the count in the caption AND by the by-seller
 * table. They were two expressions and drifted: the caption said 12 sellers over a table of 8 rows,
 * because the table merged Mango's spellings of one person and the count still saw each spelling
 * (2026-10-17).
 */
export function sellerKeyOf(r: MangoSaleRow): string {
  const shown = r.saleName || r.saleCode || '';
  return shown ? (normalizeSellerName(shown) || shown) : '';
}

export function totals(all: MangoSaleRow[], basis: SoldBasis, from: Date, to: Date): MangoSalesTotals {
  const sold = soldIn(all, basis, from, to);
  const cancels = cancelledIn(all, from, to);
  return {
    rooms: sold.length,
    value: Math.round(sold.reduce((n, r) => n + r.netAmount, 0) * 100) / 100,
    sellers: new Set(sold.map(sellerKeyOf).filter(Boolean)).size,
    projects: new Set(sold.map((r) => r.projectName || r.projectCode).filter(Boolean)).size,
    companies: new Set(sold.map((r) => r.maincode)).size,
    cancelled: cancels.length,
    cancelledValue: Math.round(cancels.reduce((n, r) => n + r.netAmount, 0) * 100) / 100,
    noDate: all.filter((r) => !r.cancelled && !dateOf(r, basis)).length,
  };
}

export interface MangoSellerRow {
  saleCode: string | null;
  saleName: string;
  /** Our own account, when the name has been mapped (the links from PR #144). */
  userId: string | null;
  userName: string | null;
  rooms: number;
  value: number;
  projects: string[];
}

/**
 * Per seller, biggest value first, with our own person's name when the Mango name has been mapped.
 *
 * The Mango name is the key, never the mapped account: two Mango sellers could map to one of our
 * people (a transfer of territory), and merging them would hide that it happened.
 */
export function bySeller(
  sold: MangoSaleRow[],
  resolve: (name: string | null) => { userId: string | null; userName: string | null },
): MangoSellerRow[] {
  /*
   * Grouped on the NORMALIZED name, not the spelling. Mango holds one person under several
   * spellings - "MR  THOMAS ROTHERHAM (THOMAS)" and "MR  THOMAS ROTHERHAM" - and two rows of one
   * room each reads as two sellers who each sold one.
   *
   * Attribution is resolved ONCE AT THE END, from the longest spelling, and that order is the
   * point: only the longest spelling carries the nickname in brackets, which is the part that
   * matches one of our people. Resolving as the rows arrive would attribute the group from
   * whichever spelling Mango happened to return first.
   */
  const map = new Map<string, { saleCode: string | null; saleName: string; rooms: number; value: number; projects: string[] }>();
  for (const r of sold) {
    const shown = r.saleName || r.saleCode || '(no seller on the record)';
    const key = sellerKeyOf(r) || shown;
    const entry = map.get(key) ?? { saleCode: r.saleCode, saleName: shown, rooms: 0, value: 0, projects: [] };
    if (shown.length > entry.saleName.length) entry.saleName = shown;
    entry.rooms += 1;
    entry.value = Math.round((entry.value + r.netAmount) * 100) / 100;
    const p = r.projectName || r.projectCode;
    if (p && !entry.projects.includes(p)) entry.projects.push(p);
    map.set(key, entry);
  }
  return [...map.values()]
    .map((e) => ({ ...e, ...resolve(e.saleName) }))
    .sort((a, b) => b.value - a.value || b.rooms - a.rooms);
}

export interface MangoProjectRow {
  projectName: string;
  maincode: string;
  rooms: number;
  value: number;
}

export function byProject(sold: MangoSaleRow[]): MangoProjectRow[] {
  const map = new Map<string, MangoProjectRow>();
  for (const r of sold) {
    const name = r.projectName || r.projectCode || '(no project on the record)';
    const key = `${r.maincode}|${name}`;
    const entry = map.get(key) ?? { projectName: name, maincode: r.maincode, rooms: 0, value: 0 };
    entry.rooms += 1;
    entry.value = Math.round((entry.value + r.netAmount) * 100) / 100;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.rooms - a.rooms || b.value - a.value);
}

/** The sentence the page prints, so no figure is read on the wrong basis. */
export function basisNote(basis: SoldBasis, totalsOf: MangoSalesTotals): string {
  return `${totalsOf.rooms} rooms counted on: ${BASIS_LABEL[basis]}. `
    + 'A Mango sale carries three dates — booked, contract signed and transferred — and they are '
    + 'months apart, so the same month gives three different numbers. Cancellations are excluded '
    + `from the count and reported separately (${totalsOf.cancelled} in this period).`;
}

// ── How current the copy of Mango is ─────────────────────────────────────────────────────────

/**
 * How old a read of one company may be before a page says the figure is out of date. Mango is read at
 * 06:00, 10:00, 13:00, 16:00 and 19:00 Bangkok (mango-sales.service.ts). The longest wait between two
 * reads is the night, 19:00 to 06:00, eleven hours; older than twelve means a read was missed.
 */
export const MANGO_STALE_AFTER_HOURS = 12;

export interface MangoFreshness {
  /** The oldest of the companies' last reads: a figure is as current as its oldest part. Null when one was never read. */
  readAt: string | null;
  companies: { maincode: string; readAt: string | null }[];
  /** The companies never read, or not read for longer than MANGO_STALE_AFTER_HOURS. */
  stale: string[];
}

/**
 * When each company was last read (2026-12-10: "it shows not up to date information").
 *
 * Every read stamps `syncedAt` on each row Mango still has, so a company's newest stamp is the time of
 * its last good read. The read of one company can fail while the others work: the scheduled read logs
 * it and goes on, and the company's rows stay as they were. One newest stamp across all the rows — what
 * the pages showed before — hid that, so the stamp is taken per company and the page names the oldest.
 * `expected` is the companies the service reads (MANGO_MAINCODE); a company with rows that is no
 * longer read is not expected to be current.
 */
export function syncFreshness(
  expected: readonly string[], lastRead: readonly { maincode: string; syncedAt: Date | null }[], now: Date,
): MangoFreshness {
  const at = new Map(lastRead.map((r) => [r.maincode, r.syncedAt]));
  const codes = expected.length ? [...expected] : [...at.keys()].sort();
  const limit = MANGO_STALE_AFTER_HOURS * 3_600_000;
  const companies = codes.map((maincode) => {
    const t = at.get(maincode) ?? null;
    return { maincode, readAt: t ? new Date(t).toISOString() : null };
  });
  const stale = companies.filter((c) => !c.readAt || now.getTime() - Date.parse(c.readAt) > limit).map((c) => c.maincode);
  const times = companies.map((c) => c.readAt);
  const readAt = !times.length || times.some((t) => !t) ? null : (times as string[]).reduce((a, b) => (a < b ? a : b));
  return { readAt, companies, stale };
}
