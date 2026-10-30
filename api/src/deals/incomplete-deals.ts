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
  /**
   * How many incomplete deals would become complete if THIS field alone stopped being required —
   * that is, deals whose only blank is this one.
   *
   * It is deliberately not the same as `deals`. A field can be missing on four hundred deals and
   * free none of them, because those deals are short of other things too. "Missing most often" and
   * "worth dropping" are different questions, and answering the second with the first is how a
   * rule gets relaxed for nothing.
   */
  onlyBlank: number;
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
  /**
   * What dropping a GROUP of fields would do.
   *
   * It existed for one question — "what if we stopped requiring the two customer-side fields?" —
   * which the owner answered on 2026-10-30 by dropping budget and keeping nationality. Only one
   * customer-side field is left, so a group scenario could now say nothing the `onlyBlank` column
   * does not already say, one row above it. A panel that restates a table cell is noise, so none
   * is offered while the group holds fewer than two fields.
   *
   * The machinery stays because the question comes back the moment a second customer-side field
   * does. `frees` is counted by set containment and must never be summed from `onlyBlank`: two
   * fields that each free nothing alone can free plenty together, and two that each free a hundred
   * can overlap entirely.
   */
  scenarios: DropScenario[];
}

export interface DropScenario {
  key: string;
  label: string;
  /** The fields this scenario stops requiring. */
  drops: string[];
  /** Incomplete deals that would become complete. */
  frees: number;
  /** Still incomplete afterwards — the work that remains either way. */
  remaining: number;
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

  // every incomplete deal's blank set, kept so a "what if we dropped X" question can be answered
  // by arithmetic instead of another pass over the database
  const blankSets: string[][] = [];

  for (const d of deals) {
    const missing: MissingField[] = missingDealFields(d, d.leadId ? leads.get(d.leadId) : null);
    if (!missing.length) continue;
    incomplete += 1;
    totalBlanks += missing.length;
    blankSets.push(missing.map((m) => m.key));

    for (const m of missing) {
      const row = fieldCounts.get(m.key) ?? { key: m.key, label: m.label, on: m.on, deals: 0, onlyBlank: 0 };
      row.deals += 1;
      if (missing.length === 1) row.onlyBlank += 1;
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

  // A scenario frees a deal when every one of its blanks is in the dropped set. Counted here rather
  // than guessed from the per-field numbers, which do not add up: two fields that each free nothing
  // alone can free plenty together, and two that each free a hundred can overlap entirely.
  const freedBy = (drops: string[]): number =>
    blankSets.filter((set) => set.every((k) => drops.includes(k))).length;

  const customerKeys = [...fieldCounts.values()].filter((f) => f.on === 'customer').map((f) => f.key);
  // Two or more, or it only restates the per-field column — see the note on `scenarios`.
  const scenarios: DropScenario[] = customerKeys.length > 1
    ? [{
      key: 'customer-side',
      label: 'Stop requiring the customer-side fields',
      drops: customerKeys,
      frees: freedBy(customerKeys),
      remaining: incomplete - freedBy(customerKeys),
    }]
    : [];

  return {
    openDeals: deals.length,
    incomplete,
    complete: deals.length - incomplete,
    unassigned,
    totalBlanks,
    // most common blank first: the field at the top is the one worth a bulk decision
    byField: [...fieldCounts.values()].sort((a, b) => b.deals - a.deals),
    bySeller: [...sellers.values()].sort((a, b) => b.deals - a.deals),
    scenarios,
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
