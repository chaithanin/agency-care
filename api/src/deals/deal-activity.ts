import type { Booking, Prisma } from '@prisma/client';
import { ReadTally } from '../common/partial-read';
import { officeVisitWritten } from '../common/written-report';
import type { PrismaService } from '../prisma/prisma.service';
import { holdingSideOf } from './holding-bucket.rules';
import { noteText } from './seller-report';
import { photoUrls } from '../home/feed.rules';
import { ActivityEntry, Names, boxes, dealLate, describeDealEvent, foldBareEdits, followUpTitle, plainKey } from './deal-activity.rules';

/** Rows of one source. A history longer than this says so on the page. */
const READ_MAX = 300;

const RECORD_LABEL: Record<string, string> = {
  contact: 'Contact', task: 'Customer task', event: 'Appointment', quotation: 'Quotation', file: 'Document', case: 'Case', photo: 'Photo', contract: 'Contract',
};

type DealRow = Pick<Booking, 'id' | 'leadId' | 'holdNote' | 'holdNoteAt' | 'holdNoteById' | 'nextFollowUpAt' | 'expireDate' | 'soldAt' | 'status' | 'subStatus' | 'unitIds' | 'saleId' | 'projectName' | 'unit'>;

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
  const tally = new ReadTally(undefined, 'deal activity');
  // inside a promise, so that a table this client does not have is a failed read and not a failed page
  const read = <T>(label: string, run: () => Promise<T[]>): Promise<T[]> => tally.of(label, Promise.resolve().then(run), [] as T[]);
  const leadId = d.leadId;
  const [visits, logs, reassigns, followUps, records, talks, calls, stages] = await Promise.all([
    read('office visits', () => prisma.officeVisit.findMany({
      where: { deletedAt: null, OR: [{ bookingId: d.id }, ...(leadId ? [{ leadId }] : [])] }, orderBy: { visitAt: 'desc' }, take: READ_MAX,
      select: {
        id: true, visitNo: true, visitAt: true, note: true, result: true, feedback: true, problemHelp: true, nextAction: true, nextVisitDate: true,
        discussionTopics: true, createdById: true, saleId: true, photos: true,
      },
    })),
    read('changes', () => prisma.auditLog.findMany({ where: { entity: 'deal', entityId: d.id }, orderBy: { createdAt: 'desc' }, take: READ_MAX })),
    read('assignments', async () => (leadId ? prisma.auditLog.findMany({ where: { entity: 'customer_lead', entityId: leadId, action: 'assign' }, orderBy: { createdAt: 'desc' }, take: READ_MAX }) : [])),
    read('follow-ups', () => prisma.dealFollowUp.findMany({ where: { bookingId: d.id }, orderBy: { createdAt: 'desc' }, take: READ_MAX })),
    read('customer notes', async () => (leadId ? prisma.customerRecord.findMany({ where: { customerLeadId: leadId }, orderBy: { createdAt: 'desc' }, take: READ_MAX }) : [])),
    read('conversations', async () => (leadId ? prisma.conversationLog.findMany({ where: { customerLeadId: leadId }, orderBy: { createdAt: 'desc' }, take: READ_MAX }) : [])),
    read('calls', async () => (leadId ? prisma.callHistory.findMany({
      where: { leadId, OR: [{ summary: { not: null } }, { followUp: { not: null } }] }, orderBy: { createdAt: 'desc' }, take: READ_MAX,
      select: { id: true, direction: true, startedAt: true, createdAt: true, durationSec: true, summary: true, followUp: true, employeeId: true, createdById: true },
    }) : [])),
    read('stages', () => prisma.dealStage.findMany({ select: { key: true, label: true } })),
  ]);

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
    ...calls.map((c) => c.createdById), ...visits.flatMap((v) => [v.saleId, v.createdById]), d.holdNoteById, ...values('saleId'), ...values('closerId'),
  ]);
  const [users, employees, agencies, leads, units, tasks] = await Promise.all([
    read('names', async () => (writers.length ? prisma.user.findMany({ where: { id: { in: writers } }, select: { id: true, name: true, photoUrl: true } }) : [])),
    read('names', async () => (callers.length ? prisma.employee.findMany({ where: { id: { in: callers } }, select: { id: true, userId: true, name: true, photoUrl: true, user: { select: { photoUrl: true } } } }) : [])),
    read('agencies', async () => (values('agencyId').length ? prisma.agency.findMany({ where: { id: { in: uniq(values('agencyId')) } }, select: { id: true, name: true } }) : [])),
    read('customers', async () => (values('leadId').length ? prisma.customerLead.findMany({ where: { id: { in: uniq(values('leadId')) } }, select: { id: true, name: true } }) : [])),
    read('units', async () => {
      const ids = uniq([...values('unitIds'), ...(d.unitIds ?? [])]);
      return ids.length ? prisma.unit.findMany({ where: { id: { in: ids } }, select: { id: true, project: true, room: true } }) : [];
    }),
    read('tasks', async () => (taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds }, AND: [seenTasks] }, select: { id: true, title: true } }) : [])),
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
  const report = (id: string, heading: string, text: string | null, at: Date, who: ReturnType<typeof by>): ActivityEntry[] =>
    (text ? [{ id, type: 'report', title: heading, lines: [], text, at, ...who }] : []);

  const entries: ActivityEntry[] = [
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
  const history = foldBareEdits(entries);
  return {
    entries: history,
    reports: history.filter((e) => e.type === 'report').length,
    /** One of the sources was read up to its limit: there is more than is shown. */
    cut: [visits, logs, reassigns, followUps, records, talks, calls].some((rows) => rows.length >= READ_MAX),
    missing: tally.missing,
    late: dealLate({ ...d, onHold: !!holdingSideOf(d.status, d.subStatus), closed: !!stage?.isWon || !!stage?.isLost }, now),
    /** The units of the deal by name, for its key facts. */
    units: (d.unitIds ?? []).flatMap((id) => room.get(id) ?? []),
  };
}
