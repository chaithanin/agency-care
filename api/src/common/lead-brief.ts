import type { Prisma, PrismaClient } from '@prisma/client';
import { MEETING_MODE_LABELS, PURPOSE_LABELS } from '../appointment/gallery.rules';
import { isClosedLeadStatus } from '../customer-lead/lead-status';
import { noteText } from '../deals/seller-report';
import { OWNER_MAP } from '../integrations/zoho/zoho-import.rules';
import { nextPlanOnCalendar } from '../office-visit/next-plan.rules';
import { RESPONDIO_SOURCE } from '../online-sale/online-queue.rules';
import { CONTACT_LABEL, type ContactMethod } from '../online-sale/online-sale.rules';
import { bangkokToday, BUSINESS_TIME_ZONE } from './day-range';
import { respondIoHidden } from './feature-flags';
import { MERGED_STAGE } from './report-status-stage';
import { officeVisitWritten, OFFICE_VISIT_WRITTEN_SELECT, withoutSystemTags } from './written-report';
import { WorkVisibilityService } from './work-visibility';
import { CustomerSightService, leadInSight, type Sight } from './customer-sight';

/**
 * What a manager asks about a new lead, in one answer per lead (2026-12-08: "show more information of
 * each lead: nationality, if we contacted him, time, report of what was discussed, the plan with the
 * date planned, the pipeline, if it is auto assigned or manual assigned, purpose of the customer").
 *
 * The answers are spread over ten tables. The rules that choose between them are the plain functions
 * at the top; `readLeadBriefs` at the bottom reads a whole list of leads at once, never one by one.
 *
 * NOTHING IS GUESSED. What the records do not say is `null` (or `not_recorded`), and the page prints
 * "Not recorded".
 */

type Text = string | null | undefined;
const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ─── contacted or not, and when ───────────────────────────────────────────────────────────────

export interface LeadContact {
  contacted: boolean; firstAt: string | null; lastAt: string | null;
  /** Who it was, when a record of that moment names them (2026-12-12); null when only a stamp says it. */
  firstBy?: string | null; lastBy?: string | null;
}

/**
 * The first and the last time somebody reached the customer: the two stamps the customer page and
 * Online Sale keep, and the records themselves - a lead whose call was matched later, or who came to
 * the office, has a record and no first stamp.
 */
export function contactOf(times: Array<Date | null | undefined>): LeadContact {
  const at = times.filter((d): d is Date => !!d && !Number.isNaN(d.getTime())).map((d) => d.getTime());
  if (!at.length) return { contacted: false, firstAt: null, lastAt: null };
  return { contacted: true, firstAt: new Date(Math.min(...at)).toISOString(), lastAt: new Date(Math.max(...at)).toISOString() };
}

/** A stamp and the record written with it are a moment apart (online-sale/last-contact.ts uses the same 2 minutes). */
const SAME_MOMENT_MS = 120_000;

/**
 * Who reached the customer at `at` (2026-12-12, "contacted ... and by whom"): the person on the record
 * of that moment, the nearest within two minutes. A stamp alone names nobody, so neither does this.
 */
export function contactBy(entries: Array<{ at: Date | null | undefined; by: string | null | undefined }>, at: string | null): string | null {
  if (!at) return null;
  const t = new Date(at).getTime();
  let best: { by: string; gap: number } | null = null;
  for (const e of entries) {
    if (!e.at || !e.by || Number.isNaN(e.at.getTime())) continue;
    const gap = Math.abs(e.at.getTime() - t);
    if (gap <= SAME_MOMENT_MS && (!best || gap < best.gap)) best = { by: e.by, gap };
  }
  return best?.by ?? null;
}

/** A call that was answered. One that rang out, or failed, reached nobody. */
export function callReached(c: { status?: Text; durationSec?: number | null; campaignCallStatus?: Text }): boolean {
  if (c.status !== 'completed' || c.durationSec === 0) return false;
  return !['no_answer', 'busy', 'invalid_number'].includes(String(c.campaignCallStatus ?? ''));
}

// ─── what was discussed ───────────────────────────────────────────────────────────────────────

/** One thing written about the customer: "Phone call", by Osman, on the 7th, and the words. */
export interface LeadTalk { at: string; how: string; by: string | null; text: string }

/** Entries one lead carries; `discussedTotal` is how many there are. */
export const LEAD_TALKS_MAX = 5;

/** A deal's follow-up as one thing discussed: the same words for a customer's brief and a deal's own notes. */
export function followUpTalk(
  f: { createdAt: Date; channel: string | null; note: string | null; byId: string | null }, who: (id?: string | null) => string | null,
): LeadTalk {
  return { at: iso(f.createdAt)!, how: f.channel ? `Follow-up, ${f.channel}` : 'Follow-up', by: who(f.byId), text: clean(f.note) };
}

