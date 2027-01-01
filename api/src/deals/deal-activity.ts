import { Prisma, type Booking } from '@prisma/client';
import { ReadTally } from '../common/partial-read';
import { officeVisitWritten } from '../common/written-report';
import type { PrismaService } from '../prisma/prisma.service';
import { holdingSideOf } from './holding-bucket.rules';
import { noteText } from './seller-report';
import { photoUrls } from '../home/feed.rules';
import { taskReportText } from '../management/task-board.rules';
import { completionOf } from '../task/task-completion.rules';
import { ActivityEntry, Names, boxes, dealLate, describeDealEvent, foldBareEdits, followUpTitle, plainKey } from './deal-activity.rules';

/** Rows of one source. A history longer than this says so on the page. */
const READ_MAX = 300;

const RECORD_LABEL: Record<string, string> = {
  contact: 'Contact', task: 'Customer task', event: 'Appointment', quotation: 'Quotation', file: 'Document', case: 'Case', photo: 'Photo', contract: 'Contract',
};

export type DealRow = Pick<Booking, 'id' | 'leadId' | 'holdNote' | 'holdNoteAt' | 'holdNoteById' | 'nextFollowUpAt' | 'expireDate' | 'soldAt' | 'status' | 'subStatus' | 'unitIds' | 'saleId' | 'projectName' | 'unit'>;

/**
 * Whose history is read: deals by id, customers by id, and - for the board's calendar
 * (deal-calendar.service.ts) - only what happened between two instants. `take` is per source.
 */
export interface ActivityScope { dealIds: string[]; leadIds: string[]; within?: { gte: Date; lt: Date }; take: number }

/** A read that fails on its own: named in `missing`, with an empty list in its place. */
export type ActivityRead = <T>(label: string, run: () => Promise<T[]>) => Promise<T[]>;

/** A tally and the read that reports to it. */
export function activityReads(): { tally: ReadTally; read: ActivityRead } {
  const tally = new ReadTally(undefined, 'deal activity');
  // inside a promise, so that a table this client does not have is a failed read and not a failed page
  const read: ActivityRead = <T>(label: string, run: () => Promise<T[]>): Promise<T[]> => tally.of(label, Promise.resolve().then(run), [] as T[]);
  return { tally, read };
}

/**
 * The rows a deal's history is made of: the visits on the deal or its customer, the deal's changes and
 * follow-ups, and the customer's reassignments, notes, conversations and calls.
 */
export async function readActivityRows(prisma: PrismaService, read: ActivityRead, s: ActivityScope) {
  const leads = s.leadIds.length ? { in: s.leadIds } : null;
  const at = s.within ? { createdAt: s.within } : {};
  const [visits, logs, reassigns, followUps, records, talks, calls] = await Promise.all([
    read('office visits', () => prisma.officeVisit.findMany({
      where: { deletedAt: null, OR: [{ bookingId: { in: s.dealIds } }, ...(leads ? [{ leadId: leads }] : [])], ...(s.within ? { visitAt: s.within } : {}) },
      orderBy: { visitAt: 'desc' }, take: s.take,
      select: {
        id: true, bookingId: true, leadId: true, visitNo: true, visitAt: true, note: true, result: true, feedback: true, problemHelp: true, nextAction: true, nextVisitDate: true,
        discussionTopics: true, createdById: true, saleId: true, photos: true,
      },
    })),
    read('changes', () => prisma.auditLog.findMany({ where: { entity: 'deal', entityId: { in: s.dealIds }, ...at }, orderBy: { createdAt: 'desc' }, take: s.take })),
    read('assignments', async () => (leads ? prisma.auditLog.findMany({ where: { entity: 'customer_lead', entityId: leads, action: 'assign', ...at }, orderBy: { createdAt: 'desc' }, take: s.take }) : [])),
    read('follow-ups', () => prisma.dealFollowUp.findMany({ where: { bookingId: { in: s.dealIds }, ...at }, orderBy: { createdAt: 'desc' }, take: s.take })),
    read('customer notes', async () => (leads ? prisma.customerRecord.findMany({ where: { customerLeadId: leads, ...at }, orderBy: { createdAt: 'desc' }, take: s.take }) : [])),
    read('conversations', async () => (leads ? prisma.conversationLog.findMany({ where: { customerLeadId: leads, ...at }, orderBy: { createdAt: 'desc' }, take: s.take }) : [])),
    read('calls', async () => (leads ? prisma.callHistory.findMany({
      where: {
        leadId: leads, OR: [{ summary: { not: null } }, { followUp: { not: null } }],
        // a call is dated by when it started, as in the history; one that never started by when it was logged
        ...(s.within ? { AND: [{ OR: [{ startedAt: s.within }, { startedAt: null, createdAt: s.within }] }] } : {}),
      },
      orderBy: { createdAt: 'desc' }, take: s.take,
      select: { id: true, leadId: true, direction: true, startedAt: true, createdAt: true, durationSec: true, summary: true, followUp: true, employeeId: true, createdById: true },
    }) : [])),
  ]);
  return { visits, logs, reassigns, followUps, records, talks, calls };
}
export type ActivityRows = Awaited<ReturnType<typeof readActivityRows>>;

