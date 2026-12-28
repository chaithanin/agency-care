/**
 * Sales support asked for in Booking (owner, 2026-12-28) - the pure rules. No Prisma, no Nest.
 *
 * An AGENCY user presses "Request sales support" on a unit in Booking: a customer wants to buy, needs a
 * bigger discount, or the agency needs something else. The owner's words: send a task to that agency's
 * seller and to the seller's manager, show it on the Agency Requests page, ring and notify when it
 * arrives, and remind every 5 minutes until somebody takes the inquiry. Both the seller and the manager
 * are asked, and both are reminded.
 *
 * ── The request has no table of its own ──────────────────────────────────────
 *
 * Like a request sent to the team (task/agency-team-request.rules.ts) it IS the tasks it opened, one per
 * person, with
 *
 *   sourceType  agency_team_request
 *   sourceId    <request id>:<employee id>        (the request id is Booking's `requestId`)
 *   tag         sales_support                     (what makes these tasks recognisable)
 *
 * so the Agency Requests page lists it as a Team request with no new kind of request. What Booking said
 * (topic, price, discount, message ...) stays on the event Booking sent: `booking_events`, id `ssr:<requestId>`.
 *
 * ── "Taken" ──────────────────────────────────────────────────────────────────
 *
 * The inquiry is taken as soon as ANY of its tasks leaves its first status: somebody started it, did it,
 * or cancelled it. That stops the reminders for everybody. Until then every task is still pending.
 *
 * ── Reminders ────────────────────────────────────────────────────────────────
 *
 * Every 5 minutes since the request was made, round n = floor(age / 5 min), n >= 1. A reminder carries its
 * round in its reference (`<request id>:r<n>`); the notification outbox keeps one message per event, person
 * and reference, so the job may run every minute, twice, or after a restart without sending a round twice.
 * It stops after 24 hours: an inquiry nobody took in a day is not going to be taken by a sixth hundredth
 * message.
 */
import { AGENCY_TEAM_REQUEST_SOURCE } from '../task-link/task-link.rules';

// ── names ────────────────────────────────────────────────────────────────────

/** The event type Booking sends (docs/SALES_SUPPORT_REQUESTS.md). */
export const SALES_SUPPORT_EVENT = 'agency.sales_support_requested';
/** The tag on every task of a request. Not a Management category, so the Tasks page keeps its status. */
export const SALES_SUPPORT_TAG = 'sales_support';
/** The source of a task (the one a request to the team uses). */
export const SALES_SUPPORT_SOURCE = AGENCY_TEAM_REQUEST_SOURCE;
/** What the Type column of the Agency Requests page calls it. */
export const SALES_SUPPORT_TYPE_NAME = 'Sales support';

/** The two notifications (notification-outbox/events.ts, notification-gate/registry.ts). */
export const REQUEST_EVENT = 'sales_support_request';
export const REMINDER_EVENT = 'sales_support_reminder';

/** The realtime resource: the web client reloads its list of waiting inquiries when it changes. */
export const SALES_SUPPORT_RESOURCE = 'sales-support';

export const REMINDER_EVERY_MS = 5 * 60_000;
/** Safety cap: reminders stop this long after the request was made, taken or not. */
export const REMINDER_STOP_AFTER_MS = 24 * 3_600_000;

/** The statuses a task has before anybody did anything with it. 'overdue' is only a pending task that is late. */
export const FIRST_STATUSES: readonly string[] = ['pending', 'overdue'];

export const TOPICS = ['discount', 'ready_to_buy', 'other'] as const;
export type Topic = (typeof TOPICS)[number];

export const TOPIC_LABEL: Record<Topic, string> = {
  discount: 'Needs a bigger discount',
  ready_to_buy: 'Customer ready to buy',
  other: 'Other',
};

export const eventIdOf = (requestId: string): string => `ssr:${requestId}`;
export const requestIdOfSource = (sourceId: string | null | undefined): string => (sourceId ?? '').split(':')[0];
export const reminderRef = (requestId: string, round: number): string => `${requestId}:r${round}`;
/** Where a person opens it: the Team Requests tab of Agency Requests, on this request. */
export const requestLink = (requestId: string): string => `/advertising?tab=team&request=${encodeURIComponent(requestId)}`;

// ── the event ────────────────────────────────────────────────────────────────

/** The body Booking sends, loosely typed: it is checked here, not trusted. */
export interface SalesSupportPayload {
  id?: string;
  occurredAt?: string;
  agency?: string | null;
  byUser?: { id?: string | null; name?: string | null; isAgency?: boolean | null } | null;
  requestId?: unknown;
  topic?: unknown;
  project?: unknown;
  building?: unknown;
  floor?: unknown;
  room?: unknown;
  quota?: unknown;
  price?: unknown;
  requestedDiscount?: unknown;
  customerName?: unknown;
  message?: unknown;
}

