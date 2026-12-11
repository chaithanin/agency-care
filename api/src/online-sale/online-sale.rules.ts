import type { Prisma } from '@prisma/client';
import { can, type RoleHolder } from '../common/role-access';
import { isAssignerPosition } from '../common/positions';
import { CLOSED_LEAD_STATES } from '../customer-lead/lead-status';

/**
 * Online Sale, phase 1 (owner, 2026-11-27: "open a new tab named Online Sale"; popup answers:
 * Online Sale + managers see it; queue + bulk assign, notify the seller, log contact with a
 * first-response target of 1 hour, a dashboard, WhatsApp on the customer). No I/O here.
 */

/** Who sees the tab and the WHOLE online queue: managers and up by role, Online Sale by position. */
export const ONLINE_SALE_ROLES = ['manager', 'admin', 'super_admin'] as const;
export function canUseOnlineSale(user: RoleHolder | null | undefined, position: string | null | undefined): boolean {
  return can(user, ONLINE_SALE_ROLES) || isAssignerPosition(position);
}

// ─── the first-response target ────────────────────────────────────────────────────────────────

/** One hour, inside working hours (owner: "within 1 hour"). */
export const RESPONSE_MINUTES = 60;
/** Bangkok working hours the clock runs in: 09:00 to 18:00, every day (sales work weekends). */
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 18;
const BKK = 7 * 3600_000;

/**
 * When a new online lead must have been answered. Arriving 09:00–18:00 Bangkok: an hour later.
 * Arriving after 18:00 or before 09:00: an hour into the next working morning (10:00).
 */
export function responseDueAt(arrived: Date): Date {
  const local = new Date(arrived.getTime() + BKK); // Bangkok wall clock, read with getUTC*
  const hour = local.getUTCHours();
  if (hour >= WORK_START_HOUR && hour < WORK_END_HOUR) return new Date(arrived.getTime() + RESPONSE_MINUTES * 60_000);
  const morning = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), WORK_START_HOUR) - BKK);
  const start = hour >= WORK_END_HOUR ? new Date(morning.getTime() + 86_400_000) : morning;
  return new Date(start.getTime() + RESPONSE_MINUTES * 60_000);
}

/**
 * The target a lead gets when it ARRIVES on its own (Zoho sync, Meta Lead Ads, WhatsApp), counted
 * from when the customer reached out (the source's own time) — not from when Agency Care read it.
 * Something older than a day is history being read back (a 90-day Lead Ads re-read, an old Zoho
 * record changed today): it gets no target, or it would be "late" the moment it appeared.
 */
export const FRESH_MS = 24 * 3600_000;
export function intakeTarget(sourceTime: Date | null | undefined, now: Date): Date | null {
  const t = sourceTime && Number.isFinite(sourceTime.getTime()) ? sourceTime : now;
  if (now.getTime() - t.getTime() > FRESH_MS) return null;
  return responseDueAt(t);
}

/** An hour past the target with nobody's answer, managers are told. */
export const ESCALATE_AFTER_MINUTES = 60;

/** Who is waiting, in the words of the list they open: "3 online leads and 1 message contact". */
export function waitingWords(list: { id: string }[], messageIds: ReadonlySet<string>): { one: string; many: string; link: string } {
  const chats = list.filter((l) => messageIds.has(l.id)).length;
  const leads = list.length - chats;
  const many = [
    leads ? `${leads} online ${leads === 1 ? 'lead' : 'leads'}` : '',
    chats ? `${chats} message ${chats === 1 ? 'contact' : 'contacts'}` : '',
  ].filter(Boolean).join(' and ');
  return { one: leads ? 'An online lead' : 'A message contact', many, link: leads ? '/online-sale?view=overdue' : '/online-sale?kind=message&view=overdue' };
}

// ─── the queue ────────────────────────────────────────────────────────────────────────────────

export type QueueView = 'unassigned' | 'mine' | 'due' | 'overdue' | 'all';
export const QUEUE_VIEWS: QueueView[] = ['unassigned', 'mine', 'due', 'overdue', 'all'];

/** Every online lead the queue shows: the operational ones (legacy records live on the import page). */
export const ONLINE_BASE: Prisma.CustomerLeadWhereInput = { leadType: 'online', dataScope: { not: 'legacy' } };

