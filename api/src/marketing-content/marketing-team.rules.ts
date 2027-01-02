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
 *
 * 2027-01-01 (owner: "Please add option to add new team member and position", "Yes, add a positions
 * table"): the positions are rows of marketing_positions. The five above are its first rows, under the
 * same codes, so everything below takes the positions as a list; with none given it is these five.
 */
import { bangkok } from '../social-center/social-plan.rules';
import {
  OPEN, addDays, dayOf, dutiesOf, isDay, isLead, publishDay, weekStart, SECTION_LABEL,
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

// ── the positions ────────────────────────────────────────────────────────────────────────────────

/** A marketing position, a row of marketing_positions. `does`: writes the copy, or makes the design or video. */
export interface Position { id: string; name: string; sections: string[]; does: 'write' | 'design'; order: number; active: boolean }

/** The positions the table starts with: the five role slots as they were, under the same codes. */
export const FIRST_POSITIONS: readonly Position[] = ROLE_SLOTS.map((id, i) => ({
  id, name: ROLE_LABEL[id], sections: [...ROLE_SECTIONS[id]], does: ROLE_DOES[id], order: i + 1, active: true,
}));

/** The positions in use, in their order. */
export const activePositions = (positions: readonly Position[]): Position[] =>
  positions.filter((p) => p.active).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

export const positionOf = (positions: readonly Position[], id: string | null | undefined): Position | null =>
  (id && positions.find((p) => p.id === id)) || null;

/** The name of a position, retired ones too; an id the list does not have reads as itself. */
export const positionName = (positions: readonly Position[], id: string): string => positionOf(positions, id)?.name ?? id;

/** The position that looks after a type of work now: a type belongs to one position in use. */
export function roleOfSection(section: string | null | undefined, positions: readonly Position[] = FIRST_POSITIONS): string | null {
  if (!section) return null;
  return activePositions(positions).find((p) => p.sections.includes(section))?.id ?? null;
}

/** Who holds each position now (a position with nobody is open). */
export type Holders = Partial<Record<string, string>>;

/** Who a position's work goes to: its holder; while it is open, the Marketing manager; else nobody yet. */
export function routeFor(role: string, holders: Holders): { userId: string | null; via: 'holder' | 'manager' | 'nobody' } {
  if (holders[role]) return { userId: holders[role]!, via: 'holder' };
  if (role !== MANAGER_SLOT && holders[MANAGER_SLOT]) return { userId: holders[MANAGER_SLOT]!, via: 'manager' };
  return { userId: null, via: 'nobody' };
}

/** Who an item of a type goes to, and as what (its writer or its designer). Null: no type, or nobody to route to. */
export function routeSection(section: string | null | undefined, holders: Holders, positions: readonly Position[] = FIRST_POSITIONS): { userId: string; as: 'design' | 'write'; role: string } | null {
  const role = roleOfSection(section, positions);
  if (!role) return null;
  const to = routeFor(role, holders).userId;
  return to ? { userId: to, as: positionOf(positions, role)?.does ?? 'write', role } : null;
}

/** Who may change the person in a role: managers any role; the Marketing manager the other four; nobody else. */
export function mayChangeRole(actor: Actor, role: string, holders: Holders): string | null {
  if (!actor.id) return 'Sign in first';
  if (isLead(actor)) return null;
  if (role === MANAGER_SLOT) return 'Only a manager can change who is Marketing manager';
  if (holders[MANAGER_SLOT] === actor.id) return null;
  return 'Only a manager or the Marketing manager can change who holds a marketing role';
}

/** The roles this person may change, for the page's buttons. */
export const rolesChangeableBy = (actor: Actor, holders: Holders, positions: readonly Position[] = FIRST_POSITIONS): string[] =>
  activePositions(positions).map((p) => p.id).filter((r) => !mayChangeRole(actor, r, holders));

// ── adding, changing and retiring positions (owner, 2027-01-01) ──────────────────────────────────
//
// The owner's choices: "Pick an existing staff account" for a new member (their department becomes
// Marketing); "Yes, add a positions table" ('+ Add position' asks for a name, its types of work and
// whether it writes or designs; managers rename a position, or retire one with no open work);
// "Marketing manager + managers" may add. A type of work belongs to one position in use, so a type
// picked for a position moves to it, and a type let go goes to the Marketing manager.

export const POSITION_NAME_MAX = 80;

/** Who may add a position or a team member: managers, and the Marketing manager. */
export function mayAddPosition(actor: Actor, holders: Holders): string | null {
  if (!actor.id) return 'Sign in first';
  if (isLead(actor) || holders[MANAGER_SLOT] === actor.id) return null;
  return 'Only a manager or the Marketing manager can add a position or a team member';
}

/** Who may change or retire a position: managers ("managers can rename a position, or retire one"). */
export function mayEditPosition(actor: Actor): string | null {
  if (!actor.id) return 'Sign in first';
  return isLead(actor) ? null : 'Only a manager can change or retire a position';
}

/** A type of work changing position: from the one that had it (null: none), to the one that gets it. */
export interface SectionMove { section: string; from: string | null; to: string }

export interface PositionInput { name: string; sections: string[]; does: 'write' | 'design' }

/**
 * A position as typed in, checked against the positions there are, and the types of work it moves.
 * `id`: the one being changed (none: a new one). `sectionCodes`: the types of work there are.
 */
export function cleanPosition(body: unknown, positions: readonly Position[], sectionCodes: readonly string[], id?: string):
  { value: PositionInput; moves: SectionMove[] } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : '';
  if (!name) return { error: 'Give the position a name' };
  if (name.length > POSITION_NAME_MAX) return { error: `A position's name is at most ${POSITION_NAME_MAX} letters` };
  const inUse = activePositions(positions);
  const same = inUse.find((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase());
  if (same) return { error: `There is already a position called ${same.name}` };
  if (b.does !== 'write' && b.does !== 'design') return { error: 'Say whether it writes the copy or makes the design' };
  const raw = Array.isArray(b.sections) ? b.sections : [];
  const sections: string[] = [];
  for (const x of raw) {
    if (typeof x !== 'string' || !sectionCodes.includes(x)) return { error: `Unknown type of work: ${String(x).slice(0, 40)}` };
    if (!sections.includes(x)) sections.push(x);
  }
  const me = id ? positionOf(positions, id) : null;
  if (id && (!me || !me.active)) return { error: 'That position is not there any more' };
  const moves: SectionMove[] = [];
  // picked here: moves from the position that has it
  for (const code of sections) {
    const had = inUse.find((p) => p.sections.includes(code));
    if (had?.id !== id) moves.push({ section: code, from: had?.id ?? null, to: id ?? '' });
  }
  // let go here: goes to the Marketing manager, which cannot let one go with nowhere for it to go
  for (const code of me?.sections ?? []) {
    if (sections.includes(code)) continue;
    if (id === MANAGER_SLOT) return { error: 'To take a type of work off the Marketing manager, pick it for another position' };
    moves.push({ section: code, from: id!, to: MANAGER_SLOT });
  }
  return { value: { name, sections, does: b.does }, moves };
}

/** The positions' types of work after the moves (a move's empty `to` is the new position `newId`). */
export function applyMoves(positions: readonly Position[], moves: readonly SectionMove[], newId: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const sectionsOf = (id: string) => out.get(id) ?? [...(positionOf(positions, id)?.sections ?? [])];
  for (const m of moves) {
    const to = m.to || newId;
    if (m.from && m.from !== to) out.set(m.from, sectionsOf(m.from).filter((s) => s !== m.section));
    const there = sectionsOf(to);
    if (!there.includes(m.section)) out.set(to, [...there, m.section]);
  }
  return out;
}

/** A new position's code, from its name: lower case, a-z 0-9 and _, not one already used (retired ones too). */
export function newPositionId(name: string, taken: readonly string[]): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'position';
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.includes(`${base}_${n}`)) return `${base}_${n}`;
}

