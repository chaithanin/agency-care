/**
 * The marketing team's role slots, each person's time view and the Marketing reports (owner, 2026-12-31).
 * Pure rules: the service reads and writes, these decide.
 *
 *   "My team here need to be Marketing team: Freya - Marketing manager, Thom - SEO Website Email
 *    marketing, Pook - Online analyst reports and admin, Graphic Designer, Video Creation"
 *   "the position for the marketing role person can be changed but the role will stay"
 *   "Give them to option to see what they need to do today this week this plan"
 *   "every section need to have owner of the section ... and if he delay he need to give reason"
 *
 * Owner's choices that day:
 *  - five fixed role slots; only the person in each changes, and a history of who held it is kept;
 *  - when the person changes, OPEN work moves to the new one; finished work stays with who did it;
 *  - the Marketing manager changes the other four; only managers change the Marketing manager;
 *  - an open role's work goes to the Marketing manager;
 *  - Ads goes to the Online analyst (the role-to-section map below).
 */
import { bangkok } from '../social-center/social-plan.rules';
import {
  OPEN, addDays, dayOf, dutiesOf, isLead, publishDay, weekStart, SECTION_LABEL,
  type Actor, type Duty, type DutyItem, type DutyKind, type Section,
} from './marketing-content.rules';

// ── the role slots ───────────────────────────────────────────────────────────────────────────────

export const ROLE_SLOTS = ['marketing_manager', 'seo_web_email', 'online_analyst', 'graphic_designer', 'video_creation'] as const;
export type RoleSlot = (typeof ROLE_SLOTS)[number];
export const MANAGER_SLOT: RoleSlot = 'marketing_manager';
export const isRoleSlot = (v: unknown): v is RoleSlot => (ROLE_SLOTS as readonly unknown[]).includes(v);

export const ROLE_LABEL: Record<RoleSlot, string> = {
  marketing_manager: 'Marketing manager',
  seo_web_email: 'SEO / Website / Email marketing',
  online_analyst: 'Online analyst / reports / admin',
  graphic_designer: 'Graphic Designer',
  video_creation: 'Video Creation',
};

/** The sections (types of work) each role looks after: a section's owner is that role's holder. */
export const ROLE_SECTIONS: Record<RoleSlot, readonly Section[]> = {
  marketing_manager: ['post'],
  seo_web_email: ['seo', 'seo_blog', 'website', 'email'],
  online_analyst: ['ads', 'report', 'admin'],
  graphic_designer: ['design'],
  video_creation: ['video'],
};

/**
 * The pictures for posts and ads are the Graphic Designer's (owner, 2027-01-01): besides its own type
 * of work, the role holds the designer place on these types, and that place moves with the person.
 */
export const ROLE_DESIGNS_ON: Partial<Record<RoleSlot, readonly Section[]>> = { graphic_designer: ['post', 'ads'] };

/** What the role does on its items: designers and video makers do the design step, the rest write. */
export const ROLE_DOES: Record<RoleSlot, 'design' | 'write'> = {
  marketing_manager: 'write', seo_web_email: 'write', online_analyst: 'write', graphic_designer: 'design', video_creation: 'design',
};

export function roleOfSection(section: string | null | undefined): RoleSlot | null {
  if (!section) return null;
  return ROLE_SLOTS.find((r) => (ROLE_SECTIONS[r] as readonly string[]).includes(section)) ?? null;
}

/** Who holds each role now (a role with nobody is open). */
export type Holders = Partial<Record<RoleSlot, string>>;

/** Who a role's work goes to: its holder; while it is open, the Marketing manager; else nobody yet. */
export function routeFor(role: RoleSlot, holders: Holders): { userId: string | null; via: 'holder' | 'manager' | 'nobody' } {
  if (holders[role]) return { userId: holders[role]!, via: 'holder' };
  if (role !== MANAGER_SLOT && holders[MANAGER_SLOT]) return { userId: holders[MANAGER_SLOT]!, via: 'manager' };
  return { userId: null, via: 'nobody' };
}

/** Who an item of a type goes to, and as what (its writer or its designer). Null: no type, or nobody to route to. */
export function routeSection(section: string | null | undefined, holders: Holders): { userId: string; as: 'design' | 'write'; role: RoleSlot } | null {
  const role = roleOfSection(section);
  if (!role) return null;
  const to = routeFor(role, holders).userId;
  return to ? { userId: to, as: ROLE_DOES[role], role } : null;
}

/** Who may change the person in a role: managers any role; the Marketing manager the other four; nobody else. */
export function mayChangeRole(actor: Actor, role: RoleSlot, holders: Holders): string | null {
  if (!actor.id) return 'Sign in first';
  if (isLead(actor)) return null;
  if (role === MANAGER_SLOT) return 'Only a manager can change who is Marketing manager';
  if (holders[MANAGER_SLOT] === actor.id) return null;
  return 'Only a manager or the Marketing manager can change who holds a marketing role';
}

