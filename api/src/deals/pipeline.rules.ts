/**
 * Two pipelines on one deal table (owner, 2026-11-30: "we need to have space only for online leads -
 * not together with sales team / online sales pipeline separate from sales team").
 *
 * A deal belongs to the ONLINE pipeline when its lead source is online, and to the SALES pipeline
 * otherwise. The source is the same one the board already shows on every card (`sourceOfDeal` in
 * deals.service.ts), so a card never says "Online" on the sales board or the other way round:
 *
 *   1. it has an agency                        -> agency  (sales)
 *   2. else its own `customerSource`, if set   -> that    (online only when it is 'online')
 *   3. else the linked lead's `leadType`       -> that    (online only when it is 'online')
 *
 * The filter is applied in the database query, BEFORE the board's row cap, so the totals on each
 * board are the totals of that pipeline and not of whatever survived a cut.
 *
 * `all` (no filter) stays the default: the CRM 360 page and agency-mobile read the board without
 * asking for a pipeline, and they must keep seeing every deal.
 */
export type Pipeline = 'sales' | 'online' | 'all';

export function parsePipeline(v?: string | null): Pipeline {
  return v === 'sales' || v === 'online' ? v : 'all';
}

/** Where a deal with this board source belongs. */
export function pipelineOfSource(source: 'agency' | 'online' | 'walk_in' | 'other'): 'sales' | 'online' {
  return source === 'online' ? 'online' : 'sales';
}

/**
 * Working deals only; imported history (`legacy`) lives on /venio. Written with the NULL named:
 * `{ dataScope: { not: 'legacy' } }` is SQL `data_scope <> 'legacy'`, which is not true for NULL,
 * so a deal whose scope was never written dropped off both boards, their report and every search.
 */
export const NOT_LEGACY = { OR: [{ dataScope: null }, { dataScope: { not: 'legacy' } }] };

const NO_OWN_SOURCE = { OR: [{ customerSource: null }, { customerSource: '' }] };

/**
 * The Prisma `where` piece for one pipeline, or null for `all`.
 *
 * `onlineLeadIds` are the customer leads whose `leadType` is 'online'. The sales side is written
 * out positively rather than as NOT(online): `lead_id IN (...)` is NULL for a deal with no lead, and
 * NOT(NULL) drops the row - every walk-in deal without a lead would vanish from both boards.
 */
export function pipelineWhere(p: Pipeline, onlineLeadIds: string[]): Record<string, unknown> | null {
  if (p === 'online') {
    return {
      agencyId: null,
      OR: [
        { customerSource: 'online' },
        { AND: [NO_OWN_SOURCE, { leadId: { in: onlineLeadIds } }] },
      ],
    };
  }
  if (p === 'sales') {
    return {
      OR: [
        { agencyId: { not: null } },
        { AND: [{ customerSource: { not: null } }, { customerSource: { notIn: ['', 'online'] } }] },
        { AND: [NO_OWN_SOURCE, { OR: [{ leadId: null }, { leadId: { notIn: onlineLeadIds } }] }] },
      ],
    };
  }
  return null;
}

/**
 * The start-date floor on one board (2026-12-12).
 *
 * `base` is the floor every board has (deals.service.ts `startDateWhere`): a deal with a customer
 * passes when the CUSTOMER was created on or after the start date. On the Online Pipeline a deal also
 * passes when it was itself made on or after that date. A customer made from respond.io carries the
 * day they first wrote as their creation date (respondio customerFromContact), so a deal made today for
 * somebody who first wrote in May was hidden from the board it had just been made on. The Sales board
 * and the unfiltered board keep `base` as it is.
 */
export function boardFloor<T extends { OR?: unknown }>(
  base: T | undefined, p: Pipeline, floor: { gte: Date } | undefined,
): Record<string, unknown> | undefined {
  if (!base || !floor || p !== 'online' || !Array.isArray(base.OR)) return base;
  return { ...base, OR: [...base.OR, { createdAt: floor }] };
}