/** One of the sources was read up to its limit: there is more than is shown. */
export const activityCut = (rows: ActivityRows, take: number) =>
  [rows.visits, rows.logs, rows.reassigns, rows.followUps, rows.records, rows.talks, rows.calls].some((r) => r.length >= take);

/**
 * Everything those rows name, read once for all of them: people, agencies, customers, units, the titles
 * of the tasks this person may see, and the stages. `deals` are the deals the rows belong to (their hold
 * notes name a writer); `alsoUnits` are units to name besides those in the changes.
 */
export async function activityContext(
  prisma: PrismaService, read: ActivityRead, rows: ActivityRows, deals: Pick<DealRow, 'holdNoteById'>[], seenTasks: Prisma.TaskWhereInput, alsoUnits: string[] = [],
) {
  const { visits, logs, reassigns, followUps, records, talks, calls } = rows;
  // ── the ids those rows name ──
  const values = (key: string) => logs.flatMap((l) => {
    const m = (l.metadata ?? {}) as { before?: Record<string, unknown>; after?: Record<string, unknown> };
    return [m.before?.[key], m.after?.[key]].flat().filter((v): v is string => typeof v === 'string' && !!v);
  });
  const uniq = (ids: (string | null | undefined)[]) => [...new Set(ids.filter(Boolean) as string[])];
  const taskIds = uniq(logs.map((l) => (l.metadata as { taskId?: string } | null)?.taskId));
  const callers = uniq(calls.map((c) => c.employeeId));
  const writers = uniq([
    ...logs.map((l) => l.userId), ...reassigns.map((l) => l.userId), ...followUps.map((f) => f.byId), ...records.map((r) => r.createdById), ...talks.map((t) => t.authorId),
    ...calls.map((c) => c.createdById), ...visits.flatMap((v) => [v.saleId, v.createdById]), ...deals.map((d) => d.holdNoteById), ...values('saleId'), ...values('closerId'),
  ]);
  const [users, employees, agencies, leads, units, tasks, stages] = await Promise.all([
    read('names', async () => (writers.length ? prisma.user.findMany({ where: { id: { in: writers } }, select: { id: true, name: true, photoUrl: true } }) : [])),
    read('names', async () => (callers.length ? prisma.employee.findMany({ where: { id: { in: callers } }, select: { id: true, userId: true, name: true, photoUrl: true, user: { select: { photoUrl: true } } } }) : [])),
    read('agencies', async () => (values('agencyId').length ? prisma.agency.findMany({ where: { id: { in: uniq(values('agencyId')) } }, select: { id: true, name: true } }) : [])),
    read('customers', async () => (values('leadId').length ? prisma.customerLead.findMany({ where: { id: { in: uniq(values('leadId')) } }, select: { id: true, name: true } }) : [])),
    read('units', async () => {
      const ids = uniq([...values('unitIds'), ...alsoUnits]);
      return ids.length ? prisma.unit.findMany({ where: { id: { in: ids } }, select: { id: true, project: true, room: true } }) : [];
    }),
    read('tasks', async () => (taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds }, AND: [seenTasks] }, select: { id: true, title: true } }) : [])),
    read('stages', () => prisma.dealStage.findMany({ select: { key: true, label: true } })),
  ]);
  const user = new Map(users.map((u) => [u.id, u]));
  const caller = new Map(employees.map((e) => [e.id, { id: e.userId, name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null }]));
  const label = new Map(stages.map((s) => [s.key, s.label]));
  const nameIn = (rows: { id: string; name: string }[]) => { const m = new Map(rows.map((r) => [r.id, r.name])); return (id: string) => m.get(id) ?? null; };
  const room = new Map(units.map((u) => [u.id, `${u.project} ${u.room}`.trim()]));
  const title = new Map(tasks.map((t) => [t.id, t.title]));
  const names: Names = {
    stage: (k) => label.get(k) ?? plainKey(k), user: (id) => user.get(id)?.name ?? null, agency: nameIn(agencies), lead: nameIn(leads),
    unit: (id) => room.get(id) ?? null, task: (id) => title.get(id) ?? null,
  };
  const by = (id: string | null | undefined) => {
    const u = id ? user.get(id) : undefined;
    return { byId: u?.id ?? null, byName: u?.name ?? (id ? 'Former staff member' : null), byPhoto: u?.photoUrl ?? null };
  };
  return { names, by, caller, room };
}
export type ActivityContext = Awaited<ReturnType<typeof activityContext>>;