/** The roles this person may change, for the page's buttons. */
export const rolesChangeableBy = (actor: Actor, holders: Holders): RoleSlot[] => ROLE_SLOTS.filter((r) => !mayChangeRole(actor, r, holders));

// ── handing open work over ───────────────────────────────────────────────────────────────────────

export interface HandItem { id: string; status: string; ownerId: string; designerId: string | null; approverId: string | null }
export type HandPatch = { ownerId?: string; designerId?: string; approverId?: string };

/**
 * What changes on one item when its role passes from `from` to `to`: only open work moves (finished and
 * cancelled items keep who did them), and on it only the places `from` held. The approver moves only to
 * someone who may approve. An item where the move would have its writer approve their own copy is not
 * moved: it is listed for whoever made the change to hand over by hand.
 *
 * Filling a role that was open moves the work its Marketing manager held for it, and only in the
 * place the role does (`only`): the designer of a design or video, the writer of the rest.
 */
export function handOver(it: HandItem, from: string, to: string, toMayApprove: boolean, only?: 'design' | 'write'): { patch: HandPatch } | { conflict: string } | null {
  if (!(OPEN as readonly string[]).includes(it.status) || from === to) return null;
  const patch: HandPatch = {};
  // `only`: the Marketing manager held an open role's work in one place - its designer or its writer
  if (it.ownerId === from && only !== 'design') patch.ownerId = to;
  if (it.designerId === from && only !== 'write') patch.designerId = to;
  if (it.approverId === from && toMayApprove && !only) patch.approverId = to;
  if (!Object.keys(patch).length) return null;
  const owner = patch.ownerId ?? it.ownerId;
  const approver = patch.approverId ?? it.approverId;
  if (approver && approver === owner) return { conflict: 'Its writer would approve their own copy' };
  return { patch };
}

// ── each person's time: today, this week, this plan ─────────────────────────────────────────────

export const TIME_WINDOWS = ['today', 'week', 'plan'] as const;
export type TimeWindow = (typeof TIME_WINDOWS)[number];
export const isTimeWindow = (v: unknown): v is TimeWindow => (TIME_WINDOWS as readonly unknown[]).includes(v);

/**
 * The days a window covers, in Bangkok: today; this week Monday to Sunday; this plan, the month. A
 * Sunday 23:30 in Pattaya is still last week, and Monday 00:10 is the new one.
 */
