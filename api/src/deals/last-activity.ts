/**
 * The reads behind last-activity.rules.ts and board-dates.rules.ts: when each deal on the board was
 * last worked on, and which deals and customers were worked on in a date range.
 *
 * The same sources for both, so a card that says "Updated today" is also found by "Worked on: today":
 *   · the deal's audit rows written by a person (`user_id` set; the system's own rows are not work);
 *   · the customer's audit rows written by a person (edits, reassignments);
 *   · the customer's records (notes, files, photos, quotations), conversation reports and calls;
 *   · office visits reported on the deal or the customer;
 *   · holding follow-ups on the deal.
 * The deal's own stage move, hold note and creation are columns on the row and need no read.
 *
 * Each read stands alone and an error in one leaves it out rather than failing the board: the board
 * worked before this existed and still has to when a table is missing (a test's fake, a fresh
 * database). Grouped in the database (`_max` per id), so the cost is one row per deal or customer.
 */
import type { PrismaService } from '../prisma/prisma.service';
import { latestActivity, type ActivityKind, type LastActivity } from './last-activity.rules';
import type { DateIds } from './board-dates.rules';

type Db = PrismaService;
type Range = { gte?: Date; lt?: Date };
/** One `groupBy` row: the id it is grouped by, and `_max`. */
type Group = Record<string, unknown>;

const quiet = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try { return (await read()) ?? []; } catch { return []; }
};

/** How many rows one source is read for a date range. Past it the range is too wide to be a filter. */
export const WORKED_CAP = 5_000;
/**
 * How many deal ids, and how many customer ids, go into the board's query. Each is a bind parameter,
 * and PostgreSQL takes at most 32,767 in one statement - with the customers who came in beside them.
 */
export const WORKED_IDS_CAP = 10_000;

/** A `_max` group as a map from its id to the date. */
function maxBy<R extends Record<string, unknown>>(rows: R[], key: keyof R, field: string): Map<string, Date> {
  const out = new Map<string, Date>();
  for (const r of rows) {
    const id = r[key] as string | null;
    const at = (r as { _max?: Record<string, Date | null> })._max?.[field];
    if (id && at) out.set(id, at);
  }
  return out;
}

export interface DealDates { id: string; leadId: string | null; createdAt: Date; stageChangedAt?: Date | null; holdNoteAt?: Date | null }

/** The last activity of every deal given, by deal id. */
export async function lastActivities(db: Db, deals: DealDates[]): Promise<Map<string, LastActivity>> {
  const dealIds = deals.map((d) => d.id);
  const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
  const out = new Map<string, LastActivity>();
  if (!dealIds.length) return out;
  const p = db as any;
  const [dealAudit, leadAudit, records, visitsByDeal, visitsByLead, talks, calls, holdFollowUps] = await Promise.all([
    quiet<Group>(() => p.auditLog.groupBy({ by: ['entityId'], where: { entity: 'deal', entityId: { in: dealIds }, userId: { not: null } }, _max: { createdAt: true } })),
    leadIds.length ? quiet<Group>(() => p.auditLog.groupBy({ by: ['entityId'], where: { entity: 'customer_lead', entityId: { in: leadIds }, userId: { not: null } }, _max: { createdAt: true } })) : [] as Group[],
    leadIds.length ? quiet<Group>(() => p.customerRecord.groupBy({ by: ['customerLeadId'], where: { customerLeadId: { in: leadIds } }, _max: { createdAt: true } })) : [] as Group[],
    quiet<Group>(() => p.officeVisit.groupBy({ by: ['bookingId'], where: { bookingId: { in: dealIds }, deletedAt: null }, _max: { createdAt: true } })),
    leadIds.length ? quiet<Group>(() => p.officeVisit.groupBy({ by: ['leadId'], where: { leadId: { in: leadIds }, deletedAt: null }, _max: { createdAt: true } })) : [] as Group[],
    leadIds.length ? quiet<Group>(() => p.conversationLog.groupBy({ by: ['customerLeadId'], where: { customerLeadId: { in: leadIds } }, _max: { createdAt: true } })) : [] as Group[],
    leadIds.length ? quiet<Group>(() => p.callHistory.groupBy({ by: ['leadId'], where: { leadId: { in: leadIds } }, _max: { createdAt: true } })) : [] as Group[],
    quiet<Group>(() => p.dealFollowUp.groupBy({ by: ['bookingId'], where: { bookingId: { in: dealIds } }, _max: { createdAt: true } })),
  ]);
  const edit = maxBy(dealAudit, 'entityId', 'createdAt');
  const customer = maxBy(leadAudit, 'entityId', 'createdAt');
  const record = maxBy(records, 'customerLeadId', 'createdAt');
  const visitDeal = maxBy(visitsByDeal, 'bookingId', 'createdAt');
  const visitLead = maxBy(visitsByLead, 'leadId', 'createdAt');
  const talk = maxBy(talks, 'customerLeadId', 'createdAt');
  const call = maxBy(calls, 'leadId', 'createdAt');
  const followUp = maxBy(holdFollowUps, 'bookingId', 'createdAt');
  for (const d of deals) {
    const lead = d.leadId ?? '';
    const visitAt = [visitDeal.get(d.id), visitLead.get(lead)].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0];
    const found = latestActivity([
      { at: edit.get(d.id), kind: 'edit' as ActivityKind },
      { at: customer.get(lead), kind: 'customer' },
      { at: record.get(lead), kind: 'record' },
      { at: visitAt, kind: 'visit' },
      { at: talk.get(lead), kind: 'conversation' },
      { at: call.get(lead), kind: 'call' },
      { at: followUp.get(d.id), kind: 'follow_up' },
      { at: d.stageChangedAt, kind: 'stage' },
      { at: d.holdNoteAt, kind: 'hold' },
      { at: d.createdAt, kind: 'added' },
    ]);
    if (found) out.set(d.id, found);
  }
  return out;
}