/** The same rule the customer list uses for "unassigned": no seller and no owner name. */
export const UNASSIGNED: Prisma.CustomerLeadWhereInput = { ownerIds: { isEmpty: true }, OR: [{ ownerName: null }, { ownerName: '' }] };

/**
 * Due = waiting for its first answer, or a follow-up date reached today. Overdue = the first
 * answer is past its target, or the follow-up date has passed. A closed lead is never due.
 */
export function viewWhere(view: QueueView, ctx: { employeeId: string | null; now: Date; endOfToday: Date }): Prisma.CustomerLeadWhereInput {
  // closed, ended or lost: one list with the customer service (review: 'closed' was missed)
  const open: Prisma.CustomerLeadWhereInput = { NOT: { status: { in: [...CLOSED_LEAD_STATES] } } };
  switch (view) {
    case 'unassigned': return UNASSIGNED;
    case 'mine': return { ownerIds: { has: ctx.employeeId ?? '__none__' } };
    case 'due': return { AND: [open, { OR: [
      { firstContactedAt: null, responseDueAt: { not: null } },
      { nextFollowUpAt: { lte: ctx.endOfToday } },
    ] }] };
    case 'overdue': return { AND: [open, { OR: [
      { firstContactedAt: null, responseDueAt: { lt: ctx.now } },
      { nextFollowUpAt: { lt: ctx.now } },
    ] }] };
    default: return {};
  }
}

// ─── logging a contact ────────────────────────────────────────────────────────────────────────

export const CONTACT_METHODS = ['call', 'line', 'whatsapp', 'email', 'sms', 'meeting', 'note'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];
export const CONTACT_LABEL: Record<ContactMethod, string> = {
  call: 'Phone call', line: 'LINE', whatsapp: 'WhatsApp', email: 'Email', sms: 'SMS', meeting: 'Meeting', note: 'Note',
};

export function cleanContact(input: { method?: unknown; note?: unknown; nextFollowUpAt?: unknown }, now: Date):
  { method: ContactMethod; note: string | null; nextFollowUpAt: Date | null | undefined } | { error: string } {
  const method = typeof input.method === 'string' && (CONTACT_METHODS as readonly string[]).includes(input.method) ? (input.method as ContactMethod) : null;
  if (!method) return { error: `How was the customer contacted? One of: ${CONTACT_METHODS.join(', ')}` };
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 2000) : null;
  if (method === 'note' && !note) return { error: 'A note needs its text' };
  let next: Date | null | undefined;
  if (input.nextFollowUpAt === undefined) next = undefined; // keep whatever follow-up is set
  else if (input.nextFollowUpAt === null || input.nextFollowUpAt === '') next = null; // no further follow-up
  else {
    const d = new Date(String(input.nextFollowUpAt));
    if (!Number.isFinite(d.getTime())) return { error: 'The next follow-up date is not a date' };
    if (d.getTime() < now.getTime() - 5 * 60_000) return { error: 'The next follow-up cannot be in the past' };
    next = d;
  }
  return { method, note, nextFollowUpAt: next };
}

// ─── the dashboard ────────────────────────────────────────────────────────────────────────────

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/**
 * First-response figures over the leads that HAD a target (they arrived after phase 1 went live;
 * the 7,863 imported in November never had one, so they are left out rather than counted as late).
 */
export function responseStats(rows: { responseDueAt: Date | null; firstContactedAt: Date | null; createdAt: Date; originalCreatedAt?: Date | null }[], now: Date) {
  const targeted = rows.filter((r) => r.responseDueAt);
  const answered = targeted.filter((r) => r.firstContactedAt);
  // from when the customer reached out — the same clock the target is set by
  const minutes = answered.map((r) => Math.max(0, Math.round((r.firstContactedAt!.getTime() - (r.originalCreatedAt ?? r.createdAt).getTime()) / 60_000)));
  const onTime = answered.filter((r) => r.firstContactedAt!.getTime() <= r.responseDueAt!.getTime()).length;
  const waitingLate = targeted.filter((r) => !r.firstContactedAt && r.responseDueAt!.getTime() < now.getTime()).length;
  // a lead still inside its hour is neither on time nor late yet: the share is over decided leads
  const decided = answered.length + waitingLate;
  return {
    withTarget: targeted.length,
    answered: answered.length,
    onTime,
    onTimePct: decided ? Math.round((onTime / decided) * 100) : null,
    medianMinutes: median(minutes),
    waitingLate,
  };
}
