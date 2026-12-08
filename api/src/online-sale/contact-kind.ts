import { businessDay } from '../common/day-range';
import { respondIoHidden } from '../common/feature-flags';
import { IMPORT_PILE_CODES, leadSql } from './lead-or-message.rules';
import { ADDED_SQL, ARRIVED_SQL, ONLINE_SQL, Params, queueFilters, queueSql, readCounts, type KindCounts, type QueueContext } from './online-queue.rules';

/**
 * The lead / message rule asked of the database, for the parts of Online Sale that are not the list:
 * the dashboard and the reminders. One place, so the pages cannot disagree.
 */
export interface KindDb {
  employee: { findMany(args: any): PromiseLike<{ id: string }[]> };
  $queryRawUnsafe<T>(sql: string, ...values: unknown[]): PromiseLike<T>;
}

/** The people the Zoho import files records under by itself (lead-or-message.rules.ts). */
export async function importPileIds(db: KindDb): Promise<string[]> {
  return (await db.employee.findMany({ where: { code: { in: IMPORT_PILE_CODES } }, select: { id: true } })).map((e) => e.id);
}

export async function queueContext(db: KindDb, employeeId: string | null, now: Date): Promise<QueueContext> {
  return { employeeId, now, endOfToday: businessDay(now).endExclusive, pileIds: await importPileIds(db), showRespondIo: !respondIoHidden() };
}

/** Every tab's count of both sections, with no filter: what the Online Leads page opens with. */
export async function readKindCounts(db: KindDb, ctx: QueueContext): Promise<KindCounts> {
  const { sql, params } = queueSql({ ...queueFilters({ view: 'all' }), pageSize: 0 }, ctx);
  const [row] = await db.$queryRawUnsafe<{ counts: unknown }[]>(sql, ...params);
  return readCounts(row?.counts);
}

/** Which of these online records are message contacts: by id, or all that arrived in a period. */
export async function messageContactIds(
  db: KindDb, which: { ids: string[] } | { arrived: { gte?: Date; lt?: Date } }, pileIds: string[],
): Promise<Set<string>> {
  const p = new Params();
  const and = [ONLINE_SQL];
  if ('ids' in which) {
    if (!which.ids.length) return new Set();
    and.push(`l."id" = ANY (${p.add(which.ids)}::text[])`);
  } else {
    if (which.arrived.gte) and.push(`${ARRIVED_SQL} >= ${p.time(which.arrived.gte)}`);
    if (which.arrived.lt) and.push(`${ARRIVED_SQL} < ${p.time(which.arrived.lt)}`);
  }
  const rows = await db.$queryRawUnsafe<{ id: string }[]>(
    `SELECT l."id" AS id FROM "customer_leads" l WHERE ${and.join(' AND ')} AND NOT ${leadSql(p.add(pileIds))}`, ...p.values,
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * Records that were ADDED in a period but arrived before it (Zoho kept them; the sync brought them in
 * when somebody changed them there; the first reads of respond.io bring years of them). They are in the tabs' totals and in no day of the dashboard, which
 * is how "All" grew by 270 overnight while the dashboard showed five arrivals a day.
 */
export async function olderRecordsAdded(db: KindDb, range: { gte: Date; lt?: Date }, pileIds: string[]): Promise<{ leads: number; messages: number }> {
  const p = new Params();
  const from = p.time(range.gte);
  const and = [ONLINE_SQL, `${ADDED_SQL} >= ${from}`, `l."original_created_at" < ${from}`];
  if (range.lt) and.push(`${ADDED_SQL} < ${p.time(range.lt)}`);
  const [r] = await db.$queryRawUnsafe<{ leads: number; messages: number }[]>(
    `SELECT count(*) FILTER (WHERE q.is_lead)::int AS leads, count(*) FILTER (WHERE NOT q.is_lead)::int AS messages
       FROM (SELECT ${leadSql(p.add(pileIds))} AS is_lead FROM "customer_leads" l WHERE ${and.join(' AND ')}) q`, ...p.values,
  );
  return { leads: Number(r?.leads ?? 0), messages: Number(r?.messages ?? 0) };
}
