import { broughtACustomer } from '../common/agency-brought';
import { reportsFor } from '../visit/visit-attendees.rules';
import type { SalesListRow } from './sales-list.rules';

/**
 * The blocks of the Sales Dashboard that the server never sent.
 *
 * The page has asked for six of them since it was written — an "Agency Bring Customer" chart and
 * table, "Project Sales Distribution", "Agents Seller Brought", "Call Performance", "Plan vs
 * Actual", and the "Agency Bring Customers" headline — and the service returned only `sellers` and
 * `totals`. Every one of those blocks is guarded by `length > 0`, so instead of breaking they
 * simply were not there: the page showed a numbered list of charts that ran 2, and nothing else,
 * and the headline card read 0 for everyone forever. Nothing in the API ever mentioned these
 * fields, so this was never a regression — the wiring was never made.
 *
 * Everything here is derived from rules that already exist elsewhere, on purpose:
 *
 *  - whether an agency brought a customer comes from `broughtACustomer`, the CRM 360 rule;
 *  - project sales are folded from the SAME closed-won `SalesListRow`s that Closed Deals and the
 *    sales list read, so the three cannot disagree about what was sold or what it was worth;
 *  - the agencies a seller brought reuse the per-seller list the dashboard already builds from
 *    `visitType === 'agency_brings_client'`.
 *
 * Call outcomes are the one exception: there is no answered/not-answered field anywhere except
 * `CallHistory.status`, which is fed by the SureMDM sync. While that feed is down the chart has no
 * rows and the page hides it, which is the honest outcome — not a chart of zeros.
 */

export interface AgencyCustomerRow {
  agencyId: string;
  agencyName: string;
  customerCount: number;
  sellerName: string;
}

export interface ProjectSaleRow {
  projectId: string;
  projectName: string;
  dealCount: number;
  totalValue: number;
}

export interface AgentBroughtRow {
  sellerId: string;
  sellerName: string;
  agentCount: number;
  agents: string[];
}

export interface CallPerformanceRow {
  sellerName: string;
  answered: number;
  notAnswered: number;
  notReturned: number;
}

export interface PlanVsActualRow {
  sellerName: string;
  plan: number;
  actual: number;
}

interface VisitForAgencyCount {
  agencyId?: string | null;
  broughtCustomer?: string | null;
  saleId?: string | null;
  saleIds?: string[];
}

/**
 * How many customers each agency brought in, and which of our people received them.
 *
 * One office visit answered "yes" is one customer. The seller column names the people who took the
 * visits — plural, because a visit can be assigned to more than one, and crediting only
 * `saleId` would quietly erase the second name. An agency with visits but no `yes` answer is left
 * out rather than listed as 0, because a row of zero is read as "brought nobody" when the truth is
 * "nobody filled the field in".
 */
export function agencyCustomerRows(
  visits: VisitForAgencyCount[],
  agencyName: (id: string) => string | undefined,
  sellerName: (userId: string) => string | undefined,
): AgencyCustomerRow[] {
  const map = new Map<string, { count: number; sellers: Set<string> }>();
  for (const v of visits) {
    if (!broughtACustomer(v)) continue;
    const row = map.get(v.agencyId!) ?? { count: 0, sellers: new Set<string>() };
    row.count += 1;
    for (const uid of sellerIdsOf(v)) {
      const n = sellerName(uid);
      if (n) row.sellers.add(n);
    }
    map.set(v.agencyId!, row);
  }
  return [...map.entries()]
    .map(([agencyId, r]) => ({
      agencyId,
      agencyName: agencyName(agencyId) ?? '—',
      customerCount: r.count,
      sellerName: [...r.sellers].sort().join(', ') || '—',
    }))
    .sort((a, b) => b.customerCount - a.customerCount || a.agencyName.localeCompare(b.agencyName));
}

/** `saleIds` is the real list; `saleId` is kept in step with its first entry, so de-duplicate. */
export function sellerIdsOf(v: { saleId?: string | null; saleIds?: string[] }): string[] {
  return [...new Set([...(v.saleIds ?? []), v.saleId].filter(Boolean) as string[])];
}

/**
 * What sold, by project, from the closed-won rows themselves.
 *
 * A deal with no project recorded is kept under "Unrecorded project" instead of being dropped: a
 * sale whose project nobody filled in is exactly the row worth chasing, and dropping it makes the
 * chart's total quietly smaller than the sales list beside it.
 */
export function projectSalesRows(rows: SalesListRow[]): ProjectSaleRow[] {
  const map = new Map<string, ProjectSaleRow>();
  for (const r of rows) {
    const key = r.project ?? '__none__';
    const entry = map.get(key) ?? {
      projectId: key,
      projectName: r.project ?? 'Unrecorded project',
      dealCount: 0,
      totalValue: 0,
    };
    entry.dealCount += 1;
    entry.totalValue += r.value || 0;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.totalValue - a.totalValue || b.dealCount - a.dealCount);
}

/**
 * The agencies each seller brought to an open house, as a count with the names behind it.
 *
 * Folded from the list the dashboard already builds, so the chart and the seller table can never
 * disagree. Sellers who brought nobody are left out: this chart answers "who brought agencies in",
 * and a row of zeros for everyone else buries the answer.
 */