/**
 * One deal's history from the rows given for it, in words, not yet folded. The deal dialog gives it
 * every row of the deal and its customer; the board's calendar gives each deal its share of a month.
 */
export function activityEntries(d: DealRow, rows: ActivityRows, ctx: ActivityContext): ActivityEntry[] {
  const { visits, logs, reassigns, followUps, records, talks, calls } = rows;
  const { names, by, caller } = ctx;
  const report = (id: string, heading: string, text: string | null, at: Date, who: ReturnType<typeof by>): ActivityEntry[] =>
    (text ? [{ id, type: 'report', title: heading, lines: [], text, at, ...who }] : []);

  return [
    ...visits.flatMap((v): ActivityEntry[] => {
      const heading = `Office visit${v.visitNo ? ` ${v.visitNo}` : ''}`;
      const who = by(v.saleId ?? v.createdById);
      const written = report(
        `visit-${v.id}`, heading,
        boxes([
          ['', officeVisitWritten(v)], ['Problem / help needed', v.problemHelp], ['Talked about', v.discussionTopics],
          ['Next visit', v.nextVisitDate ? v.nextVisitDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }) : null],
        ]), v.visitAt, who,
      );
      // the meeting's photos with its report; a visit with photos and nothing written is still shown
      const photos = photoUrls(v.photos, 6);
      if (!photos.length) return written;
      if (written.length) return [{ ...written[0], photos }];
      return [{ id: `visit-${v.id}`, type: 'record', title: `${heading}: photos`, lines: [], text: null, at: v.visitAt, ...who, photos }];
    }),
    ...followUps.flatMap((f) => report(`follow-${f.id}`, followUpTitle(f), f.note.trim(), f.createdAt, by(f.byId))),
    ...(d.holdNote && d.holdNoteAt ? report('hold-note', 'Why it is still on hold', d.holdNote.trim(), d.holdNoteAt, by(d.holdNoteById)) : []),
    ...talks.flatMap((t) => report(
      `talk-${t.id}`, 'Conversation',
      boxes([['Topic', t.topic], ['', t.details], ['Needs', t.customerNeeds], ['Result', t.result], ['Next action', t.nextAction]]), t.createdAt, by(t.authorId),
    )),
    ...calls.flatMap((c) => report(
      `call-${c.id}`, `${c.direction === 'inbound' ? 'Call in' : 'Call out'}${c.durationSec ? `, ${Math.max(1, Math.round(c.durationSec / 60))} min` : ''}`,
      boxes([['', c.summary], ['Follow up', c.followUp]]), c.startedAt ?? c.createdAt,
      c.employeeId && caller.has(c.employeeId) ? { byId: caller.get(c.employeeId)!.id, byName: caller.get(c.employeeId)!.name, byPhoto: caller.get(c.employeeId)!.photoUrl } : by(c.createdById),
    )),
    ...records.flatMap((r): ActivityEntry[] => {
      const data = (r.data ?? {}) as Record<string, unknown>;
      const who = data.imported === true && !r.createdById ? { byId: null, byName: 'Imported note', byPhoto: null } : by(r.createdById);
      if (r.kind === 'conversation' || r.kind === 'note') {
        const written = report(`record-${r.id}`, 'Note on the customer', noteText(data) || null, r.createdAt, who);
        if (written.length) return written;
      }
      const kind = RECORD_LABEL[r.kind] ?? plainKey(r.kind);
      // A photo is shown, not named: its file name ('Mr.Dylan-FL-...jpg') told nobody anything.
      if (r.kind === 'photo') {
        const caption = [data.caption, data.note].find((x) => typeof x === 'string' && x.trim()) as string | undefined;
        return [{ id: `record-${r.id}`, type: 'record', title: caption ? `Photo: ${caption.trim().slice(0, 300)}` : 'Photo added', lines: [], text: null, at: r.createdAt, ...who, photoRecordId: r.id }];
      }
      const what = [data.title, data.subject, data.name, data.note, data.detail, data.message].find((x) => typeof x === 'string' && x.trim()) as string | undefined;
      return [{ id: `record-${r.id}`, type: 'record', title: what ? `${kind}: ${what.trim().slice(0, 300)}` : `${kind} added`, lines: [], text: null, at: r.createdAt, ...who }];
    }),
    ...logs.flatMap((l): ActivityEntry[] => {
      const m = (l.metadata ?? {}) as { action?: string; changes?: string[] };
      // the note on the hold is above, in full, from the deal itself
      if (m.action === 'hold' && m.changes?.length === 1 && m.changes[0] === 'holdNote' && d.holdNoteAt && Math.abs(l.createdAt.getTime() - d.holdNoteAt.getTime()) < 60_000) return [];
      const said = describeDealEvent(l.action, l.metadata, names);
      return said ? [{ id: l.id, ...said, text: null, at: l.createdAt, ...by(l.userId) }] : [];
    }),
    ...reassigns.map((l): ActivityEntry => {
      const m = (l.metadata ?? {}) as { sales?: string; closer?: string };
      return {
        id: `assign-${l.id}`, type: 'change', title: 'Changed who looks after this customer',
        lines: [m.sales ? `Sales: ${m.sales}` : '', m.closer ? `Closer: ${m.closer}` : ''].filter(Boolean), text: null, at: l.createdAt, ...by(l.userId),
      };
    }),
  ];
}