/** The deals and customers somebody worked on in the range, from the same sources. */
export async function workedBetween(db: Db, instants: Range): Promise<Pick<DateIds, 'dealsWorked' | 'leadsWorked'> & { cut: boolean }> {
  const p = db as any;
  const take = WORKED_CAP;
  const at = { createdAt: instants };
  const [dealAudit, leadAudit, records, visits, talks, calls, holdFollowUps] = await Promise.all([
    quiet<{ entityId: string | null }>(() => p.auditLog.findMany({ where: { entity: 'deal', userId: { not: null }, ...at }, select: { entityId: true }, distinct: ['entityId'], take })),
    quiet<{ entityId: string | null }>(() => p.auditLog.findMany({ where: { entity: 'customer_lead', userId: { not: null }, ...at }, select: { entityId: true }, distinct: ['entityId'], take })),
    quiet<{ customerLeadId: string }>(() => p.customerRecord.findMany({ where: at, select: { customerLeadId: true }, distinct: ['customerLeadId'], take })),
    quiet<{ leadId: string | null; bookingId: string | null }>(() => p.officeVisit.findMany({ where: { deletedAt: null, ...at }, select: { leadId: true, bookingId: true }, take })),
    quiet<{ customerLeadId: string | null }>(() => p.conversationLog.findMany({ where: { customerLeadId: { not: null }, ...at }, select: { customerLeadId: true }, distinct: ['customerLeadId'], take })),
    quiet<{ leadId: string | null }>(() => p.callHistory.findMany({ where: { leadId: { not: null }, ...at }, select: { leadId: true }, distinct: ['leadId'], take })),
    quiet<{ bookingId: string }>(() => p.dealFollowUp.findMany({ where: at, select: { bookingId: true }, distinct: ['bookingId'], take })),
  ]);
  const ids = (xs: (string | null | undefined)[]) => [...new Set(xs.filter(Boolean))] as string[];
  const dealsWorked = ids([...dealAudit.map((r) => r.entityId), ...visits.map((v) => v.bookingId), ...holdFollowUps.map((f) => f.bookingId)]);
  const leadsWorked = ids([
    ...leadAudit.map((r) => r.entityId), ...records.map((r) => r.customerLeadId), ...visits.map((v) => v.leadId),
    ...talks.map((t) => t.customerLeadId), ...calls.map((c) => c.leadId),
  ]);
  const cut = [dealAudit, leadAudit, records, visits, talks, calls, holdFollowUps].some((rows) => rows.length >= take)
    || dealsWorked.length > WORKED_IDS_CAP || leadsWorked.length > WORKED_IDS_CAP;
  return { dealsWorked: dealsWorked.slice(0, WORKED_IDS_CAP), leadsWorked: leadsWorked.slice(0, WORKED_IDS_CAP), cut };
}