/** The other types of work whose pictures a position makes (the Graphic Designer: posts and ads). */
export const designsOnOf = (id: string): readonly Section[] => (ROLE_DESIGNS_ON as Partial<Record<string, readonly Section[]>>)[id] ?? [];

/**
 * A position's open work, which must be none before it is retired: the open items and active repeat
 * plans of its types of work, and, for the Graphic Designer, the posts and ads its person designs.
 */
export function openWorkOf(p: Pick<Position, 'id' | 'sections'>, holderId: string | null | undefined,
  items: readonly { status: string; section: string | null; designerId: string | null }[],
  plans: readonly { active: boolean; section: string | null; designerId: string | null }[]): number {
  const also = designsOnOf(p.id) as readonly string[];
  const mine = (section: string | null, designerId: string | null) =>
    !!section && (p.sections.includes(section) || (!!holderId && designerId === holderId && also.includes(section)));
  return items.filter((i) => (OPEN as readonly string[]).includes(i.status) && mine(i.section, i.designerId)).length
    + plans.filter((x) => x.active && mine(x.section, x.designerId)).length;
}

/** Why a position cannot be retired now, or null. `openWork`: its open items and active repeat plans. */
export function retireRefusal(p: Position | null, openWork: number): string | null {
  if (!p || !p.active) return 'That position is not there any more';
  if (p.id === MANAGER_SLOT) return 'The Marketing manager cannot be retired: an open position\'s work goes to it';
  if (openWork > 0) return `It still has ${openWork} open item${openWork === 1 ? '' : 's'} or repeat plan${openWork === 1 ? '' : 's'}. Give its types of work to another position, or finish them, first`;
  return null;
}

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