/**
 * Everything that happened on a deal, for the top of its dialog: what the sellers wrote - on the
 * customer's office visits and calls, in notes and conversations, in the follow-ups on the deal - and
 * every move and change, in words (deal-activity.rules.ts).
 *
 * It adds nobody to the people who see these. The caller has checked that this person may open the
 * deal; the visits, the notes and the calls of its customer are already on the deal, its card or its
 * Holding panel for them. `seenTasks` keeps the title of a private task from those who may not see it.
 *
 * One source that cannot be read leaves the others standing, and is named in `missing`: a history with
 * a hole in it must not look like a quiet deal.
 */
export async function loadDealActivity(
  prisma: PrismaService, d: DealRow, seenTasks: Prisma.TaskWhereInput, stage: { isWon?: boolean; isLost?: boolean } | null, now = new Date(),
) {
  const { tally, read } = activityReads();
  const scope = { dealIds: [d.id], leadIds: d.leadId ? [d.leadId] : [], take: READ_MAX };
  const [rows, written] = await Promise.all([readActivityRows(prisma, read, scope), readWritten(prisma, read, scope, seenTasks)]);
  const ctx = await activityContext(prisma, read, rows, [d], seenTasks, d.unitIds ?? []);
  const history = foldBareEdits([...activityEntries(d, rows, ctx), ...written.entries]);
  return {
    entries: history,
    reports: history.filter((e) => e.type === 'report').length,
    /** One of the sources was read up to its limit: there is more than is shown. */
    cut: activityCut(rows, READ_MAX) || written.cut,
    missing: tally.missing,
    late: dealLate({ ...d, onHold: !!holdingSideOf(d.status, d.subStatus), closed: !!stage?.isWon || !!stage?.isLost }, now),
    /** The units of the deal by name, for its key facts. */
    units: (d.unitIds ?? []).flatMap((id) => ctx.room.get(id) ?? []),
  };
}

