import { physicalVisitWhere } from '../common/reporting-metrics';

/**
 * Seller Performance (/seller-performance): what each figure counts, written once so a figure and the
 * records behind it ask the same question (owner, 2026-12-15, backlog #46 / #47: "clicking a user or an
 * activity should open the reports or records behind it"; "a search by agency").
 *
 * A figure reads N; the list it opens has N rows, because both are built from these `where`s.
 */

/** The figures of a seller that open their records (`GET /scheduling/seller-performance/records`). */
export const SELLER_PERF_FIGURES = ['visits', 'new_agencies', 'coverage'] as const;
export type SellerPerfFigure = (typeof SELLER_PERF_FIGURES)[number];

export const COVERAGE_BUCKETS = ['pass', 'partial', 'none'] as const;
export type CoverageBucket = (typeof COVERAGE_BUCKETS)[number];

/**
 * Where an assigned agency sits in the coverage donut: enough visits done in the window (the rule's
 * visits per agency), one, or none. Exactly the count the donut always made: two visits or more is
 * "pass", one is "partial", the rest is "none".
 */
export function coverageBucket(visitsDone: number, visitsPerAgency: number): CoverageBucket {
  if (visitsDone >= visitsPerAgency) return 'pass';
  if (visitsDone === 1) return 'partial';
  return 'none';
}

/** The window of the page: the plan days (dates) and the same days as Bangkok instants (timestamps). */
export interface SellerPerfWindow { gte: Date; lt: Date; instantGte: Date; instantLt: Date }

/**
 * Each figure's `where`, for everybody; a seller's own figure adds their id. `agencyId` narrows every
 * figure to one agency (the agency search of #47): its visits, whether it is assigned, whether it was
 * added in the window.
 */
export function sellerPerfWhere(w: SellerPerfWindow, agencyId?: string | null) {
  const ag = agencyId ? { agencyId } : {};
  return {
    /**
     * "Visits done": visits we made, planned inside the window - worked and keyed as a visit (2026-12-27,
     * common/reporting-metrics `physicalVisitWhere`, the Seller Report's rule). Before, every plan marked
     * done counted, calls and Matrix C / U / B / O ticks included.
     */
    visitsDone: { ...physicalVisitWhere(), planDate: { gte: w.gte, lt: w.lt }, ...ag },
    /** "Agencies": the active assignments. Not bound to the window - who looks after it today. */
    assigned: { isActive: true, ...ag },
    /** "New agencies": agencies added by the person inside the window (a timestamp: the instants). */
    added: { createdAt: { gte: w.instantGte, lt: w.instantLt }, addedById: { not: null }, ...(agencyId ? { id: agencyId } : {}) },
  };
}

/** The window's first and last day as yyyy-mm-dd: `lt` is the day after the last one counted. */
export function windowDays(w: Pick<SellerPerfWindow, 'gte' | 'lt'>) {
  return { from: w.gte.toISOString().slice(0, 10), to: new Date(w.lt.getTime() - 86_400_000).toISOString().slice(0, 10) };
}
