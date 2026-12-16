import { type AppointmentSight, visitPlanSightWhere } from './appointment-access';
import { planPurpose } from '../dashboard/plan-rows.rules';
import { PLAN_WRITTEN_SELECT, planWritten, readPlanConversations, shortWritten, withoutSystemTags } from '../common/written-report';

/**
 * What a plan's card on the Activity Calendar says beside the plan itself (owner, 2026-12-15: "the
 * plan card should show the agency history, notes, files, logo, the last topic and the topic we plan,
 * and who made the plan and when").
 *
 * Everything here was already stored; the calendar simply never sent it. It is the LIGHT part of the
 * card - a few short strings per plan. The heavy parts (the agency's whole history, the plan's files)
 * are not here: the page loads them from their own routes when somebody opens them.
 *
 * Built for a batch, never per plan: a month of the calendar can hold hundreds of plans, so every
 * lookup below is one query for the whole batch (six at most, whatever the number of plans).
 *
 * Sight, which this must never widen (owner, 2026-12-10, common/customer-sight.ts):
 *   - the plans given are ones the caller already sees (the caller's own query applies the sight);
 *   - the agency note is the agency's internal remark, so it is sent only for an agency in the
 *     caller's sight, as the agency profile would show it - never for an agency they only meet
 *     through a plan they attended;
 *   - the last topic is read only from plans in the caller's sight (`visitPlanSightWhere`).
 *
 * Every lookup fails soft: a card without its last topic is still the plan, and a calendar that
 * failed because of one would be worse than no card at all.
 */

/** The plan columns a card reads. All of them are scalar columns of VisitPlan. */
export interface CardPlan {
  id: string;
  agencyId: string;
  planDate: Date;
  createdById?: string | null;
  createdAt?: Date | null;
  purpose?: string[] | null;
  actionType?: string | null;
  requestDetails?: string | null;
  note?: string | null;
}

export interface PlanCard {
  /** Who made the plan. Null for one the system made, or one older than the column. */
  createdBy: { id: string; name: string } | null;
  createdAt: string | null;
  agencyLogo: string | null;
  /** The agency's internal note (Agency.remark) - only for an agency in the caller's sight. */
  agencyNote: string | null;
  /** May the caller open the agency (its profile and history)? */
  agencyInSight: boolean;
  /** What this plan is for: its purposes, what the assignee is asked to do, its note. */
  plannedTopic: string | null;
  /** The latest activity at this agency BEFORE this plan's day, and what was written about it. */
  lastTopic: { planId: string; date: string; by: string | null; text: string | null } | null;
}

/** The longest planned or last topic sent on a card. The dialog behind the card has the whole text. */
export const CARD_TEXT_MAX = 400;
/** Plans read inside the batch's own days for the last topics. A month is far below it. */
const INSIDE_CAP = 2000;

/** Loose on purpose: the controller passes its PrismaService, a test a hand-made fake. */
type Db = {
  user: { findMany: (a: any) => Promise<any[]> };
  agency: { findMany: (a: any) => Promise<any[]> };
  visitPlan: { findMany: (a: any) => Promise<any[]>; groupBy: (a: any) => Promise<any[]> };
  conversationLog: { findMany: (a: any) => Promise<any[]> };
};

const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
const ymd = (d: Date) => new Date(d).toISOString().slice(0, 10);

/** The planned topic, said once: "Inform about new project · Ask for the signed form". */
export function plannedTopicOf(p: CardPlan): string | null {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const raw of [planPurpose({ purpose: p.purpose ?? [], actionType: p.actionType ?? null }), p.requestDetails, p.note]) {
    const t = withoutSystemTags(raw);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    parts.push(t);
  }
  return shortWritten(parts.join(' · ') || null, CARD_TEXT_MAX);
}

/** The agency's note and whether the caller may open the agency, by the shared sight. */
export function agencyInSight(sight: AppointmentSight, agencyId: string): boolean {
  return sight.all || sight.agencyIds.includes(agencyId);
}

/**
 * For each plan, the newest of `previous` (same agency, an earlier DAY) - `previous` holds the
 * candidates newest first. Pure, so the choosing is tested without a database.
 */
export function pickLastTopics<R extends { id: string; agencyId: string; planDate: Date }>(
  plans: readonly Pick<CardPlan, 'id' | 'agencyId' | 'planDate'>[], previous: readonly R[],
): Map<string, R> {
  const byAgency = new Map<string, R[]>();
  for (const r of previous) byAgency.set(r.agencyId, [...(byAgency.get(r.agencyId) ?? []), r]);
  for (const rows of byAgency.values()) rows.sort((a, b) => new Date(b.planDate).getTime() - new Date(a.planDate).getTime());
  const out = new Map<string, R>();
  for (const p of plans) {
    const day = ymd(p.planDate);
    const hit = (byAgency.get(p.agencyId) ?? []).find((r) => r.id !== p.id && ymd(r.planDate) < day);
    if (hit) out.set(p.id, hit);
  }
  return out;
}