/** A deal's hold note as one thing discussed (only a deal with `holdNoteAt` has one). */
export function holdTalk(
  d: { holdNoteAt: Date | null; holdNote: string | null; holdNoteById: string | null }, who: (id?: string | null) => string | null,
): LeadTalk {
  return { at: iso(d.holdNoteAt)!, how: 'On hold', by: who(d.holdNoteById), text: clean(d.holdNote) };
}

/** Newest first, empty ones dropped, and the same words saved in two places shown once. */
export function talksOf(talks: LeadTalk[]): LeadTalk[] {
  const seen = new Set<string>();
  return talks
    .filter((t) => t.text)
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter((t) => { const k = t.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

// ─── the next planned step ────────────────────────────────────────────────────────────────────

export type NextStepKind = 'task' | 'appointment' | 'visit' | 'deal_follow_up' | 'follow_up';
export interface LeadNextStep {
  kind: NextStepKind;
  /** The task, appointment, office visit or deal. Empty for a follow-up date kept on the customer. */
  id: string | null;
  /** yyyy-mm-dd, Bangkok. */
  date: string;
  /** HH:mm, when a time was set. */
  time: string | null;
  what: string;
  who: string | null;
  /** The day has passed and it is still open. */
  overdue: boolean;
  /** How many other open steps this lead has. */
  others: number;
}
export type StepInput = Omit<LeadNextStep, 'overdue' | 'others'>;

/** On the same day a task says more than the bare follow-up date it was made from. */
const STEP_ORDER: NextStepKind[] = ['task', 'appointment', 'visit', 'deal_follow_up', 'follow_up'];

/** The nearest step from today on; with nothing ahead, the latest one that was missed. */
export function nextStepOf(steps: StepInput[], today: string): LeadNextStep | null {
  if (!steps.length) return null;
  const rank = (s: StepInput) => STEP_ORDER.indexOf(s.kind);
  const ahead = steps.filter((s) => s.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || (a.time ?? '99').localeCompare(b.time ?? '99'));
  const late = steps.filter((s) => s.date < today).sort((a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b));
  const best = ahead[0] ?? late[0];
  return { ...best, overdue: best.date < today, others: steps.length - 1 };
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** A follow-up saved as a bare date is midnight, in UTC or in Bangkok: nobody chose that hour. */
export function stepClock(at: Date): string | null {
  const t = clock.format(at);
  return t === '00:00' || t === '07:00' ? null : t;
}

// ─── the pipeline ─────────────────────────────────────────────────────────────────────────────

export interface LeadDeal { id: string; bookingNo: string; stage: string; others: number }
export interface StageInfo { label: string; closed: boolean }
export interface DealRow { id: string; bookingNo: string; status: string; subStatus: string | null; createdAt: Date }

/** "Holding", not "Holding / Reservation", when the deal says which of the two it is. */
export function stageText(d: Pick<DealRow, 'status' | 'subStatus'>, stages: Map<string, StageInfo>): string {
  if (d.status === MERGED_STAGE && d.subStatus) return d.subStatus === 'holding' ? 'Holding' : 'Reservation';
  return stages.get(d.status)?.label ?? d.status.replace(/_/g, ' ');
}

/** The deal still being worked, the newest of them; a customer whose deals are all closed has the newest. */
export function dealOf(deals: DealRow[], stages: Map<string, StageInfo>): LeadDeal | null {
  if (!deals.length) return null;
  const closed = (d: DealRow) => (stages.get(d.status)?.closed ? 1 : 0);
  const [best] = [...deals].sort((a, b) => closed(a) - closed(b) || b.createdAt.getTime() - a.createdAt.getTime());
  return { id: best.id, bookingNo: best.bookingNo, stage: stageText(best, stages), others: deals.length - 1 };
}

// ─── automatic or by hand ─────────────────────────────────────────────────────────────────────

/**
 *   nobody        no seller yet
 *   automatic     the seller came with the lead from Zoho or respond.io, and no person has changed it
 *                 since; or the online-lead rules gave it (`rule`, 2026-12-10): on arrival (`by` null),
 *                 or in a proposal a manager applied (`by` that manager)
 *   by_person     somebody gave it to the seller (the customer page, or Assign in Online Sale)
 *   registration  a person registered the customer, with this seller; no later change is recorded
 *   not_recorded  it has a seller and nothing says how
 */
export type AssignedHow = 'nobody' | 'automatic' | 'by_person' | 'registration' | 'not_recorded';
export interface LeadAssigned {
  how: AssignedHow; by: string | null; at: string | null;
  /** The online-lead rule that gave it ("Russian-speaking"); only on a seller the rules gave. */
  rule?: string;
}

export function assignedOf(x: {
  owners: Array<{ name: string; code: string | null }>;
  /** A seller typed as text on an older lead. */
  ownerName?: Text;
  dataSource?: Text;
  /** The owner Zoho had on the record, kept by the import. */
  zohoOwner?: Text;
  /** The customer's `create` and `assign` entries of the audit log, oldest first. `rule`: the online-lead rule that gave it. */
  log: Array<{ action: string; at: Date; by: string | null; sales?: Text; rule?: Text }>;
}): LeadAssigned {
  const unknown: LeadAssigned = { how: 'not_recorded', by: null, at: null };
  if (!x.owners.length) return clean(x.ownerName) ? unknown : { how: 'nobody', by: null, at: null };
  const given = x.log.filter((l) => l.action === 'assign' && clean(l.sales)).pop();
  if (given) {
    // "Osman -> Nicky": the entry explains today's seller only if it ends at today's seller. An agency
    // upload and an office visit also set one, and write no entry.
    const last = (given.sales as string).split('→').pop() ?? '';
    const names = (v: string[]) => v.map((n) => n.trim().toLowerCase()).filter(Boolean).sort().join('|');
    if (names(last.split(',')) !== names(x.owners.flatMap((o) => o.name.split(',')))) return unknown;
    // the rules' own mark: automatic, whether on arrival (nobody's name) or applied by a manager
    const rule = clean(given.rule);
    return rule ? { how: 'automatic', by: given.by, at: iso(given.at), rule } : { how: 'by_person', by: given.by, at: iso(given.at) };
  }
  if (x.dataSource === 'zoho_import') {
    const code = OWNER_MAP[clean(x.zohoOwner)];
    return code && x.owners.some((o) => o.code === code) ? { how: 'automatic', by: 'Zoho', at: null } : unknown;
  }
  // the sync gives it to the person respond.io had assigned
  if (x.dataSource === RESPONDIO_SOURCE) return { how: 'automatic', by: respondIoHidden() ? null : 'respond.io', at: null };
  const made = x.log.find((l) => l.action === 'create' && l.by);
  return made ? { how: 'registration', by: made.by, at: iso(made.at) } : unknown;
}

/** An audit entry as `assignedOfLead` reads it. */
interface AssignAudit { action: string; userId: string | null; metadata: unknown; createdAt: Date }

/** `assignedOf` from the rows read for one lead: the brief and the customer list read it the same way. */
function assignedOfLead(
  l: { ownerIds: string[]; ownerName: string | null; dataSource: string | null },
  employee: Map<string, { name: string; code: string | null }>,
  zohoOwner: unknown,
  audit: AssignAudit[],
  who: (id?: string | null) => string | null,
): LeadAssigned {
  return assignedOf({
    owners: l.ownerIds.map((id) => employee.get(id)).filter((e): e is NonNullable<typeof e> => !!e),
    ownerName: l.ownerName, dataSource: l.dataSource, zohoOwner: clean(zohoOwner),
    log: audit.map((a) => ({
      action: a.action, at: a.createdAt, by: who(a.userId),
      sales: clean((a.metadata as Record<string, unknown> | null)?.sales), rule: clean((a.metadata as Record<string, unknown> | null)?.rule),
    })),
  });
}

// ─── why the customer came ────────────────────────────────────────────────────────────────────

/** Purchase Purpose on the customer form (web CustomerFormDialog). */
const PURCHASE_PURPOSE: Record<string, string> = {
  own_stay: 'Own stay', investment: 'Investment', rental_income: 'Rental income', resale: 'Resale', holiday_home: 'Holiday home', other: 'Other',
};

/** The purchase purpose on the customer, then what they came for at a visit or an appointment, then Zoho's buy or rent. */
export function purposeOf(x: { qualPurpose?: Text; tokens?: string[]; buyOrRent?: Text }): string | null {
  const own = clean(x.qualPurpose);
  const parts = [
    own && (PURCHASE_PURPOSE[own] ?? own.replace(/_/g, ' ')),
    ...(x.tokens ?? []).map((t) => PURPOSE_LABELS[t.trim()]),
    clean(x.buyOrRent),
  ].filter(Boolean) as string[];
  return parts.length ? [...new Set(parts)].join(', ') : null;
}

// ─── who may read it ──────────────────────────────────────────────────────────────────────────

/**
 * Who may read the notes of which lead: the shared sight (owner, 2026-12-10 — common/customer-sight.ts),
 * for a whole list. A manager reads every lead's; anyone else the customers they sell or close, the
 * team's only if they are the leader set on it, and the customers of the deals they are on. Everyone
 * still sees every new lead's NAME on the Dashboard; the notes are what is limited.
 *
 * This used to be its own copy of an older rule: every teammate read the team's notes, and Online
 * Sale read everybody's. Online Sale keeps the whole queue on the Online Leads page only, which
 * passes `READS_EVERYTHING` itself (online-sale/online-queue.service.ts).
 */
export interface LeadReader { everything: boolean; sight: Sight | null }
export const READS_EVERYTHING: LeadReader = { everything: true, sight: { all: true } };

export function mayReadLead(
  r: LeadReader,
  lead: { id: string; ownerIds?: string[] | null; closerIds?: string[] | null; teamId?: string | null; agencyId?: string | null },
  deals: Array<{ saleId?: string | null; closerId?: string | null; createdById?: string | null }> = [],
): boolean {
  if (r.everything) return true;
  if (!r.sight) return false;
  if (leadInSight(r.sight, lead)) return true;
  // the deals read with the brief: past the sight's own cap on deals, being on one still opens it
  const people = r.sight.all ? [] : r.sight.userIds;
  return deals.some((d) => [d.saleId, d.closerId, d.createdById].some((id) => !!id && people.includes(id)));
}

export async function leadReader(
  db: Pick<PrismaClient, 'employee' | 'team' | 'booking'>,
  user?: { id: string; role?: string | null; activeRole?: string | null; employeeId?: string | null; name?: string | null } | null,
): Promise<LeadReader> {
  if (!user) return { everything: false, sight: null };
  const sight = await new CustomerSightService(db as never, new WorkVisibilityService(db as never)).sightFor(user);
  return { everything: sight.all, sight };
}

// ─── the batch reader ─────────────────────────────────────────────────────────────────────────

export interface LeadBrief {
  nationality: string | null;
  purpose: string | null;
  assigned: LeadAssigned;
  /** True when the viewer may not open this customer: the four below are then empty, not "none". */
  restricted: boolean;
  contact: LeadContact | null;
  /** Newest first, at most LEAD_TALKS_MAX. */
  discussed: LeadTalk[];
  discussedTotal: number;
  next: LeadNextStep | null;
  deal: LeadDeal | null;
  /** The customer's appointments of yesterday and today, whatever became of them; oldest first. */
  appointments: LeadAppointment[];
}

/** An appointment of yesterday or today (owner, 2026-12-15: "today's and yesterday's appointments"). */
export interface LeadAppointment { id: string; date: string; time: string | null; status: string; what: string; who: string | null }

/** The day before a yyyy-mm-dd day. */
export const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Yesterday's and today's appointments, oldest first. */
export function appointmentsAround(
  appts: Array<{ id: string; apptDate: Date; startTime: Date | null; status: string; meetingMode?: string | null; sale?: { name: string } | null }>,
  today: string,
): LeadAppointment[] {
  const days = new Set([dayBefore(today), today]);
  return appts
    .map((a) => ({
      id: a.id, date: a.apptDate.toISOString().slice(0, 10), time: a.startTime ? clock.format(a.startTime) : null, status: a.status,
      what: appointmentWhat(a.meetingMode), who: a.sale?.name ?? null,
    }))
    .filter((a) => days.has(a.date))
    .sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`));
}

const appointmentWhat = (mode?: string | null) => `Appointment${mode ? `: ${(MEETING_MODE_LABELS as Record<string, string>)[mode] ?? mode}` : ''}`;

export type LeadBriefDb = Pick<PrismaClient,
  'customerLead' | 'customerRecord' | 'conversationLog' | 'officeVisit' | 'callHistory' | 'waMessage' | 'appointment'
  | 'task' | 'booking' | 'dealStage' | 'dealFollowUp' | 'auditLog' | 'employee' | 'user'>;

/** Leads asked for in one round of queries. */
const LEADS_PER_READ = 2000;
const OPEN_APPOINTMENT = ['pending', 'confirmed'];

const group = <T>(rows: T[], key: (r: T) => string | null | undefined) => {
  const out = new Map<string, T[]>();
  for (const r of rows) { const k = key(r); if (k) out.set(k, [...(out.get(k) ?? []), r]); }
  return out;
};
const names = (rows: Array<{ id: string; name: string }>) => new Map(rows.map((r) => [r.id, r.name]));

/**
 * The brief of every lead in `leadIds`, by lead id.
 *
 * `seenTasks` is `seenBy(prisma, user.id)` (task/task-private.rules.ts): a private task is nobody
 * else's next step. `reader` is `leadReader(prisma, user)`. `talks` is how many of what was discussed
 * each brief carries (LEAD_TALKS_MAX unless asked; one customer's every report on the Management
 * Dashboard asks for all of them).
 *
 * A failed query THROWS. A brief missing one of its sources would read "Not contacted" or "Not
 * recorded", which is a statement about the lead; the caller shows its error, or leaves the briefs out
 * and says so.
 */
export async function readLeadBriefs(
  db: LeadBriefDb, leadIds: string[],
  opts: { seenTasks: Prisma.TaskWhereInput; reader: LeadReader; today?: string; talks?: number },
): Promise<Map<string, LeadBrief>> {
  const out = new Map<string, LeadBrief>();
  const ids = [...new Set(leadIds)];
  for (let i = 0; i < ids.length; i += LEADS_PER_READ) {
    for (const [id, b] of await readChunk(db, ids.slice(i, i + LEADS_PER_READ), opts)) out.set(id, b);
  }
  return out;
}

async function readChunk(
  db: LeadBriefDb, ids: string[],
  { seenTasks, reader, today = bangkokToday(), talks: talksMax = LEAD_TALKS_MAX }: { seenTasks: Prisma.TaskWhereInput; reader: LeadReader; today?: string; talks?: number },
): Promise<Map<string, LeadBrief>> {
  const inLeads = { in: ids };
  const [leads, records, logs, visits, calls, replies, appts, deals, stages, audit] = await Promise.all([
    db.customerLead.findMany({
      where: { id: inLeads },
      select: {
        id: true, nationality: true, qualPurpose: true, status: true, ownerIds: true, closerIds: true, ownerName: true, teamId: true,
        agencyId: true, dataSource: true, note: true, createdAt: true, firstContactedAt: true, lastContactedAt: true, nextFollowUpAt: true,
      },
    }),
    db.customerRecord.findMany({
      where: { customerLeadId: inLeads, kind: { in: ['contact_log', 'conversation', 'note', 'zoho_owner', 'zoho_interest'] } },
      select: { customerLeadId: true, kind: true, data: true, createdById: true, createdAt: true },
    }),
    db.conversationLog.findMany({
      where: { customerLeadId: inLeads },
      select: { customerLeadId: true, topic: true, details: true, customerNeeds: true, result: true, nextAction: true, authorId: true, createdAt: true },
    }),
    db.officeVisit.findMany({
      where: { leadId: inLeads, deletedAt: null },
      select: {
        id: true, leadId: true, visitAt: true, purpose: true, saleId: true, createdById: true, nextVisitDate: true, nextPlanStatus: true,
        ...OFFICE_VISIT_WRITTEN_SELECT,
      },
    }),
    db.callHistory.findMany({
      where: { leadId: inLeads },
      select: { leadId: true, status: true, durationSec: true, campaignCallStatus: true, startedAt: true, createdAt: true, summary: true, followUp: true, employeeId: true },
    }),
    // what we answered; the customer writing to us is not us contacting them
    db.waMessage.findMany({
      where: { customerLeadId: inLeads, direction: 'out', OR: [{ status: null }, { status: { not: 'failed' } }] },
      select: { customerLeadId: true, sentAt: true, sentById: true },
    }),
    db.appointment.findMany({
      where: { leadId: inLeads, deletedAt: null },
      select: {
        id: true, leadId: true, apptDate: true, startTime: true, status: true, meetingMode: true, purposes: true, checkInAt: true,
        sale: { select: { name: true } },
        report: { select: { topics: true, result: true, nextAction: true, remarks: true, createdById: true, createdAt: true } },
      },
    }),
    db.booking.findMany({
      where: { leadId: inLeads, deletedAt: null },
      select: {
        id: true, leadId: true, bookingNo: true, status: true, subStatus: true, createdAt: true, nextFollowUpAt: true,
        saleId: true, closerId: true, createdById: true, holdNote: true, holdNoteAt: true, holdNoteById: true,
      },
    }),
    db.dealStage.findMany({ select: { key: true, label: true, isWon: true, isLost: true } }),
    db.auditLog.findMany({
      where: { entity: 'customer_lead', entityId: inLeads, action: { in: ['create', 'assign'] } },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true, action: true, userId: true, metadata: true, createdAt: true },
    }),
  ]);
  const dealIds = deals.map((d) => d.id);
  const [tasks, followUps] = await Promise.all([
    db.task.findMany({
      where: {
        AND: [seenTasks, { OR: [{ customerLeadId: inLeads }, ...(dealIds.length ? [{ dealId: { in: dealIds } }] : [])] }],
        status: { notIn: ['done', 'cancelled'] }, dueDate: { not: null },
      },
      select: { id: true, title: true, dueDate: true, dueTime: true, customerLeadId: true, dealId: true, assignedTo: { select: { name: true } } },
    }),
    dealIds.length ? db.dealFollowUp.findMany({
      where: { bookingId: { in: dealIds } }, select: { bookingId: true, channel: true, note: true, byId: true, createdAt: true },
    }) : [],
  ]);

  const employeeIds = [...new Set([...leads.flatMap((l) => l.ownerIds), ...calls.map((c) => c.employeeId)].filter(Boolean))] as string[];
  const userIds = [...new Set([
    ...records.map((r) => r.createdById), ...logs.map((l) => l.authorId), ...visits.map((v) => v.saleId ?? v.createdById),
    ...appts.map((a) => a.report?.createdById), ...followUps.map((f) => f.byId), ...audit.map((a) => a.userId), ...replies.map((w) => w.sentById),
    ...deals.flatMap((d) => [d.holdNoteById, d.saleId]),
  ].filter(Boolean))] as string[];
  const [employees, users] = await Promise.all([
    employeeIds.length ? db.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true, code: true } }) : [],
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
  ]);
  const employee = new Map(employees.map((e) => [e.id, e]));
  const user = names(users);
  const who = (id?: string | null) => (id ? user.get(id) ?? null : null);
  const stage = new Map(stages.map((s) => [s.key, { label: s.label, closed: s.isWon || s.isLost }]));
  const leadOfDeal = new Map(deals.map((d) => [d.id, d.leadId as string]));
  const by = {
    records: group(records, (r) => r.customerLeadId), logs: group(logs, (l) => l.customerLeadId), visits: group(visits, (v) => v.leadId),
    calls: group(calls, (c) => c.leadId), replies: group(replies, (w) => w.customerLeadId), appts: group(appts, (a) => a.leadId),
    deals: group(deals, (d) => d.leadId), audit: group(audit, (a) => a.entityId),
    // a deal's task belongs to the deal's customer
    tasks: group(tasks, (t) => t.customerLeadId ?? leadOfDeal.get(t.dealId ?? '')),
    followUps: group(followUps, (f) => leadOfDeal.get(f.bookingId)),
  };

  const out = new Map<string, LeadBrief>();
  for (const l of leads) {
    const of = <K extends keyof typeof by>(k: K) => (by[k].get(l.id) ?? []) as NonNullable<ReturnType<(typeof by)[K]['get']>>;
    const data = (kind: string) => of('records').filter((r) => r.kind === kind).map((r) => ({ r, d: (r.data ?? {}) as Record<string, unknown> }));
    const contactLog = data('contact_log');
    const reached = of('calls').filter(callReached);

    const brief: LeadBrief = {
      nationality: clean(l.nationality) || null,
      purpose: purposeOf({
        qualPurpose: l.qualPurpose,
        tokens: [...of('visits').flatMap((v) => String(v.purpose ?? '').split(',')), ...of('appts').flatMap((a) => a.purposes)],
        buyOrRent: clean(data('zoho_interest')[0]?.d.buyOrRent),
      }),
      assigned: assignedOfLead(l, employee, data('zoho_owner')[0]?.d.name, of('audit'), who),
      restricted: true, contact: null, discussed: [], discussedTotal: 0, next: null, deal: null, appointments: [],
    };
    out.set(l.id, brief);
    if (!mayReadLead(reader, l, of('deals'))) continue;

    brief.restricted = false;
    // every record that says somebody reached the customer, with the person when it names one
    const reaches: Array<{ at: Date | null; by: string | null }> = [
      ...contactLog.filter((c) => c.d.method !== 'note').map((c) => ({ at: c.r.createdAt, by: who(c.r.createdById) })),
      ...of('logs').map((c) => ({ at: c.createdAt, by: who(c.authorId) })),
      ...of('visits').filter((v) => v.visitAt.getTime() <= Date.now()).map((v) => ({ at: v.visitAt, by: who(v.saleId ?? v.createdById) })), // one booked for later reached nobody yet
      ...reached.map((c) => ({ at: c.startedAt ?? c.createdAt, by: employee.get(c.employeeId ?? '')?.name ?? null })),
      ...of('replies').map((w) => ({ at: w.sentAt, by: who(w.sentById) })),
      ...of('appts').map((a) => ({ at: a.checkInAt, by: a.sale?.name ?? null })),
    ];
    const contact = contactOf([l.firstContactedAt, l.lastContactedAt, ...reaches.map((r) => r.at)]);
    brief.contact = contact.contacted
      ? { ...contact, firstBy: contactBy(reaches, contact.firstAt), lastBy: contactBy(reaches, contact.lastAt) }
      : contact;
    const talks = talksOf([
      ...contactLog.map((c) => ({ at: iso(c.r.createdAt)!, how: CONTACT_LABEL[c.d.method as ContactMethod] ?? 'Contact', by: who(c.r.createdById), text: clean(c.d.note) })),
      ...[...data('conversation'), ...data('note')].map((c) => ({ at: iso(c.r.createdAt)!, how: clean(c.d.conversationType) || 'Note', by: who(c.r.createdById), text: noteText(c.d) })),
      ...of('logs').map((c) => ({
        at: iso(c.createdAt)!, how: 'Conversation', by: who(c.authorId),
        text: [c.topic, c.details, c.customerNeeds, c.result, c.nextAction].map(withoutSystemTags).filter(Boolean).join(' · '),
      })),
      ...of('visits').map((v) => ({ at: iso(v.visitAt)!, how: 'Office visit', by: who(v.saleId ?? v.createdById), text: officeVisitWritten(v) ?? '' })),
      ...of('calls').map((c) => ({
        at: iso(c.startedAt ?? c.createdAt)!, how: 'Phone call', by: employee.get(c.employeeId ?? '')?.name ?? null,
        text: [clean(c.summary), clean(c.followUp) && `Follow-up: ${clean(c.followUp)}`].filter(Boolean).join('\n'),
      })),
      ...of('appts').filter((a) => a.report).map((a) => ({
        at: iso(a.report!.createdAt)!, how: 'Meeting', by: who(a.report!.createdById),
        text: [a.report!.topics, a.report!.result, a.report!.nextAction, a.report!.remarks].map(clean).filter(Boolean).join(' · '),
      })),
      ...of('followUps').map((f) => followUpTalk(f, who)),
      ...of('deals').filter((d) => d.holdNoteAt).map((d) => holdTalk(d, who)),
      { at: iso(l.createdAt)!, how: 'Registration', by: null, text: clean(l.note) },
    ]);
    brief.discussed = talks.slice(0, talksMax);
    brief.discussedTotal = talks.length;
    brief.deal = dealOf(of('deals'), stage);
    brief.appointments = appointmentsAround(of('appts'), today);

    const followUp = (kind: NextStepKind, id: string | null, at: Date, what: string, person: string | null): StepInput =>
      ({ kind, id, date: bangkokToday(at), time: stepClock(at), what, who: person });
    const seller = l.ownerIds.map((id) => employee.get(id)?.name).filter(Boolean).join(', ') || null;
    brief.next = nextStepOf([
      ...of('tasks').map((t) => ({ kind: 'task' as const, id: t.id, date: t.dueDate!.toISOString().slice(0, 10), time: t.dueTime, what: t.title, who: t.assignedTo?.name ?? null })),
      ...of('appts').filter((a) => OPEN_APPOINTMENT.includes(a.status)).map((a) => ({
        kind: 'appointment' as const, id: a.id, date: a.apptDate.toISOString().slice(0, 10), time: clock.format(a.startTime),
        what: appointmentWhat(a.meetingMode), who: a.sale?.name ?? null,
      })),
      ...of('visits').filter((v) => v.nextVisitDate && nextPlanOnCalendar(v) && v.nextPlanStatus !== 'done').map((v) => ({
        kind: 'visit' as const, id: v.id, date: v.nextVisitDate!.toISOString().slice(0, 10), time: null, what: clean(v.nextAction) || 'Next plan of the office visit', who: who(v.saleId),
      })),
      ...of('deals').filter((d) => d.nextFollowUpAt && !stage.get(d.status)?.closed)
        .map((d) => followUp('deal_follow_up', d.id, d.nextFollowUpAt!, 'Follow up the deal', who(d.saleId))),
      ...(l.nextFollowUpAt && !isClosedLeadStatus(l.status) ? [followUp('follow_up', null, l.nextFollowUpAt, 'Follow up the customer', seller)] : []),
    ], today);
  }
  return out;
}

// ─── how each seller was given, for a list ────────────────────────────────────────────────────

export type LeadAssignedDb = Pick<PrismaClient, 'customerRecord' | 'auditLog' | 'employee' | 'user'>;

/**
 * How the seller of each lead was given, for one page of the customer list (2026-12-12, Lead
 * Registration: "auto or manual assignment"). The same rule as the brief's `assigned`, read in four
 * questions for the whole page, never one per row. A failed read THROWS, as `readLeadBriefs` does: the
 * caller leaves the answers out rather than print a wrong one.
 */
export async function readAssigned(
  db: LeadAssignedDb,
  leads: Array<{ id: string; ownerIds?: string[] | null; ownerName?: string | null; dataSource?: string | null }>,
): Promise<Map<string, LeadAssigned>> {
  const out = new Map<string, LeadAssigned>();
  if (!leads.length) return out;
  const ids = [...new Set(leads.map((l) => l.id))];
  const employeeIds = [...new Set(leads.flatMap((l) => l.ownerIds ?? []))];
  const [audit, zohoOwners, employees] = await Promise.all([
    db.auditLog.findMany({
      where: { entity: 'customer_lead', entityId: { in: ids }, action: { in: ['create', 'assign'] } },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true, action: true, userId: true, metadata: true, createdAt: true },
    }),
    db.customerRecord.findMany({ where: { customerLeadId: { in: ids }, kind: 'zoho_owner' }, select: { customerLeadId: true, data: true } }),
    employeeIds.length ? db.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true, code: true } }) : [],
  ]);
  const userIds = [...new Set(audit.map((a) => a.userId).filter(Boolean))] as string[];
  const user = names(userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : []);
  const who = (id?: string | null) => (id ? user.get(id) ?? null : null);
  const employee = new Map(employees.map((e) => [e.id, e]));
  const auditOf = group(audit, (a) => a.entityId);
  const zohoOwnerOf = new Map<string, unknown>();
  for (const r of zohoOwners) {
    if (!zohoOwnerOf.has(r.customerLeadId)) zohoOwnerOf.set(r.customerLeadId, ((r.data ?? {}) as Record<string, unknown>).name);
  }
  for (const l of leads) {
    out.set(l.id, assignedOfLead(
      { ownerIds: l.ownerIds ?? [], ownerName: l.ownerName ?? null, dataSource: l.dataSource ?? null },
      employee, zohoOwnerOf.get(l.id), auditOf.get(l.id) ?? [], who,
    ));
  }
  return out;
}

// ─── a deal with no customer: what was written on the deal itself ──────────────────────────────────

/** What was written on one deal, newest first, and how many entries there are. */
export interface DealTalks { discussed: LeadTalk[]; discussedTotal: number }

/** How the deal's own note is labelled: it has no date of its own, so it stands on the day the deal was made. */
export const DEAL_NOTE_HOW = 'Note on the deal';

/**
 * What was written on each deal in `dealIds` that has NO customer at all (owner, 2026-12-30, the Units
 * sold box: a won deal with nobody linked showed no report although its notes said what was agreed):
 * its note, its hold note and its follow-ups, worded as in a customer's brief.
 *
 * A deal that names a customer is left out on purpose, whether or not the reader may see that
 * customer: its reports are the customer's (readLeadBriefs), and a customer outside the reader's sight
 * must not leak through the deal. A deleted deal is left out too, and so is one outside `where` (the
 * reader's deal sight, common/sight-ids.ts `dealSightWhere`; null = no limit). A failed query THROWS,
 * as readLeadBriefs does.
 */
export async function readDealTalks(
  db: Pick<PrismaClient, 'booking' | 'dealFollowUp' | 'user'>, dealIds: string[],
  opts: { talks?: number; where?: Prisma.BookingWhereInput | null } = {},
): Promise<Map<string, DealTalks>> {
  const out = new Map<string, DealTalks>();
  const ids = [...new Set(dealIds.filter(Boolean))];
  if (!ids.length) return out;
  const deals = await db.booking.findMany({
    where: { AND: [{ id: { in: ids }, leadId: null, deletedAt: null }, ...(opts.where ? [opts.where] : [])] },
    select: { id: true, note: true, createdAt: true, createdById: true, holdNote: true, holdNoteAt: true, holdNoteById: true },
  });
  if (!deals.length) return out;
  const followUps = await db.dealFollowUp.findMany({
    where: { bookingId: { in: deals.map((d) => d.id) } }, select: { bookingId: true, channel: true, note: true, byId: true, createdAt: true },
  });
  const userIds = [...new Set([...deals.flatMap((d) => [d.createdById, d.holdNoteById]), ...followUps.map((f) => f.byId)].filter(Boolean))] as string[];
  const users = userIds.length ? names(await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })) : new Map<string, string>();
  const who = (id?: string | null) => (id ? users.get(id) ?? null : null);
  const ups = group(followUps, (f) => f.bookingId);
  const max = opts.talks ?? LEAD_TALKS_MAX;
  for (const d of deals) {
    const talks = talksOf([
      ...(ups.get(d.id) ?? []).map((f) => followUpTalk(f, who)),
      ...(d.holdNoteAt ? [holdTalk(d, who)] : []),
      { at: iso(d.createdAt)!, how: DEAL_NOTE_HOW, by: who(d.createdById), text: clean(d.note) },
    ]);
    if (talks.length) out.set(d.id, { discussed: talks.slice(0, max), discussedTotal: talks.length });
  }
  return out;
}
