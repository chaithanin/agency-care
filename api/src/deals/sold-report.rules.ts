/**
 * #37 - the sales report on Booking's Sold tab, management only. The rules, with no database.
 *
 * ── Which figure it is ────────────────────────────────────────────────────────────────────────
 *
 * The same "sold" the Manager Report and CRM 360 count (manager-report.service `COUNTING.sales`):
 * a room booked in Mango in the period, by its BOOK DATE read as a Bangkok day, not cancelled, at its
 * NET price, one unit a row. Mango is the books; a deal on our board is a seller's record of the
 * same sale and can lag or disagree, which is what the Sold tab's "Against Mango" line is for. So
 * units, value, months, projects and sellers are Mango's own, aggregated in the database.
 *
 * Agency, buyer nationality and payment are not in Mango. They come from OUR deal on each room,
 * found as the Mango comparison finds it (deal-match.rules, through dealsOfMangoRooms) - so a room
 * with no deal here is said to have none, never guessed into a bucket.
 */
import { bangkokToday, dayRangeFilter } from '../common/day-range';
import { sellerKeyOf, type MangoSaleRow } from '../integrations/mango-re/mango-sales.rules';
import type { DealPaymentStatus } from '../payments/payment.rules';

/** Printed under the report, so nobody has to guess which "sold" it is. */
export const SOLD_REPORT_BASIS =
  'Source: Mango. Sold = rooms booked in Mango in the period, by book date (a Bangkok day), cancellations not counted, at the net price - '
  + 'the same figure as the Manager Report and CRM 360. Agency, buyer nationality and payment come from our deal on each room, matched as the '
  + 'Sold tab matches deals to Mango; a room with no deal here is counted as such.';

export const NO_PROJECT = '(no project on the record)';
export const NO_SELLER = 'No seller on the record';
export const NO_DEAL = 'No deal in Agency Care';
export const NO_AGENCY = 'Direct - no agency on the deal';
export const NOT_RECORDED = 'Not recorded on the customer';

/** The bucket keys for the rooms with no deal here, shared by agency, nationality and payment. */
export const NO_DEAL_KEY = 'no_deal';
export const NO_AGENCY_KEY = 'direct';
export const NOT_RECORDED_KEY = 'not_recorded';

/** A deal's payment word, or that there is no deal to have one. */
export type SoldPayment = DealPaymentStatus | typeof NO_DEAL_KEY;

export const PAYMENT_LABEL: Record<SoldPayment, string> = {
  paid: 'Paid in full',
  partial: 'Part paid',
  overdue: 'Overdue',
  pending: 'Nothing paid yet',
  upcoming: 'Nothing paid yet',
  future: 'Nothing paid yet',
  refunded: 'Refunded',
  cancelled: 'Payment plan cancelled',
  none: 'No payment plan on the deal',
  no_deal: NO_DEAL,
};

/** Where a sold room's paperwork has got to in Mango: the dates Mango holds besides the booking. */
export type MangoStage = 'booked' | 'contract' | 'transferred';
export const MANGO_STAGE_LABEL: Record<MangoStage, string> = {
  booked: 'Booked, no contract yet',
  contract: 'Contract signed',
  transferred: 'Transferred',
};
export function mangoStageOf(r: { contractDate?: Date | null; transferDate?: Date | null }): MangoStage {
  if (r.transferDate) return 'transferred';
  if (r.contractDate) return 'contract';
  return 'booked';
}

/**
 * The period asked for, or this year to today (Bangkok) when none is. Read through `dayRangeFilter`,
 * so a date that is not a day or a range that runs backwards is a 400, never an empty report.
 */
export function soldReportRange(from?: string | null, to?: string | null, today: string = bangkokToday()): {
  from: string; to: string; gte: Date; lt: Date;
} {
  const end = to || today;
  const start = from || `${end.slice(0, 4)}-01-01`;
  const days = dayRangeFilter(start, end, 'The report period');
  return { from: start, to: end, gte: days!.gte!, lt: days!.lt! };
}