/**
 * The plans that are a "last topic" candidate for the batch: every activity that happened (done, or
 * reported) at the batch's agencies, inside the batch's own days, plus the latest such DAY before
 * them per agency. Three queries for the whole batch; none per plan.
 */
async function previousActivities(db: Db, sight: AppointmentSight, plans: readonly CardPlan[]) {
  const agencyIds = uniq(plans.map((p) => p.agencyId));
  if (!agencyIds.length) return [];
  const times = plans.map((p) => new Date(p.planDate).getTime());
  const first = new Date(Math.min(...times));
  const last = new Date(Math.max(...times));
  const planSight = visitPlanSightWhere(sight);
  const where = (extra: Record<string, unknown>) => ({
    AND: [
      { agencyId: { in: agencyIds } },
      { status: { not: 'cancelled' } },
      { OR: [{ status: 'done' }, { report: { isNot: null } }] },
      ...(planSight ? [planSight] : []),
      extra,
    ],
  });
  const select = {
    id: true, agencyId: true, planDate: true,
    employee: { select: { name: true } },
    ...PLAN_WRITTEN_SELECT,
  };
  // The newest day before the batch, per agency: one grouped read, then the plans of those days.
  const latest = await db.visitPlan.groupBy({ by: ['agencyId'], where: where({ planDate: { lt: first } }), _max: { planDate: true } });
  const days = (latest as { agencyId: string; _max?: { planDate?: Date | null } }[])
    .filter((r) => r._max?.planDate)
    .map((r) => ({ agencyId: r.agencyId, planDate: r._max!.planDate as Date }));
  const [before, inside] = await Promise.all([
    days.length ? db.visitPlan.findMany({ where: where({ OR: days }), select }) : Promise.resolve([]),
    first < last
      ? db.visitPlan.findMany({ where: where({ planDate: { gte: first, lt: last } }), select, orderBy: { planDate: 'desc' }, take: INSIDE_CAP })
      : Promise.resolve([]),
  ]);
  return [...inside, ...before] as ({ id: string; agencyId: string; planDate: Date; employee?: { name?: string | null } | null } & Record<string, unknown>)[];
}

/** The cards of a batch of plans the caller already sees, by plan id. */
export async function planCardsFor(db: Db, sight: AppointmentSight, plans: readonly CardPlan[]): Promise<Map<string, PlanCard>> {
  const out = new Map<string, PlanCard>();
  if (!plans.length) return out;
  const creatorIds = uniq(plans.map((p) => p.createdById));
  const agencyIds = uniq(plans.map((p) => p.agencyId));

  // `.then(work)`, not `work()`: a lookup that throws before it returns a promise (a test's fake
  // without that table) is caught as well. What failed is said once, in the log.
  const failed: string[] = [];
  const soft = <T>(what: string, work: () => Promise<T>, empty: T): Promise<T> => Promise.resolve().then(work).catch((e) => {
    failed.push(`${what}: ${(e as Error)?.message ?? e}`);
    return empty;
  });
  const [creators, agencies, previous] = await Promise.all([
    soft('creators', () => (creatorIds.length ? db.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true } }) : Promise.resolve([])), [] as any[]),
    soft('agencies', () => db.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, logo: true, remark: true } }), [] as any[]),
    soft('last topics', () => previousActivities(db, sight, plans), [] as Awaited<ReturnType<typeof previousActivities>>),
  ]);
  const talk = previous.length
    ? await readPlanConversations(db, previous.map((r) => r.id), (why) => failed.push(`conversation logs: ${why}`))
    : new Map<string, string>();
  if (failed.length) console.warn(`[plan-card] shown without what failed to load - ${failed.join('; ')}`);

  const creatorById = new Map(creators.map((u: { id: string; name: string }) => [u.id, u]));
  const agencyById = new Map(agencies.map((a: { id: string; logo: string | null; remark: string | null }) => [a.id, a]));
  const lastByPlan = pickLastTopics(plans, previous);

  for (const p of plans) {
    const ag = agencyById.get(p.agencyId);
    const inSight = agencyInSight(sight, p.agencyId);
    const prev = lastByPlan.get(p.id);
    const u = p.createdById ? creatorById.get(p.createdById) : undefined;
    out.set(p.id, {
      createdBy: u ? { id: u.id, name: u.name } : null,
      createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
      agencyLogo: ag?.logo || null,
      agencyNote: inSight ? (ag?.remark?.trim() || null) : null,
      agencyInSight: inSight,
      plannedTopic: plannedTopicOf(p),
      lastTopic: prev
        ? {
          planId: prev.id,
          date: ymd(prev.planDate),
          by: prev.employee?.name ?? null,
          text: shortWritten(planWritten(prev as never, talk.get(prev.id)), CARD_TEXT_MAX),
        }
        : null,
    });
  }
  return out;
}