// ── the sliding day strip of My duties (owner, 2027-01-02) ─────────────────────────────────────
//
// "this place need to be slide from right to left interactive slider from side to side for long time
// so we can see the past and future if we slide it". The owner chose "As far as you slide" (more days
// load as either end comes near) and "Duties + what goes out" on each day. The strip asks for its days
// a few weeks at a time; these say which days, and which of the person's duties are on them.

/** The most days one strip request covers. */
export const STRIP_MAX_DAYS = 120;

/**
 * The days a strip request asks for, `from`..`to` (YYYY-MM-DD, Bangkok days). Neither given: null, and
 * the duties reply is exactly as it was. Only one given, or a value that is not a day: an error. Given
 * backwards: turned round. Longer than STRIP_MAX_DAYS: cut at that many days from `from`.
 */
export function stripRange(from: unknown, to: unknown): { from: string; to: string } | { error: string } | null {
  const given = (v: unknown) => v !== undefined && v !== null && v !== '';
  if (!given(from) && !given(to)) return null;
  if (!isDay(from) || !isDay(to)) return { error: 'The days to show are from and to, each a day as YYYY-MM-DD' };
  let [f, t] = from <= to ? [from, to] : [to, from];
  if (t > addDays(f, STRIP_MAX_DAYS - 1)) t = addDays(f, STRIP_MAX_DAYS - 1);
  return { from: f, to: t };
}

/**
 * A person's duties due on the strip's days, each on its own due day - a late one too, still marked
 * late (timeView lists late work apart, not on its day; the strip shows it on the day it was due, in
 * red). By due day, then as `duties` lists them. No due day: not on any day of the strip.
 */
export function stripDuties(duties: readonly Duty[], r: { from: string; to: string }): { from: string; to: string; duties: Duty[] } {
  const on = duties.filter((d) => !!d.due && d.due >= r.from && d.due <= r.to);
  return { from: r.from, to: r.to, duties: on.map((d, i) => ({ d, i })).sort((a, b) => a.d.due!.localeCompare(b.d.due!) || a.i - b.i).map((x) => x.d) };
}