export function windowOf(kind: TimeWindow, now: number): { kind: TimeWindow; today: string; from: string; to: string } {
  const today = bangkok(now).day;
  if (kind === 'today') return { kind, today, from: today, to: today };
  if (kind === 'week') { const mon = weekStart(today); return { kind, today, from: mon, to: addDays(mon, 6) }; }
  const [y, m] = today.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { kind, today, from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}

/**
 * A person's duties in a window: late ones first (late is late whatever the window), then by due day;
 * how many; and the busiest days, so they can plan their time. Undated duties count in the month only.
 * With the items' times (owner, 2026-12-31: "Yes, add the column"): the minutes of it all, of each day,
 * and how many items have no time yet, so a total is never read as more than it is.
 */
export function timeView(duties: Duty[], w: { kind: TimeWindow; from: string; to: string }) {
  const byDue = (a: Duty, b: Duty) => (a.due ?? '9999').localeCompare(b.due ?? '9999'); // same day: as listed
  const late = duties.filter((d) => d.overdue).sort(byDue);
  const inside = duties.filter((d) => !d.overdue && !!d.due && d.due >= w.from && d.due <= w.to).sort(byDue);
  const undated = w.kind === 'plan' ? duties.filter((d) => !d.due) : [];
  const shown = [...late, ...inside, ...undated];
  const minutesOf = (list: Duty[]) => list.reduce((n, d) => n + (d.minutes ?? 0), 0);
  const perDay = new Map<string, Duty[]>();
  for (const d of inside) perDay.set(d.due!, [...(perDay.get(d.due!) ?? []), d]);
  const dayOf = (day: string) => { const l = perDay.get(day) ?? []; return { day, count: l.length, minutes: minutesOf(l) }; };
  const busiest = [...perDay.keys()].map(dayOf).sort((a, b) => b.count - a.count || a.day.localeCompare(b.day)).slice(0, 3);
  const days = w.kind === 'week' ? Array.from({ length: 7 }, (_, i) => dayOf(addDays(w.from, i))) : [];
  return {
    list: [...late, ...inside], late: late.length, count: shown.length, undated, busiest, days,
    minutes: minutesOf(shown),
    // the items whose time nobody has said yet: their line carries the work, with no minutes on it
    noTime: shown.filter((d) => d.minutes === null).length,
  };
}

// ── the Team tab: the role slots first, then whoever else has work ──────────────────────────────

/**
 * The five slots in order, each with its holder (or where its work goes while open), then the others
 * - marketing staff without a slot, managers, anyone on an item - only when they have work.
 */
export function teamGroups(holders: Holders, people: { id: string }[], hasWork: Set<string>) {
  const inSlots = new Set(Object.values(holders).filter(Boolean) as string[]);
  return {
    roles: ROLE_SLOTS.map((role) => {
      const route = routeFor(role, holders);
      return {
        role, label: ROLE_LABEL[role],
        sections: ROLE_SECTIONS[role].map((s) => ({ code: s, name: SECTION_LABEL[s] })),
        holderId: holders[role] ?? null,
        routesToId: route.via === 'manager' ? route.userId : null,
      };
    }),
    others: people.filter((p) => !inSlots.has(p.id) && hasWork.has(p.id)).map((p) => p.id),
  };
}

// ── the Marketing reports ────────────────────────────────────────────────────────────────────────

export interface ReportItemRow extends DutyItem { publishedAt: Date | null; createdAt: Date }
export interface StepRow {
  id: string; itemId: string; step: string; userId: string; doneById: string; dueOn: Date | null; doneAt: Date; daysLate: number; delayReason: string | null;
}

const inDays = (d: Date | null | undefined, from: string, to: string) => { const day = d ? bangkok(d).day : null; return !!day && day >= from && day <= to; };

/** Whether an open item has a step past its due day now (writer, designer or approver). */
export function lateNow(it: DutyItem, today: string): boolean {
  if (!(OPEN as readonly string[]).includes(it.status)) return false;
  const people = [...new Set([it.ownerId, it.designerId ?? it.ownerId, it.approverId].filter(Boolean) as string[])];
  return people.some((p) => dutiesOf(p, [it], today).some((d) => d.overdue));
}

/** A late step as a report lists it: whose, how late, and the reason they gave. */
export const reasonOf = (s: StepRow) => ({ stepId: s.id, itemId: s.itemId, step: s.step as DutyKind, userId: s.userId, daysLate: s.daysLate, reason: s.delayReason, dueOn: dayOf(s.dueOn), at: s.doneAt });

/**
 * One section's figures for a period, each with the items it counts, so every figure opens them:
 *   open now · late now · going out in the period and not out yet · posted in the period · posted after
 *   its day · steps finished in the period, how many late, and the reasons.
 */
export function sectionFigures(items: ReportItemRow[], steps: StepRow[], today: string, from: string, to: string) {
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
  const open = items.filter((i) => (OPEN as readonly string[]).includes(i.status));
  const posted = items.filter((i) => i.status === 'published' && inDays(i.publishedAt, from, to));
  const postedLate = posted.filter((i) => { const due = publishDay(i.publishAt); return !!due && bangkok(i.publishedAt!).day > due; });
  const toPost = open.filter((i) => { const d = publishDay(i.publishAt); return !!d && d >= from && d <= to; });
  const lateSteps = steps.filter((s) => s.daysLate > 0);
  return {
    open: ids(open), late: ids(open.filter((i) => lateNow(i, today))), toPost: ids(toPost),
    posted: ids(posted), postedLate: ids(postedLate),
    steps: steps.length, stepsLate: lateSteps.length, stepItems: [...new Set(steps.map((s) => s.itemId))], lateStepItems: [...new Set(lateSteps.map((s) => s.itemId))],
    reasons: lateSteps.map(reasonOf),
  };
}

/**
 * One person's line: the steps that were theirs and finished in the period (credited to whose step it
 * was then, whoever holds the role now), how many on time, the average delay of the late ones, their
 * open and late work now, and the reasons they gave.
 */
export function personFigures(userId: string, items: ReportItemRow[], steps: StepRow[], today: string) {
  const mine = steps.filter((s) => s.userId === userId);
  const late = mine.filter((s) => s.daysLate > 0);
  const duties = dutiesOf(userId, items.filter((i) => (OPEN as readonly string[]).includes(i.status)), today);
  return {
    steps: mine.length,
    onTime: mine.length - late.length,
    late: late.length,
    onTimeRate: mine.length ? Math.round(((mine.length - late.length) / mine.length) * 100) : null,
    avgDelay: late.length ? Math.round((late.reduce((n, s) => n + s.daysLate, 0) / late.length) * 10) / 10 : null,
    open: [...new Set(duties.map((d) => d.itemId))],
    lateNow: [...new Set(duties.filter((d) => d.overdue).map((d) => d.itemId))],
    stepItems: [...new Set(mine.map((s) => s.itemId))],
    lateItems: [...new Set(late.map((s) => s.itemId))],
    reasons: late.map(reasonOf),
  };
}

/** Who held a role during a period, from its history (a row still open holds it to today). */
export function holdersDuring(rows: { role: string; userId: string; fromAt: Date; toAt: Date | null }[], role: RoleSlot, from: string, to: string) {
  return rows
    .filter((r) => r.role === role && bangkok(r.fromAt).day <= to && (!r.toAt || bangkok(r.toAt).day >= from))
    .sort((a, b) => a.fromAt.getTime() - b.fromAt.getTime())
    .map((r) => ({ userId: r.userId, from: bangkok(r.fromAt).day, to: r.toAt ? bangkok(r.toAt).day : null }));
}
