import {
  NEW_LEAD_SELECT, newLeadCard, newLeadsSql,
  type NewLeadRow, type NewLeadsColumn, type NewLeadsQuery,
} from './new-leads.rules';

/** The reads the column makes (new-leads.rules.ts says which customers and why). */
export interface NewLeadsDb {
  customerLead: { findMany(args: any): PromiseLike<unknown[]> };
  employee: { findMany(args: any): PromiseLike<unknown[]> };
  $queryRawUnsafe<T>(sql: string, ...values: unknown[]): PromiseLike<T>;
}

/**
 * The Online Pipeline's "New leads - no deal yet" column: the customers, their sellers' names, the
 * cards. Three reads whatever the size. A count that does not come back is a failed read, never "none":
 * the caller says so on the column.
 */
export async function readNewLeads(db: NewLeadsDb, q: NewLeadsQuery): Promise<NewLeadsColumn> {
  const { sql, params } = newLeadsSql(q);
  const [found] = await db.$queryRawUnsafe<{ total: number | string | null; ids: string[] | null }[]>(sql, ...params);
  if (!found || found.total == null) throw new Error('the new leads could not be counted');
  const ids = found.ids ?? [];
  const rows = ids.length
    ? (await db.customerLead.findMany({ where: { id: { in: ids } }, select: NEW_LEAD_SELECT })) as NewLeadRow[]
    : [];
  const place = new Map(ids.map((id, i) => [id, i]));
  rows.sort((a, b) => place.get(a.id)! - place.get(b.id)!);

  const sellerIds = [...new Set(rows.flatMap((r) => r.ownerIds ?? []))];
  const sellers = sellerIds.length
    ? (await db.employee.findMany({ where: { id: { in: sellerIds } }, select: { id: true, name: true, isActive: true } })) as { id: string; name: string; isActive: boolean | null }[]
    : [];
  const people = new Map(sellers.map((s) => [s.id, s]));

  const count = Number(found.total);
  return {
    shown: true,
    hiddenBy: [],
    count,
    cap: q.cap,
    truncated: count > ids.length,
    items: rows.map((r) => newLeadCard(r, people, q.showRespondIo)),
  };
}