// ── a group's duties on My duties (owner, 2027-01-02) ───────────────────────────────────────────
//
// "Here add option to add all or team or marketing team or me or task that is assignment someone". The
// owner chose: "Whose duties" offers All · Team · Marketing team · Me · one person; Team is "People I
// lead" (the teams whose leader is set to them, common/customer-sight.ts ledTeamOf); and the groups are
// for "Managers + leaders" - the people who may pick another person's duties now.

export const DUTY_GROUPS = ['all', 'team', 'marketing'] as const;
export type DutyGroup = (typeof DUTY_GROUPS)[number];
export const isDutyGroup = (v: unknown): v is DutyGroup => (DUTY_GROUPS as readonly unknown[]).includes(v);
export const GROUP_LABEL: Record<DutyGroup, string> = { all: 'All', team: 'Team', marketing: 'Marketing team' };

export const GROUP_REFUSED = 'Only managers and the Marketing manager can see the duties of All, Team or the Marketing team. You can see your own.';

/** Who may look at a group's duties: managers, and the Marketing manager - the people the page lets pick anyone. */
export function mayViewGroup(actor: Actor, holders: Holders): string | null {
  if (!actor.id) return 'Sign in first';
  return isLead(actor) || holders[MANAGER_SLOT] === actor.id ? null : GROUP_REFUSED;
}

/**
 * The people of a group, each once:
 *   all        everyone with marketing work now - on an open item as its writer, designer, approver or
 *              tagged - managers included
 *   team       the people of the teams they lead (`led`)
 *   marketing  the marketing team (by role or department) and whoever holds a marketing position
 */
export function groupPeople(group: DutyGroup, src: {
  items: readonly Pick<DutyItem, 'ownerId' | 'designerId' | 'approverId' | 'taggedIds'>[];
  marketing: readonly string[]; holders: Holders; led: readonly string[];
}): string[] {
  const ids = group === 'all'
    ? src.items.flatMap((it) => [it.ownerId, it.designerId, it.approverId, ...(it.taggedIds ?? [])])
    : group === 'team' ? [...src.led] : [...src.marketing, ...Object.values(src.holders)];
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/**
 * Everyone's duties in a group, each line saying whose it is (`userId`): late first, then by due day,
 * then the item, then the person - as one person's list is.
 */
export function groupDuties(people: readonly string[], items: DutyItem[], today: string): Duty[] {
  return people.flatMap((uid) => dutiesOf(uid, items, today, { tagged: true }).map((d) => ({ ...d, userId: uid })))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title) || (a.userId ?? '').localeCompare(b.userId ?? ''));
}

// ── the Team tab: the role slots first, then whoever else has work ──────────────────────────────

/**
 * The five slots in order, each with its holder (or where its work goes while open), then the others
 * - marketing staff without a slot, managers, anyone on an item - only when they have work.
 */
export function teamGroups(holders: Holders, people: { id: string }[], hasWork: Set<string>, positions: readonly Position[] = FIRST_POSITIONS) {
  const inSlots = new Set(Object.values(holders).filter(Boolean) as string[]);
  return {
    roles: activePositions(positions).map((p) => {
      const role = p.id;
      const route = routeFor(role, holders);
      return {
        role, label: p.name, does: p.does,
        sections: p.sections.map((s) => ({ code: s, name: SECTION_LABEL[s as Section] ?? s })),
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
export function holdersDuring(rows: { role: string; userId: string; fromAt: Date; toAt: Date | null }[], role: string, from: string, to: string) {
  return rows
    .filter((r) => r.role === role && bangkok(r.fromAt).day <= to && (!r.toAt || bangkok(r.toAt).day >= from))
    .sort((a, b) => a.fromAt.getTime() - b.fromAt.getTime())
    .map((r) => ({ userId: r.userId, from: bangkok(r.fromAt).day, to: r.toAt ? bangkok(r.toAt).day : null }));
}