/** Every month from `from` to `to`, yyyy-mm, so a month with no sale shows as a zero, not a gap. */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  while ((y < endY || (y === endY && m <= endM)) && out.length < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** The month a sale is in: the Bangkok day of its book date. */
export const monthOf = (bookDate: Date | null | undefined): string | null => (bookDate ? bangkokToday(bookDate).slice(0, 7) : null);

/** One bar, one row of a breakdown: what it is, how many rooms, their net value. */
export interface Bucket { key: string; label: string; units: number; value: number }

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Database groups as buckets: groups that land on one key are one bucket (two spellings of one
 * seller, a project with and without its code), and the longest label wins, because Mango's longer
 * spelling is the one that carries the nickname. Biggest value first.
 */
export function rollUp(groups: readonly { key: string; label: string; units: number; value: number }[]): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const g of groups) {
    const b = map.get(g.key) ?? { key: g.key, label: g.label, units: 0, value: 0 };
    if (g.label.length > b.label.length) b.label = g.label;
    b.units += g.units;
    b.value = round2(b.value + g.value);
    map.set(g.key, b);
  }
  return [...map.values()].sort((a, b) => b.value - a.value || b.units - a.units || a.label.localeCompare(b.label));
}

/** The month buckets, every month of the period in order, zeros included. */
export function monthBuckets(days: readonly { bookDate: Date | null; units: number; value: number }[], months: readonly string[]): Bucket[] {
  const by = new Map(months.map((m) => [m, { key: m, label: m, units: 0, value: 0 }]));
  for (const d of days) {
    const b = by.get(monthOf(d.bookDate) ?? '');
    if (!b) continue;
    b.units += d.units;
    b.value = round2(b.value + d.value);
  }
  return [...by.values()];
}

/** A Mango row's project, as the Manager Report names it. */
export const projectKeyOf = (r: { projectName?: string | null; projectCode?: string | null }) => r.projectName || r.projectCode || NO_PROJECT;

/**
 * A Mango seller as one key: the account the name is linked to when it is one of ours (so two
 * spellings of one person are one bar), else the name normalised as `sellerKeyOf` does.
 */
export function sellerBucketKey(r: { saleName?: string | null; saleCode?: string | null }, userId: string | null): string {
  if (userId) return `user:${userId}`;
  return `mango:${sellerKeyOf({ saleName: r.saleName ?? null, saleCode: r.saleCode ?? null } as MangoSaleRow) || NO_SELLER}`;
}

/** Our deal's agency, or the plain fact that there is no deal or no agency on it. */
export function agencyBucket(deal: { agencyId: string | null; agency: string | null } | null | undefined): { key: string; label: string } {
  if (!deal) return { key: NO_DEAL_KEY, label: NO_DEAL };
  if (!deal.agencyId) return { key: NO_AGENCY_KEY, label: NO_AGENCY };
  return { key: `agency:${deal.agencyId}`, label: deal.agency || 'Agency with no name' };
}

/** The buyer's nationality as recorded on the customer, one bucket whatever its capitals. */
export function nationalityBucket(hasDeal: boolean, nationality: string | null | undefined): { key: string; label: string } {
  if (!hasDeal) return { key: NO_DEAL_KEY, label: NO_DEAL };
  const raw = String(nationality ?? '').trim();
  if (!raw) return { key: NOT_RECORDED_KEY, label: NOT_RECORDED };
  return { key: `nat:${raw.toLowerCase()}`, label: raw };
}

/** The payment bucket of a room: its deal's word, `none` for a deal with no plan. */
export function paymentBucket(hasDeal: boolean, status: DealPaymentStatus | undefined): { key: SoldPayment; label: string } {
  if (!hasDeal) return { key: NO_DEAL_KEY, label: NO_DEAL };
  const key: SoldPayment = status ?? 'none';
  // 'upcoming' and 'future' never come out of dealPaymentStatusOf; they would say the same as pending
  const shown: SoldPayment = key === 'upcoming' || key === 'future' ? 'pending' : key;
  return { key: shown, label: PAYMENT_LABEL[shown] };
}

/** Rooms as buckets by one of their keys. */
export function bucketsOf<R extends { value: number }>(rows: readonly R[], keyOf: (r: R) => { key: string; label: string }): Bucket[] {
  return rollUp(rows.map((r) => ({ ...keyOf(r), units: 1, value: r.value })));
}