export interface SalesSupportInput {
  requestId: string;
  topic: Topic;
  project: string;
  building: string;
  floor: string;
  room: string;
  quota: string;
  /** The unit's price in baht, or null when Booking could not find it (0). */
  price: number | null;
  /** In baht; 0 = not stated. */
  requestedDiscount: number;
  customerName: string;
  message: string;
  agencyRef: string | null;
  /** The agency's own user who pressed the button. */
  askedBy: string | null;
}

const text = (v: unknown, max: number): string => (v === null || v === undefined ? '' : String(v).trim().slice(0, max));

function amount(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** A request id goes into `sourceId` before a colon, and into a link: letters, digits, - and _ only. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Check what Booking sent. A fault is returned, never thrown: a webhook that answers 500 to a body that
 * can never be right would make Booking retry it ten times. Everything else is lenient on purpose - a
 * request must never be dropped because its topic is one we do not know (it becomes "other") or its
 * discount is not a number (it becomes "not stated").
 */
export function parseSalesSupport(p: SalesSupportPayload): { ok: true; value: SalesSupportInput } | { ok: false; error: string } {
  const requestId = text(p.requestId, 120);
  if (!requestId) return { ok: false, error: 'missing requestId' };
  if (!REQUEST_ID_PATTERN.test(requestId)) return { ok: false, error: 'requestId may only hold letters, digits, - and _' };
  const topic = (TOPICS as readonly string[]).includes(String(p.topic)) ? (p.topic as Topic) : 'other';
  const price = amount(p.price);
  const discount = amount(p.requestedDiscount);
  return {
    ok: true,
    value: {
      requestId,
      topic,
      project: text(p.project, 200),
      building: text(p.building, 50),
      floor: text(p.floor, 50),
      room: text(p.room, 50),
      quota: text(p.quota, 20),
      price: price !== null && price > 0 ? price : null,
      requestedDiscount: discount !== null && discount > 0 ? discount : 0,
      customerName: text(p.customerName, 200),
      message: text(p.message, 500),
      agencyRef: text(p.agency, 300) || null,
      askedBy: text(p.byUser?.name, 200) || null,
    },
  };
}

// ── words ────────────────────────────────────────────────────────────────────

export const fmtBaht = (n: number | null | undefined): string =>
  (n == null ? '-' : `฿${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);

/** "Project LOVEIT · Building A · Floor 12 · Room A1203 · Quota FQ" - what is known about the unit. */
export function unitText(v: Pick<SalesSupportInput, 'project' | 'building' | 'floor' | 'room' | 'quota'>): string {
  return [
    v.project,
    v.building && `Building ${v.building}`,
    v.floor && `Floor ${v.floor}`,
    v.room && `Room ${v.room}`,
    v.quota && `Quota ${v.quota}`,
  ].filter(Boolean).join(' · ') || 'Unit not stated';
}

/** "Project LOVEIT A1203" - the unit in a title. */
export const unitShort = (v: Pick<SalesSupportInput, 'project' | 'room'>): string => [v.project, v.room].filter(Boolean).join(' ') || 'unit not stated';

export const salesSupportTitle = (agencyName: string, v: Pick<SalesSupportInput, 'project' | 'room'>): string =>
  `Sales support — ${agencyName || 'Unknown agency'} — ${unitShort(v)}`.slice(0, 200);

/** What the customer is asking for, in a line: "Wants ฿30,000 off ฿3,500,000". */
export function discountText(v: Pick<SalesSupportInput, 'requestedDiscount' | 'price'>): string {
  if (!v.requestedDiscount) return 'Discount not stated';
  const of = v.price ? ` off ${fmtBaht(v.price)}` : '';
  const pct = v.price ? ` (${((v.requestedDiscount / v.price) * 100).toFixed(1)}%)` : '';
  return `Wants ${fmtBaht(v.requestedDiscount)}${of}${pct}`;
}

/**
 * Both tasks' description, the same for everybody on the request (the Agency Requests page shows the
 * first one as the request's details).
 */
export function salesSupportDescription(
  v: SalesSupportInput,
  ctx: { agencyName: string; agencyMatched: boolean; sellers: string[]; managers: string[]; fallback: RecipientFallback | null },
): string {
  const lines = [
    `Sales support asked for in Booking: ${TOPIC_LABEL[v.topic]}.`,
    `Agency: ${ctx.agencyName || 'Unknown agency'}${ctx.agencyMatched ? '' : ' (not found in Agency Care - check its code or name)'}`,
    `Asked by: ${v.askedBy ?? 'the agency user'}`,
    `Unit: ${unitText(v)}`,
    `List price: ${fmtBaht(v.price)}`,
    `${discountText(v)}`,
    `Customer: ${v.customerName || 'not given'}`,
    `Message: ${v.message || '-'}`,
    '',
    `Seller: ${ctx.sellers.join(', ') || 'none on this agency'} · Manager: ${ctx.managers.join(', ') || 'none'}`,
  ];
  if (ctx.fallback === 'no_seller') lines.push('This agency has no active seller, so the managers were asked.');
  if (ctx.fallback === 'no_manager') lines.push('Nobody is set as the seller\'s manager or team leader, so the managers were asked as well.');
  if (ctx.fallback === 'unmatched') lines.push('The agency is not in Agency Care, so only the managers were asked.');
  lines.push('', 'Press Take inquiry (or start this task) as soon as you pick it up. It reminds everybody every 5 minutes until somebody does.');
  return lines.join('\n');
}

/** A request about a customer who is ready to buy is the most urgent thing an agency can ask. */
export function salesSupportPriority(topic: Topic): 'urgent' | 'high' {
  return topic === 'ready_to_buy' ? 'urgent' : 'high';
}

/** The first message, to everybody asked. */
export function requestMessage(v: SalesSupportInput, agencyName: string): { title: string; body: string } {
  return {
    title: `Sales support · ${agencyName || 'Unknown agency'}`,
    body: [
      `${TOPIC_LABEL[v.topic]} · ${unitShort(v)}`,
      `${v.customerName ? `${v.customerName} · ` : ''}${discountText(v)}`,
      v.message ? `“${v.message.slice(0, 120)}”` : '',
    ].filter(Boolean).join('\n'),
  };
}

/** The reminder: how long it has waited, and that nobody has it. */
export function reminderMessage(v: SalesSupportInput, agencyName: string, round: number): { title: string; body: string } {
  return {
    title: `⏰ Sales support still waiting (${round * (REMINDER_EVERY_MS / 60_000)} min) · ${agencyName || 'Unknown agency'}`,
    body: [`${TOPIC_LABEL[v.topic]} · ${unitShort(v)}`, 'Nobody has taken it yet. Open it and press Take inquiry.'].join('\n'),
  };
}

// ── who is asked ─────────────────────────────────────────────────────────────

/** A member of staff, as the services read them. */
export interface Staff { employeeId: string; userId: string | null; name: string }
export type RecipientRole = 'seller' | 'manager';
export interface Recipient extends Staff { roles: RecipientRole[] }

/** Why somebody other than the seller and their manager was asked. */
export type RecipientFallback = 'unmatched' | 'no_seller' | 'no_manager';

export interface SellerLine { employeeId: string; reportsToId: string | null; teamLeaderId: string | null }

/**
 * The people a seller answers to: the person they report to (`Employee.reportsToId`, "the direct boss -
 * used for approval, leave and notification") and the leader set on their team (`Team.leaderId`) - the
 * two ways this company records "my manager". Never the seller themselves: a seller who leads their own
 * team has no manager on file by that line.
 */
export function supervisorIdsOf(sellers: SellerLine[]): string[] {
  const out: string[] = [];
  for (const s of sellers) {
    for (const id of [s.reportsToId, s.teamLeaderId]) {
      if (id && id !== s.employeeId && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

/**
 * Everybody asked, once each. A manager who is also the seller gets one task, with both roles.
 *
 *   agency not in Agency Care     the managers only                         ('unmatched')
 *   no active seller              the managers                              ('no_seller')
 *   sellers, but nobody above     the sellers and the managers              ('no_manager')
 *   otherwise                     the sellers and their managers
 *
 * `fallback` is who stands in when the seller or the manager is missing: the company's managers.
 * The order is the sellers first, then the managers, so the first task made is the seller's.
 */
export function planRecipients(input: {
  agencyMatched: boolean;
  sellers: Staff[];
  supervisors: Staff[];
  fallback: Staff[];
}): { recipients: Recipient[]; fallback: RecipientFallback | null } {
  const byId = new Map<string, Recipient>();
  const add = (list: Staff[], role: RecipientRole) => {
    for (const s of list) {
      const have = byId.get(s.employeeId);
      if (have) { if (!have.roles.includes(role)) have.roles.push(role); } else byId.set(s.employeeId, { ...s, roles: [role] });
    }
  };
  let reason: RecipientFallback | null = null;
  if (!input.agencyMatched) { reason = 'unmatched'; add(input.fallback, 'manager'); }
  else if (!input.sellers.length) { reason = 'no_seller'; add(input.fallback, 'manager'); }
  else {
    add(input.sellers, 'seller');
    if (input.supervisors.length) add(input.supervisors, 'manager');
    else { reason = 'no_manager'; add(input.fallback, 'manager'); }
  }
  return { recipients: [...byId.values()], fallback: reason };
}

// ── taken, and the rounds ────────────────────────────────────────────────────

export interface RequestTaskLine {
  id: string;
  sourceId: string | null;
  status: string;
  createdAt: Date;
  assignedToId: string;
  agencyId?: string | null;
}

/** Has anybody done anything with it? Any one task out of its first status takes the whole inquiry. */
export const isTaken = (statuses: readonly string[]): boolean => statuses.some((s) => !FIRST_STATUSES.includes(s));

/** How many 5-minute marks have passed since it was made. 0 in the first five minutes. */
export function reminderRound(createdAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / REMINDER_EVERY_MS));
}

/** Past the 24-hour cap: no more reminders, and it no longer rings. */
export const pastCap = (createdAt: Date, now: Date): boolean => now.getTime() - createdAt.getTime() > REMINDER_STOP_AFTER_MS;

/** The round whose reminder is due now, or null: none yet (first 5 minutes), or past the cap. */
export function dueRound(createdAt: Date, now: Date): number | null {
  if (pastCap(createdAt, now)) return null;
  const n = reminderRound(createdAt, now);
  return n >= 1 ? n : null;
}

export interface OpenRequest {
  requestId: string;
  tasks: RequestTaskLine[];
  /** When the first of its tasks was made. */
  createdAt: Date;
  round: number;
}

/** The tasks of each request together, newest request first. */
export function groupByRequest<T extends Pick<RequestTaskLine, 'sourceId' | 'createdAt'>>(tasks: T[]): { requestId: string; tasks: T[]; createdAt: Date }[] {
  const by = new Map<string, T[]>();
  for (const t of tasks) {
    const id = requestIdOfSource(t.sourceId);
    if (!id) continue;
    by.set(id, [...(by.get(id) ?? []), t]);
  }
  return [...by].map(([requestId, list]) => ({
    requestId, tasks: list, createdAt: new Date(Math.min(...list.map((t) => t.createdAt.getTime()))),
  })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.requestId.localeCompare(b.requestId));
}

/**
 * The inquiries that are still waiting: not taken, and inside the 24-hour cap. Each says which round it is
 * in (0 in its first five minutes).
 */
export function openRequests(tasks: RequestTaskLine[], now: Date): OpenRequest[] {
  return groupByRequest(tasks)
    .filter((g) => !isTaken(g.tasks.map((t) => t.status)) && !pastCap(g.createdAt, now))
    .map((g) => ({ ...g, round: reminderRound(g.createdAt, now) }));
}

/** What pressing Take inquiry does for this person. */
export type TakeVerdict =
  | { kind: 'take'; taskId: string }
  | { kind: 'mine'; taskId: string }
  | { kind: 'taken'; taskId: string; by: string | null };

/**
 * Take it, unless it is already taken: by this person (their task is moving already) or by somebody
 * else (a second press changes nothing - the task of the person who was late stays as it is).
 */
export function takeVerdict(employeeId: string, tasks: RequestTaskLine[]): TakeVerdict | null {
  const mine = tasks.find((t) => t.assignedToId === employeeId);
  if (!mine) return null;
  if (!isTaken(tasks.map((t) => t.status))) return { kind: 'take', taskId: mine.id };
  if (!FIRST_STATUSES.includes(mine.status)) return { kind: 'mine', taskId: mine.id };
  const other = tasks.find((t) => !FIRST_STATUSES.includes(t.status));
  return { kind: 'taken', taskId: mine.id, by: other?.assignedToId ?? null };
}

/** The label the Agency Requests page puts in the Type column for these tasks, or null for any other. */
export const salesSupportTypeName = (tag: string | null | undefined): string | null => (tag === SALES_SUPPORT_TAG ? SALES_SUPPORT_TYPE_NAME : null);

/**
 * Who the Agency Requests page names as asking: nobody on our side made these tasks, the agency did, in
 * Booking. Null for any other task (the page then shows nobody, as it did).
 */
export const salesSupportAskedBy = (tag: string | null | undefined, agencyName: string | null | undefined): { name: string } | null =>
  (tag === SALES_SUPPORT_TAG ? { name: `${agencyName || 'An agency'} (via Booking)` } : null);