export function agentsBroughtRows(
  sellers: { id: string; name: string; agenciesBrought: string[] }[],
): AgentBroughtRow[] {
  return sellers
    .filter((s) => s.agenciesBrought.length > 0)
    .map((s) => ({
      sellerId: s.id,
      sellerName: s.name,
      agentCount: s.agenciesBrought.length,
      agents: [...s.agenciesBrought].sort(),
    }))
    .sort((a, b) => b.agentCount - a.agentCount || a.sellerName.localeCompare(b.sellerName));
}

/**
 * Planned visits against visits actually done, per seller.
 *
 * `plan` is every plan dated in the period whatever became of it, and `actual` is the ones that
 * reached `done`. A cancelled plan stays in `plan`: it was planned, and hiding it would make a
 * seller who cancelled everything look like a seller who planned nothing.
 */
export function planVsActualRows(
  plans: { employeeId: string; status: string; attendees?: { employeeId: string }[] }[],
  sellerName: (employeeId: string) => string | undefined,
): PlanVsActualRow[] {
  const map = new Map<string, { plan: number; actual: number }>();
  for (const p of plans) {
    // Everyone whose report this visit appears in — the owner's 5 October rule. Counting only
    // `p.employeeId` showed a manager who joined three visits as having planned none.
    for (const id of reportsFor(p.employeeId, p.attendees ?? [])) {
      const row = map.get(id) ?? { plan: 0, actual: 0 };
      row.plan += 1;
      if (p.status === 'done') row.actual += 1;
      map.set(id, row);
    }
  }
  return [...map.entries()]
    .filter(([id]) => !!sellerName(id))
    .map(([id, r]) => ({ sellerName: sellerName(id)!, plan: r.plan, actual: r.actual }))
    .sort((a, b) => b.plan - a.plan || a.sellerName.localeCompare(b.sellerName));
}

interface CallForOutcome {
  employeeId?: string | null;
  direction: string;
  status: string;
  toNumber?: string | null;
  fromNumber?: string | null;
  startedAt?: Date | string | null;
}

/**
 * Call outcomes per seller, from the only field that records one: `CallHistory.status`.
 *
 *  - **answered** — the call completed.
 *  - **not answered** — it was missed, or the attempt failed.
 *  - **not returned** — a missed OUTBOUND call to a number that never called us back within the
 *    period. That is what "not returned" means, and it is the figure a manager acts on; the other
 *    two already cover every row, so counting it as a third bucket would double-count. It is
 *    deliberately a subset of "not answered", and the chart stacks it as such.
 *
 * A seller with no calls logged is absent rather than a zero row — while the SureMDM feed is down
 * there are no rows at all, and the page then hides the chart instead of drawing a flat zero.
 */
export function callPerformanceRows(
  calls: CallForOutcome[],
  sellerName: (employeeId: string) => string | undefined,
): CallPerformanceRow[] {
  // every number that called us and got through, so an outbound miss can be checked against it
  const returnedFrom = new Set(
    calls
      .filter((c) => c.direction === 'inbound' && c.status === 'completed' && c.fromNumber)
      .map((c) => normalizeNumber(c.fromNumber!)),
  );

  const map = new Map<string, { answered: number; notAnswered: number; notReturned: number }>();
  for (const c of calls) {
    if (!c.employeeId) continue;
    const row = map.get(c.employeeId) ?? { answered: 0, notAnswered: 0, notReturned: 0 };
    if (c.status === 'completed') {
      row.answered += 1;
    } else if (c.status === 'missed' || c.status === 'failed') {
      row.notAnswered += 1;
      const to = c.toNumber ? normalizeNumber(c.toNumber) : '';
      if (c.direction === 'outbound' && to && !returnedFrom.has(to)) row.notReturned += 1;
    }
    map.set(c.employeeId, row);
  }
  return [...map.entries()]
    .filter(([id]) => !!sellerName(id))
    .map(([id, r]) => ({ sellerName: sellerName(id)!, ...r }))
    .sort((a, b) => (b.answered + b.notAnswered) - (a.answered + a.notAnswered));
}

/**
 * Two records of one phone number rarely agree on its punctuation, and a device address book adds
 * its own. Compare digits only, and compare the last nine of them, so a national and an
 * international spelling of the same line are one number.
 */
export function normalizeNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length > 9 ? digits.slice(-9) : digits;
}

/**
 * The lines the page prints beside its figures, because two of them answer questions that are
 * easily mistaken for each other and the sales list already sets this precedent.
 */
export const SELLER_DASHBOARD_BASIS = {
  closedDeals:
    'Deals CLOSED in this period, from the same Booking rows and won stages as Closed Deals and the '
    + 'sales list, valued through the same rule.',
  commission:
    'Commission and bonus POSTED in this period, from the recorded agency commission rows. A deal '
    + 'closed in one month can post its commission in the next, so this is not the same question as '
    + 'the closed-deal figures and the two are not expected to match.',
  agencyCustomers:
    'Office visits where "Did the agency bring a customer?" was answered yes. Visits nobody answered '
    + 'are counted in neither column.',
  callOutcomes:
    'From logged call records. "Not returned" is a missed outbound call to a number that did not call '
    + 'back within the period, and is a subset of "not answered".',
};
