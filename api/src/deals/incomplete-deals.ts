import { DealForCompleteness, LeadForCompleteness, MissingField, missingDealFields } from './deal-completeness';

/**
 * Who has to fix what, before the grace period runs out (owner, 2026-10-29: "ทำหน้าสรุปเลย").
 *
 * ## Why this exists
 *
 * On 26 October the hourly job stamped **541 of 541 open deals** as incomplete — every open deal in
 * the system. Fourteen days later they all leave the grace period together and every seller with an
 * incomplete deal is reminded hourly from 09:00 to 18:00. Three days of logs say `0 completed` on
 * every run: nothing is being fixed, and the number of open deals is growing.
 *
 * The board could already list those deals one by one. What nobody could see was the shape of the
 * work — whether 541 deals are short of one field or ten, and whether it is three sellers or
 * twenty. A list you cannot divide is a list nobody starts.
 *
 * ## The numbers have to agree with the reminder
 *
 * If this page says 530 and the log says 541, nobody can tell which is lying and both become
 * useless. So the deal set comes from `openDealWhere()`, which the hourly nudge uses too, and the
 * missing fields come from `missingDealFields()`, which the board badge and the nudge also use.
 * One definition each, in one place each.
 *
 * ## The one thing the reminder cannot see
 *
 * The nudge only looks at deals that HAVE a salesperson — it has nobody to remind otherwise. But
 * "Salesperson" is itself one of the required fields, so **a deal missing its seller is never
 * stamped, never chased, and is not in the 541**. It is counted here, separately and by name,
 * because it is the one group that will never fix itself.
 */

/** Deal stages that are neither won nor lost. Chasing paperwork on a finished deal is ignorable. */
export const openStageKeys = (stages: { key: string; isWon: boolean; isLost: boolean }[]): string[] =>
  stages.filter((s) => !s.isWon && !s.isLost).map((s) => s.key);

/**
 * The deals the completeness rules apply to. Shared with the hourly nudge so the two can never
 * disagree about what "open" means.
 *
 * `withSeller: true` is the nudge's view — it can only remind somebody who exists. The summary
 * calls it without, and separates the sellerless deals itself.
 */
export function openDealWhere(openKeys: string[], opts: { withSeller?: boolean } = {}) {
  return {
    deletedAt: null,
    status: { in: openKeys },
    ...(opts.withSeller ? { saleId: { not: null } } : {}),
  };
}

export interface SummaryDeal extends DealForCompleteness {
  id: string;
  bookingNo?: string | null;
  dealName?: string | null;
  saleId?: string | null;
  incompleteSince?: Date | string | null;
}

export interface FieldCount {
  key: string;
  label: string;
  on: 'deal' | 'customer';
  deals: number;
}

export interface SellerRow {
  saleId: string;
  deals: number;
  /** How many of this seller's incomplete deals are short of each field. */
  byField: Record<string, number>;
  /** The worst single deal: how many fields it is short of. */
  worstDeal: number;
  /** The oldest stamp, so a seller whose clock started first is visible. */
  oldestIncompleteSince: string | null;
}

export interface IncompleteSummary {
  openDeals: number;
  incomplete: number;
  complete: number;
  /** Open, incomplete, and with no salesperson — invisible to the hourly reminder. */
  unassigned: number;
  /** Total blanks across every incomplete deal: the size of the typing job. */
  totalBlanks: number;
  byField: FieldCount[];
  bySeller: SellerRow[];
}

/**
 * Count the work. Pure: every figure here comes from the rows it is given.
 *
 * `leads` is a lookup rather than a joined field because a deal with no linked customer is missing
 * the customer fields too — the loophole a `lead ? check : skip` leaves open.
 */
export function summariseIncomplete(
  deals: SummaryDeal[],
  leads: Map<string, LeadForCompleteness>,
): IncompleteSummary {
  const fieldCounts = new Map<string, FieldCount>();
  const sellers = new Map<string, SellerRow>();
  let incomplete = 0;
  let unassigned = 0;
  let totalBlanks = 0;

  for (const d of deals) {
    const missing: MissingField[] = missingDealFields(d, d.leadId ? leads.get(d.leadId) : null);
    if (!missing.length) continue;
    incomplete += 1;
    totalBlanks += missing.length;

    for (const m of missing) {
      const row = fieldCounts.get(m.key) ?? { key: m.key, label: m.label, on: m.on, deals: 0 };
      row.deals += 1;
      fieldCounts.set(m.key, row);
    }

    if (!d.saleId) {
      // nobody to remind, and "Salesperson" is one of the blanks — counted apart, never folded in
      unassigned += 1;
      continue;
    }

    const s = sellers.get(d.saleId) ?? {
      saleId: d.saleId, deals: 0, byField: {}, worstDeal: 0, oldestIncompleteSince: null,
    };
    s.deals += 1;
    s.worstDeal = Math.max(s.worstDeal, missing.length);
    for (const m of missing) s.byField[m.key] = (s.byField[m.key] ?? 0) + 1;
    const stamp = d.incompleteSince ? new Date(d.incompleteSince).toISOString() : null;
    if (stamp && (!s.oldestIncompleteSince || stamp < s.oldestIncompleteSince)) s.oldestIncompleteSince = stamp;
    sellers.set(d.saleId, s);
  }

  return {
    openDeals: deals.length,
    incomplete,
    complete: deals.length - incomplete,
    unassigned,
    totalBlanks,
    // most common blank first: the field at the top is the one worth a bulk decision
    byField: [...fieldCounts.values()].sort((a, b) => b.deals - a.deals),
    bySeller: [...sellers.values()].sort((a, b) => b.deals - a.deals),
  };
}

/**
 * When the stamped backlog leaves the grace period — the date the reminders start.
 *
 * Taken from the OLDEST stamp actually present, not from a date typed into a comment, so it stays
 * right if the grace is changed again or the backlog is re-stamped.
 */
export function waveDate(oldestIncompleteSince: string | null, graceDays: number): string | null {
  if (!oldestIncompleteSince) return null;
  const d = new Date(oldestIncompleteSince);
  d.setUTCDate(d.getUTCDate() + graceDays);
  return d.toISOString().slice(0, 10);
}