// ── What else the sellers wrote ─────────────────────────────────────────────

/** A written entry, and the deal it belongs to: null for the customer's own. */
export type WrittenEntry = ActivityEntry & { dealId: string | null };

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * What else the sellers wrote about a deal and its customer, beside the visits, follow-ups, notes,
 * conversations and calls of `readActivityRows` (owner, 2026-12-30, the history of a unit sold on the
 * Agency Report, "0 activities": "Please show also seller reports here we need to see clear data and
 * information"):
 *
 *   - the deal's own note, as it was keyed in when the deal was made
 *   - the report handed in when a task on the deal or its customer was done, and the Management
 *     flow's work report on it, with its photos (a task private to others is not read: `seenTasks`)
 *   - the meeting report of the customer's appointments
 *   - the note the customer was registered with
 *
 * Each says what it is, what was written, who wrote it and when. The deal dialog and the Agency
 * Report's history both show them, so the two tell the same story. The board's calendar does not.
 * A source that cannot be read is named in `missing` by `read`, as the others are.
 */
export async function readWritten(
  prisma: PrismaService, read: ActivityRead, s: Pick<ActivityScope, 'dealIds' | 'leadIds' | 'take'>, seenTasks: Prisma.TaskWhereInput,
): Promise<{ entries: WrittenEntry[]; cut: boolean }> {
  const leads = s.leadIds.length ? { in: s.leadIds } : null;
  const onTasks = [...(s.dealIds.length ? [{ dealId: { in: s.dealIds } }] : []), ...(leads ? [{ customerLeadId: leads }] : [])];
  const [deals, tasks, meetings, registered] = await Promise.all([
    read('deal notes', async () => (s.dealIds.length ? prisma.booking.findMany({
      where: { id: { in: s.dealIds } }, select: { id: true, note: true, createdAt: true, createdById: true },
    }) : [])),
    read('task reports', async () => (onTasks.length ? prisma.task.findMany({
      where: { AND: [seenTasks, { OR: onTasks }], report: { not: Prisma.DbNull } },
      orderBy: { updatedAt: 'desc' }, take: s.take,
      select: {
        id: true, title: true, dealId: true, customerLeadId: true, report: true, submittedAt: true, doneAt: true, updatedAt: true,
        assignedTo: { select: { userId: true, name: true } },
      },
    }) : [])),
    read('meeting reports', async () => (leads ? prisma.appointment.findMany({
      where: { leadId: leads, deletedAt: null, report: { isNot: null } }, orderBy: { apptDate: 'desc' }, take: s.take,
      select: { id: true, report: { select: { purpose: true, topics: true, result: true, nextAction: true, remarks: true, createdById: true, createdAt: true } } },
    }) : [])),
    read('registration notes', async () => (leads ? prisma.customerLead.findMany({ where: { id: leads }, select: { id: true, note: true, createdAt: true } }) : [])),
  ]);

  const completions = tasks.map((t) => ({ t, done: completionOf(t.report) }));
  const writers = [...new Set([
    ...deals.map((d) => d.createdById), ...completions.map((c) => c.done?.byUserId), ...tasks.map((t) => t.assignedTo?.userId),
    ...meetings.map((m) => m.report?.createdById),
  ].filter((x): x is string => !!x))];
  const users = writers.length
    ? await read('names', () => prisma.user.findMany({ where: { id: { in: writers } }, select: { id: true, name: true, photoUrl: true } }))
    : [];
  const person = new Map(users.map((u) => [u.id, u]));
  const by = (id: string | null | undefined, name?: string | null) => {
    const u = id ? person.get(id) : undefined;
    return { byId: u?.id ?? id ?? null, byName: u?.name ?? (name?.trim() || (id ? 'Former staff member' : null)), byPhoto: u?.photoUrl ?? null };
  };
  const listed = new Set(s.dealIds);
  const dealOf = (id: string | null | undefined) => (id && listed.has(id) ? id : null);
  const when = (iso: string, or: Date) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? or : d; };

  const entries: WrittenEntry[] = [
    ...deals.flatMap((d): WrittenEntry[] => (text(d.note)
      ? [{ id: `deal-note-${d.id}`, type: 'report', title: 'Note on the deal', lines: [], text: text(d.note), at: d.createdAt, ...by(d.createdById), dealId: d.id }]
      : [])),
    ...completions.flatMap(({ t, done }): WrittenEntry[] => {
      const out: WrittenEntry[] = [];
      const dealId = dealOf(t.dealId);
      const task = t.title?.trim() || 'a task';
      if (done?.text) {
        out.push({
          id: `task-done-${t.id}`, type: 'report', title: `Task done: ${task}`, lines: [], text: done.text,
          at: when(done.at, t.doneAt ?? t.updatedAt), ...by(done.byUserId || null, done.byName), dealId,
        });
      }
      const work = taskReportText(t.report);
      const photos = photoUrls((t.report as { photos?: unknown } | null)?.photos, 6);
      if (work || photos.length) {
        out.push({
          id: `task-report-${t.id}`, type: work ? 'report' : 'record', title: work ? `Task report: ${task}` : `Task report: ${task}: photos`, lines: [],
          text: work, at: t.submittedAt ?? t.doneAt ?? t.updatedAt, ...by(t.assignedTo?.userId, t.assignedTo?.name), dealId, ...(photos.length ? { photos } : {}),
        });
      }
      return out;
    }),
    ...meetings.flatMap((m): WrittenEntry[] => {
      const r = m.report;
      const said = r ? boxes([['Purpose', r.purpose], ['Talked about', r.topics], ['Result', r.result], ['Next action', r.nextAction], ['Remarks', r.remarks]]) : null;
      return r && said ? [{ id: `meeting-${m.id}`, type: 'report', title: 'Meeting report', lines: [], text: said, at: r.createdAt, ...by(r.createdById), dealId: null }] : [];
    }),
    ...registered.flatMap((l): WrittenEntry[] => (text(l.note)
      ? [{ id: `registration-${l.id}`, type: 'report', title: 'Registered with the note', lines: [], text: text(l.note), at: l.createdAt, byId: null, byName: null, byPhoto: null, dealId: null }]
      : [])),
  ];
  return { entries, cut: tasks.length >= s.take || meetings.length >= s.take };
}
