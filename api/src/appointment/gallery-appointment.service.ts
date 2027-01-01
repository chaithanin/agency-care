import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { markFirstContact } from '../online-sale/first-contact';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RequestUser } from '../common/current-user.decorator';
import {
  AppointmentSight, appointmentInSight, appointmentReadOr, appointmentSightFor, appointmentSightOr, maskAppointment,
} from './appointment-access';
import { assertInternal } from '../common/deal-visibility';
import { WorkVisibilityService } from '../common/work-visibility';
import { CustomerSightService, NOT_YOUR_CUSTOMER, leadSightWhere } from '../common/customer-sight';
import { OutboxService } from '../notification-outbox/outbox.service';
import {
  Message, alarmDue, alarmMessage, alarmRecipients, arrivedMessage, assignedMessage, cancelledMessage,
  changeRecipients, newlyAssigned, postponedMessage, ALARM_LEAD_MIN,
} from './gallery-notify.rules';
import {
  displayStatus, figureNeedsDeals, figureReport, figureRows, parseFigure, periodFigures, statsRange, todayFigures,
  type FigureReport, type StatsRow,
} from './gallery-stats.rules';
import { OFFICE_VISIT_ADMINS, mayOpenOfficeVisit } from '../office-visit/office-visit-access';
import { dayRangeFilter } from '../common/day-range';
import {
  ArrivalInput,
  GalleryFields,
  GalleryInput,
  arrivalError,
  assignees,
  bangkokDate,
  canWrite,
  cleanArrival,
  cleanFields,
  cleanReason,
  defaultCustomerKind,
  diff,
  parseTimes,
  stateError,
  undoArrivalError,
  visitFromArrival,
} from './gallery.rules';

/** The row as the service reads it back — relations the views need, nothing more. */
const ROW_INCLUDE = {
  agency: { select: { id: true, name: true, code: true } },
  sale: { select: { id: true, name: true } },
  closer: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.AppointmentInclude;
type Row = Prisma.AppointmentGetPayload<{ include: typeof ROW_INCLUDE }>;

/** The most appointments one figure's list returns (a period is at most a year); the total is said beside it. */
const STATS_RECORDS_MAX = 500;

/** Fields an edit may change. Date and time are not among them — moving an appointment is a postpone. */
const EDITABLE: (keyof GalleryFields)[] = [
  'meetingMode', 'source', 'agencyId', 'directChannel', 'onlineChannel', 'leadId', 'customerName',
  'contactPerson', 'contactPhone', 'bringsCustomer', 'customerKind', 'purposes', 'projectIds',
  'saleId', 'closerId', 'coSaleIds', 'notes',
];

/**
 * Gallery Appointments — booked meetings with an Agency or a Direct Customer.
 *
 * They live in the same `appointments` table as the old U/V/C/B appointments, told apart by
 * `meeting_mode` (set here, NULL on every old row). Three things are enforced here and nowhere else,
 * so the API is safe on its own:
 *   · every change is written to `appointment_events` with who, when and the before/after values;
 *   · postponing and cancelling need a reason; a postpone keeps the first booked date;
 *   · nothing here writes to the Agency Matrix — gallery appointments are not agency planning.
 *
 * Every internal account can see every gallery appointment as a SLOT (reception needs today's list,
 * whoever booked it), but since 2026-12-10 a slot whose customer is outside the caller's sight comes
 * back with the customer blanked (appointment-access.ts). Every internal account except read-only
 * can postpone, cancel or mark one arrived; EDITING it — the people on it, the customer, the details
 * — is for managers and the appointment's own people.
 */
@Injectable()
export class GalleryAppointmentService {
  private readonly logger = new Logger(GalleryAppointmentService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private outbox: OutboxService,
    // kept for the injector and the specs that pass it; the rules now read the customer sight
    private visibility: WorkVisibilityService,
  ) {}

  /**
   * Send a notice without ever failing the action that raised it. The outbox claims each
   * (event, person, refId) before sending, so a repeat is a no-op. Only the event and ref are logged —
   * never names or phone numbers.
   */
  private tell(eventKey: string, userIds: string[], msg: Message) {
    if (!userIds.length) return;
    void this.outbox.emit(eventKey, userIds, msg).catch((e) =>
      this.logger.warn(`${eventKey} ${msg.refId}: ${(e as Error).message}`),
    );
  }

  /**
   * Appointments whose 15-minute alarm is due now, each with the people to wake: whoever booked it
   * and everyone assigned. Cancelled, no-show and arrived appointments are never alarmed.
   */
  async dueAlarms(now = new Date()) {
    const rows = await this.prisma.appointment.findMany({
      where: {
        meetingMode: { not: null },
        deletedAt: null,
        status: { in: ['pending', 'confirmed'] },
        startTime: { gt: now, lte: new Date(now.getTime() + ALARM_LEAD_MIN * 60_000) },
      },
      include: ROW_INCLUDE,
    });
    const due = rows.filter((r) => alarmDue(r.startTime, now));
    const views = await this.views(due);
    return due.map((r, i) => ({ message: alarmMessage(views[i], now), recipients: alarmRecipients(r) }));
  }

  /** The shared customer sight, built lazily: the specs construct this service by hand. */
  private sightSvc?: CustomerSightService;
  private get sights(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * Which appointments this person may see, and which in full (appointment-access.ts).
   *
   * History: the Dashboard's Today block (2026-11-10) asked for gallery appointments only and so read
   * (0) while the team had a full day booked; it now lists every appointment the person may see. The
   * ladder that decides which moved to appointment-access.ts on 2026-11-11, so `GET /appointments/:id`
   * gates on the same rule rather than a third copy of it, and became the customer sight on
   * 2026-12-10: management every appointment; everyone else their own, a team lead's team, and the
   * appointments of their customers and agencies — plus every gallery slot, blanked when its
   * customer is not theirs.
   */
  private sightOf(user: RequestUser): Promise<AppointmentSight> {
    return appointmentSightFor(this.prisma, user, this.sights);
  }

  /** Views as this person may see them: in full when in sight, blanked when only the slot is. */
  private shownTo<V extends object>(sight: AppointmentSight, rows: Row[], views: V[]): V[] {
    return sight.all ? views : views.map((v, i) => (appointmentInSight(sight, rows[i]) ? v : maskAppointment(v)));
  }

  /**
   * Editing a booking is for managers and the appointment's own people: its salesperson, closer,
   * co-sales, whoever booked it, and its participants (owner, 2026-12-10). Any internal account
   * could change the seller, the closer or the customer of anybody's appointment before.
   */
  private assertMayEdit(user: RequestUser, sight: AppointmentSight, row: Row) {
    if (sight.all) return;
    const people = [row.saleId, row.closerId, row.createdById, ...(row.coSaleIds ?? []), ...(row.participantIds ?? [])];
    if (!people.includes(user.id)) {
      throw new ForbiddenException('Only a manager or the people on this appointment can edit it.');
    }
  }

  /** A customer put on a booking must be one the person may see: the form fills in their name and phone from it. */
  private async assertLeadInSight(user: RequestUser, leadId: string | null | undefined) {
    if (!leadId) return;
    if (!(await this.sights.canSeeLead(user, leadId))) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
  }

  private assertWriter(user: RequestUser) {
    assertInternal(user, 'Appointments');
    if (!canWrite(user.role)) throw new ForbiddenException('A read-only account cannot change appointments.');
  }

  // ── Reads ────────────────────────────────────────────────────────────────────

  async list(
    user: RequestUser,
    q: { from?: string; to?: string; status?: string; mode?: string; source?: string; saleId?: string; search?: string; limit?: string; offset?: string },
  ) {
    assertInternal(user, 'Appointments');
    const sight = await this.sightOf(user);
    const where: Prisma.AppointmentWhereInput = { meetingMode: { not: null }, deletedAt: null };
    const and: Prisma.AppointmentWhereInput[] = [];
    const appt = dayRangeFilter(q.from, q.to, 'The appointment date range');
    if (appt) where.apptDate = appt;
    if (q.status) where.status = q.status;
    if (q.mode) where.meetingMode = q.mode;
    if (q.source) where.source = q.source;
    if (q.saleId) and.push({ OR: [{ saleId: q.saleId }, { closerId: q.saleId }, { coSaleIds: { has: q.saleId } }] });
    if (q.search?.trim()) {
      const s = q.search.trim();
      const identity: Prisma.AppointmentWhereInput[] = [
        { customerName: { contains: s, mode: 'insensitive' } },
        { contactPerson: { contains: s, mode: 'insensitive' } },
        { contactPhone: { contains: s } },
        { agency: { name: { contains: s, mode: 'insensitive' } } },
      ];
      // The customer's name, phone or agency finds only the slots whose customer the person may see;
      // otherwise a search would confirm that somebody else's customer is booked (2026-12-10).
      const inSight = appointmentSightOr(sight);
      and.push({ OR: [
        { apptNo: { contains: s, mode: 'insensitive' } },
        ...(inSight ? [{ AND: [{ OR: inSight }, { OR: identity }] }] : identity),
      ] });
    }
    if (and.length) where.AND = and;
    const take = Math.min(Math.max(parseInt(q.limit ?? '50', 10) || 50, 1), 200);
    const skip = Math.max(parseInt(q.offset ?? '0', 10) || 0, 0);
    const [total, rows] = await Promise.all([
      this.prisma.appointment.count({ where }),
      this.prisma.appointment.findMany({
        where, include: ROW_INCLUDE, orderBy: [{ apptDate: 'asc' }, { startTime: 'asc' }, { id: 'asc' }], take, skip,
      }),
    ]);
    return { total, items: this.shownTo(sight, rows, await this.views(rows)) };
  }

  async get(user: RequestUser, id: string) {
    assertInternal(user, 'Appointments');
    const row = await this.load(id);
    const sight = await this.sightOf(user);
    const open = appointmentInSight(sight, row);
    const [view] = this.shownTo(sight, [row], await this.views([row]));
    const events = await this.prisma.appointmentEvent.findMany({ where: { appointmentId: id }, orderBy: { at: 'desc' } });
    const names = await this.userNames(events.map((e) => e.byUserId));
    return {
      ...view,
      // the history keeps the customer's before/after values and free-text reasons: a blanked slot
      // shows who did what and when, not what it said
      events: events.map((e) => ({
        id: e.id, action: e.action, changes: open ? e.changes : null, reason: open ? e.reason : null, at: e.at,
        by: { id: e.byUserId, name: names.get(e.byUserId) ?? 'Unknown user' },
      })),
    };
  }

  /**
   * Leads to pick from on the form. `hasSoldDeal` drives the New / Existing default: a customer who
   * has already bought from us is "existing". Only the customers in the person's sight (owner,
   * 2026-12-10) — this searched every lead in the company by name and phone.
   */
  async leadOptions(user: RequestUser, search?: string) {
    assertInternal(user, 'Appointments');
    const s = search?.trim();
    if (!s || s.length < 2) return [];
    const inSight = leadSightWhere(await this.sights.sightFor(user));
    const leads = await this.prisma.customerLead.findMany({
      where: {
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { phone: { contains: s } },
          { mobile: { contains: s } },
        ],
        ...(inSight ? { AND: [inSight] } : {}),
      },
      select: { id: true, name: true, phone: true, mobile: true, leadType: true, onlineChannel: true, agencyId: true },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });
    const sold = await this.soldLeadIds(leads.map((l) => l.id));
    return leads.map((l) => ({
      id: l.id, name: l.name, phone: l.mobile || l.phone || null, leadType: l.leadType, onlineChannel: l.onlineChannel,
      agencyId: l.agencyId, hasSoldDeal: sold.has(l.id), customerKind: defaultCustomerKind(sold.has(l.id)),
    }));
  }

  // ── Writes ───────────────────────────────────────────────────────────────────

  async create(user: RequestUser, body: GalleryInput) {
    this.assertWriter(user);
    const fields = this.fieldsOrThrow(body);
    const t = parseTimes(body);
    if ('error' in t) throw new BadRequestException(t.error);
    await this.assertLeadInSight(user, fields.leadId);
    await this.checkReferences(fields);

    const created = await this.withApptNo((apptNo) =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.appointment.create({
          data: {
            apptNo,
            ...fields,
            apptType: fields.meetingMode, // the old list reads apptType; the Matrix ignores gallery rows
            meetingType: 'gallery',
            apptDate: t.times.apptDate,
            startTime: t.times.startTime,
            endTime: t.times.endTime,
            status: 'pending',
            createdById: user.id,
          },
          include: ROW_INCLUDE,
        });
        await tx.appointmentEvent.create({
          data: { appointmentId: row.id, action: 'created', byUserId: user.id, changes: this.snapshot(row) as Prisma.InputJsonValue },
        });
        return row;
      }),
    );
    this.announce(user, 'create', created.id, { apptNo: created.apptNo, meetingMode: created.meetingMode, source: created.source });
    const [view] = await this.views([created]);
    this.tell('appointment_assigned', assignees(created).filter((u) => u !== user.id), assignedMessage(view));
    return view;
  }

  async update(user: RequestUser, id: string, body: GalleryInput) {
    this.assertWriter(user);
    const before = await this.load(id);
    this.assertMayEdit(user, await this.sightOf(user), before);
    const blocked = stateError(before.status, 'edit');
    if (blocked) throw new BadRequestException(blocked);
    if (body.apptDate !== undefined || body.startTime !== undefined || body.endTime !== undefined) {
      const same = bangkokDate(before.startTime) === body.apptDate
        && hhmm(before.startTime) === body.startTime
        && (body.endTime == null || hhmm(before.endTime) === body.endTime);
      if (!same) throw new BadRequestException('To change the date or time, use Postpone — it keeps a record of why.');
    }

    // The form sends the whole booking, so validate it as a whole — hidden fields come back cleared.
    const merged: GalleryInput = { ...this.asInput(before), ...body };
    const fields = this.fieldsOrThrow(merged);
    if (fields.leadId !== before.leadId) await this.assertLeadInSight(user, fields.leadId);
    await this.checkReferences(fields);

    const changes = diff(pick(before, EDITABLE), pick(fields, EDITABLE));
    if (!Object.keys(changes).length) {
      const [view] = await this.views([before]);
      return view;
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.appointment.update({
        where: { id },
        data: { ...fields, apptType: fields.meetingMode },
        include: ROW_INCLUDE,
      });
      await tx.appointmentEvent.create({
        data: { appointmentId: id, action: this.editAction(changes), byUserId: user.id, changes: changes as Prisma.InputJsonValue },
      });
      return row;
    });
    this.announce(user, 'update', id, { changes: Object.keys(changes) });
    const [view] = await this.views([updated]);
    // only people who were just added hear "booked for you"; the rest already know
    this.tell('appointment_assigned', newlyAssigned(assignees(before), assignees(updated), user.id), assignedMessage(view));
    return view;
  }

  async postpone(user: RequestUser, id: string, body: { apptDate?: string; startTime?: string; endTime?: string | null; reason?: string }) {
    this.assertWriter(user);
    const before = await this.load(id);
    const blocked = stateError(before.status, 'postpone');
    if (blocked) throw new BadRequestException(blocked);
    const r = cleanReason(body.reason, 'postponement');
    if ('error' in r) throw new BadRequestException(r.error);
    // Keep the meeting's length unless a new end time is given.
    const lengthMin = Math.max(Math.round((before.endTime.getTime() - before.startTime.getTime()) / 60_000), 15);
    const t = parseTimes({ ...body, endTime: body.endTime || null }, { mustBeFuture: true });
    if ('error' in t) throw new BadRequestException(t.error);
    const endTime = body.endTime ? t.times.endTime : new Date(t.times.startTime.getTime() + lengthMin * 60_000);
    if (t.times.startTime.getTime() === before.startTime.getTime()) {
      throw new BadRequestException('That is the same date and time as now. Choose a new one.');
    }

    const changes = diff(
      { apptDate: bangkokDate(before.startTime), startTime: hhmm(before.startTime), endTime: hhmm(before.endTime) },
      { apptDate: bangkokDate(t.times.startTime), startTime: hhmm(t.times.startTime), endTime: hhmm(endTime) },
    );
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.appointment.update({
        where: { id },
        data: {
          apptDate: t.times.apptDate, startTime: t.times.startTime, endTime,
          // the first booked time is kept once, however many times it moves
          originalDate: before.originalDate ?? before.apptDate,
          originalStartTime: before.originalStartTime ?? before.startTime,
          postponeCount: { increment: 1 },
          status: 'pending', confirmedAt: null, confirmedById: null,
        },
        include: ROW_INCLUDE,
      });
      await tx.appointmentEvent.create({
        data: { appointmentId: id, action: 'postponed', byUserId: user.id, reason: r.reason, changes: changes as Prisma.InputJsonValue },
      });
      return row;
    });
    this.announce(user, 'update', id, { changes: ['apptDate', 'startTime'], action: 'postponed' });
    const [view] = await this.views([updated]);
    this.tell('appointment_changed', changeRecipients(updated, user.id), postponedMessage(view, before.startTime, r.reason, updated.postponeCount));
    return view;
  }

  async cancel(user: RequestUser, id: string, body: { reason?: string }) {
    this.assertWriter(user);
    const before = await this.load(id);
    const blocked = stateError(before.status, 'cancel');
    if (blocked) throw new BadRequestException(blocked);
    const r = cleanReason(body.reason, 'cancellation');
    if ('error' in r) throw new BadRequestException(r.error);
    return this.closeWith(user, before, 'cancelled', r.reason);
  }

  /** Set by hand only — a customer can turn up very late, so nothing marks this automatically. */
  async noShow(user: RequestUser, id: string, body: { reason?: string }) {
    this.assertWriter(user);
    const before = await this.load(id);
    const blocked = stateError(before.status, 'no_show');
    if (blocked) throw new BadRequestException(blocked);
    if (before.startTime > new Date()) throw new BadRequestException('The appointment has not started yet, so it cannot be a no-show.');
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 1000) : null;
    return this.closeWith(user, before, 'no_show', reason);
  }

  // ── Arrival ──────────────────────────────────────────────────────────────────

  /**
   * "Customer arrived" / "Meeting started" / "Visit started" — anyone internal may press it.
   *
   * In ONE transaction: the office visit is created, pre-filled from the booking (and corrected by
   * what actually happened at the door), and the appointment is marked arrived. The visit carries
   * everyone who works the appointment, so the one shared report shows as pending on each of their
   * My Days. A second press — or two people pressing at once — is refused by the database (one live
   * visit per appointment), never recorded twice.
   *
   * The office-visit form's "complete the agency profile first" rule is deliberately NOT applied here:
   * the customer is standing at reception, and the booking was already checked when it was made.
   */
  async arrive(user: RequestUser, id: string, body: ArrivalInput) {
    this.assertWriter(user);
    const before = await this.load(id);
    const blocked = arrivalError(before);
    if (blocked) throw new BadRequestException(blocked);
    // Somebody who sees this slot blanked was shown no customer name, so the empty name their form
    // sends back is not a correction: the booked name stands (2026-12-10).
    if (body.customerName !== undefined && !appointmentInSight(await this.sightOf(user), before)) {
      body = { ...body, customerName: undefined };
    }
    const c = cleanArrival(before, body);
    if ('error' in c) throw new BadRequestException(c.error);

    const [lead, projects] = await Promise.all([
      before.leadId ? this.prisma.customerLead.findUnique({ where: { id: before.leadId }, select: { name: true } }) : null,
      before.projectIds.length ? this.prisma.project.findMany({ where: { id: { in: before.projectIds } }, select: { id: true, name: true } }) : [],
    ]);
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const now = new Date();
    const visitData = visitFromArrival(before, c.confirmed, {
      agencyName: before.agency?.name ?? null,
      leadName: lead?.name ?? null,
      projectNames: before.projectIds.map((p) => projectName.get(p)).filter((x): x is string => !!x),
      arrivedById: user.id,
      now,
    });

    // what the door changed compared with the booking — kept in the history
    const corrected = diff(
      { bringsCustomer: before.bringsCustomer, customerKind: before.customerKind, customerName: before.customerName },
      { bringsCustomer: c.confirmed.bringsCustomer ?? before.bringsCustomer, customerKind: c.confirmed.customerKind, customerName: c.confirmed.customerName },
    );

    let visit: { id: string; visitNo: string };
    try {
      visit = await this.withVisitNo((visitNo) =>
        this.prisma.$transaction(async (tx) => {
          const v = await tx.officeVisit.create({ data: { visitNo, ...visitData }, select: { id: true, visitNo: true } });
          await tx.appointment.update({ where: { id }, data: { status: 'checked_in', checkInAt: now } });
          await tx.appointmentEvent.create({
            data: {
              appointmentId: id, action: 'arrived', byUserId: user.id,
              changes: { status: [before.status, 'checked_in'], ...corrected, visitNo: [null, v.visitNo] } as Prisma.InputJsonValue,
            },
          });
          return v;
        }),
      );
    } catch (e) {
      if (await this.liveVisitFor(id)) throw new BadRequestException('This arrival is already recorded.');
      throw e;
    }

    if (before.leadId) {
      await this.prisma.customerLead.update({ where: { id: before.leadId }, data: { lastContactedAt: now } }).catch(() => {});
      // the customer came in: Online Sale's 1-hour target is met if it was still running
      await markFirstContact(this.prisma, before.leadId, now);
    }
    this.realtime.emitChange('appointments');
    void this.audit.log(user.id, 'update', 'appointment', id, { changes: ['status'], status: 'checked_in', visitNo: visit.visitNo });
    const updated = await this.load(id);
    const [view] = await this.views([updated]);
    this.tell('appointment_arrived', assignees(updated).filter((u) => u !== user.id), arrivedMessage(view, visit.visitNo));
    return view;
  }

  /**
   * Undo a mistaken arrival: managers and above, the same day, while the visit report is still empty.
   * The visit is soft-deleted with the reason — never removed — and the appointment is open again.
   */
  async undoArrival(user: RequestUser, id: string, body: { reason?: string }) {
    assertInternal(user, 'Appointments');
    const before = await this.load(id);
    if (before.status !== 'checked_in') throw new BadRequestException('This appointment has no arrival to undo.');
    const visit = await this.liveVisitFor(id);
    const blocked = undoArrivalError(user.role, visit);
    if (blocked) throw new BadRequestException(blocked);
    const r = cleanReason(body.reason, 'undo');
    if ('error' in r) throw new BadRequestException(r.error);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.officeVisit.update({
        where: { id: visit!.id },
        data: { deletedAt: new Date(), deletedById: user.id, deleteReason: `Arrival undone: ${r.reason}` },
      });
      const row = await tx.appointment.update({
        where: { id }, data: { status: 'pending', checkInAt: null }, include: ROW_INCLUDE,
      });
      await tx.appointmentEvent.create({
        data: {
          appointmentId: id, action: 'arrival_undone', byUserId: user.id, reason: r.reason,
          changes: { status: ['checked_in', 'pending'], visitNo: [visit!.visitNo, null] } as Prisma.InputJsonValue,
        },
      });
      return row;
    });
    this.realtime.emitChange('appointments');
    void this.audit.log(user.id, 'update', 'appointment', id, { changes: ['status'], status: 'pending', undone: visit!.visitNo });
    const [view] = await this.views([updated]);
    return view;
  }

  /**
   * My Day — today's appointments (Bangkok) for one person: the ones they booked or work on.
   * Cancelled appointments are left out. A manager may look at someone else's (?saleId=).
   *
   * ── Why this is not `meetingMode: { not: null }` (owner, 2026-11-11) ──────
   *
   * It was, and that made the heading a false statement. "Today's Appointments (0)" sat above an
   * empty state reading "Appointments you booked or are assigned to show here on their day" while
   * the person had appointments booked for that day — they were simply from the old U/V/C/B form,
   * which has no meeting mode and so could never appear. Exactly the bug the Dashboard card had
   * before #315, one page over.
   *
   * This only ever widens the PERSON's own day: the OR below is unchanged, so nobody sees anybody
   * else's appointments who could not already. What it does change is that rows with no meeting
   * mode now reach the list, and every gallery action refuses those — see `canArriveNow` and
   * `isGalleryAppointment` in web/src/api/galleryAppointments.ts, which keep the Arrived button and
   * the gallery dialog off them. The view carries `apptType`/`meetingType` so the row can say what
   * kind it is instead of showing an empty chip.
   */
  async myDay(user: RequestUser, saleId?: string) {
    assertInternal(user, 'Appointments');
    // Another person's day is for management, or the leader set on that person's team — the shared
    // customer sight (2026-12-10), which no longer lets the closer ROLE open a team. Anybody else
    // asking gets their own, as before. (/scheduling/my-day, beside this list, still reads
    // common/work-visibility.ts; it belongs to another module.)
    const who = await this.dayOf(user, saleId);
    const today = bangkokDate();
    const rows = await this.prisma.appointment.findMany({
      where: {
        deletedAt: null,
        status: { not: 'cancelled' },
        apptDate: { gte: new Date(`${today}T00:00:00.000Z`), lte: new Date(`${today}T23:59:59.999Z`) },
        OR: [{ createdById: who }, { saleId: who }, { closerId: who }, { coSaleIds: { has: who } }],
      },
      include: ROW_INCLUDE,
      orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    });
    return this.views(rows);
  }

  private async dayOf(user: RequestUser, saleId?: string): Promise<string> {
    if (!saleId || saleId === user.id) return user.id;
    const s = await this.sights.sightFor(user, { deals: false });
    return s.all || s.userIds.includes(saleId) ? saleId : user.id;
  }

  // ── Dashboard ────────────────────────────────────────────────────────────────

  /**
   * Today's gallery appointments for everyone (reception needs the whole day), each with the chip the
   * Dashboard shows, and the day's figures. Cancelled ones are listed so the figure can be checked,
   * and they are kept out of "booked".
   */
  async today(user: RequestUser) {
    assertInternal(user, 'Appointments');
    const day = bangkokDate();
    const dayStart = new Date(`${day}T00:00:00.000Z`);
    const dayEnd = new Date(`${day}T23:59:59.999Z`);
    // No longer `meetingMode: { not: null }`: that counted gallery appointments only, which is why
    // this block read (0) while the team had a full day booked. See sightOf().
    const sight = await this.sightOf(user);
    const visible = appointmentReadOr(sight);
    const scoped = visible ? { OR: visible } : {};
    const [rows, movedAway] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { ...scoped, deletedAt: null, apptDate: { gte: dayStart, lte: dayEnd } },
        include: ROW_INCLUDE,
        orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
      }),
      // first booked for today, postponed to another day
      this.prisma.appointment.count({
        where: {
          ...scoped, deletedAt: null,
          originalDate: { gte: dayStart, lte: dayEnd },
          NOT: { apptDate: { gte: dayStart, lte: dayEnd } },
        },
      }),
    ]);
    const now = new Date();
    const views = this.shownTo(sight, rows, await this.views(rows));
    return {
      date: day,
      figures: todayFigures(rows, movedAway, now),
      items: views.map((v, i) => ({ ...v, display: displayStatus(rows[i], now) })),
    };
  }

  /** Figures for a period (Bangkok dates, at most a year; default the last 30 days). */
  async stats(user: RequestUser, q: { from?: string; to?: string }) {
    assertInternal(user, 'Appointments');
    const { range, sight, rows } = await this.periodRows(user, q);
    // the reasons are free text about the customer: only those of appointments in sight
    const reasonIds = rows.filter((r) => appointmentInSight(sight, r)).map((r) => r.id);
    const [deals, events] = await Promise.all([
      this.dealsOfArrivals(rows),
      reasonIds.length
        ? this.prisma.appointmentEvent.findMany({
            where: { appointmentId: { in: reasonIds }, action: { in: ['postponed', 'cancelled'] }, reason: { not: null } },
            orderBy: { at: 'desc' },
            take: 10,
          })
        : [],
    ]);
    const fig = periodFigures(rows, deals);
    const names = await this.userNames([...fig.bySale.map((s) => s.saleId), ...events.map((e) => e.byUserId)]);
    const apptNo = new Map(rows.map((r) => [r.id, r.apptNo]));
    return {
      ...range,
      ...fig,
      bySale: fig.bySale.map((s) => ({ ...s, name: names.get(s.saleId) ?? 'Unknown user' })),
      // reasons are free text, so they are listed (newest first), not grouped
      latestReasons: events.map((e) => ({
        action: e.action, reason: e.reason, at: e.at, apptNo: apptNo.get(e.appointmentId) ?? null,
        by: names.get(e.byUserId) ?? 'Unknown user',
      })),
    };
  }

  /**
   * The appointments one figure of the period block counted (owner, 2026-12-29: "when we click it
   * show us the data information and report list of the figures we click on").
   *
   * Read from the same rows, through the same tests, as `stats` counts them (figureRows), so the
   * list a figure opens holds exactly its number. Rows come as the Today list shows them: in full
   * when the customer is in sight, blanked when only the slot is.
   */
  async statsRecords(user: RequestUser, q: { from?: string; to?: string; figure?: string }) {
    assertInternal(user, 'Appointments');
    const figure = parseFigure(q.figure);
    if (!figure) throw new BadRequestException('Unknown figure.');
    const { range, sight, rows } = await this.periodRows(user, q);
    const deals = figureNeedsDeals(figure) ? await this.dealsOfArrivals(rows) : [];
    const ids = figureRows(rows, deals, figure).map((r) => r.id);
    const picked = ids.length
      ? await this.prisma.appointment.findMany({
          where: { id: { in: ids } }, include: ROW_INCLUDE,
          orderBy: [{ startTime: 'desc' }, { id: 'asc' }], take: STATS_RECORDS_MAX,
        })
      : [];
    const now = new Date();
    const [views, reports] = await Promise.all([this.views(picked), this.reportsOf(user, picked)]);
    // `report` is one of the fields a row out of sight has blanked, so it goes on before shownTo
    const shown = this.shownTo(sight, picked, views.map((v, i) => ({ ...v, report: reports.get(picked[i].id) ?? null })));
    return {
      ...range,
      figure,
      total: ids.length,
      items: shown.map((v, i) => ({ ...v, display: displayStatus(picked[i], now) })),
    };
  }

  /**
   * The visit report of each appointment that has one, by appointment id. Its words only for someone
   * who may open that visit (the visit page's rule); the rest get whether it is done.
   */
  private async reportsOf(user: RequestUser, rows: { id: string }[]): Promise<Map<string, FigureReport>> {
    if (!rows.length) return new Map();
    const visits = await this.prisma.officeVisit.findMany({
      where: { appointmentId: { in: rows.map((r) => r.id) }, deletedAt: null },
      select: {
        id: true, appointmentId: true, visitNo: true, status: true, note: true, result: true, discussionTopics: true,
        nextAction: true, nextVisitDate: true, photos: true, createdById: true, saleId: true, saleIds: true,
      },
    });
    if (!visits.length) return new Map();
    // the position only matters below the admin roles (Agency Support Manager, Businessman open every visit)
    const position = OFFICE_VISIT_ADMINS.includes(user.role)
      ? null
      : (await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null))?.position ?? null;
    const actor = { userId: user.id, role: user.role, position };
    return new Map(visits.map((v) => [v.appointmentId as string, figureReport(v, mayOpenOfficeVisit(actor, v))]));
  }

  /**
   * The appointments of a period, as the period figures read them.
   *
   * The SAME set as the Today block above them, on purpose. These two sit one under the other on one
   * page and answer the same question over different periods. Leaving this one on gallery-only while
   * Today counted every appointment would print "Today 12" above "last 30 days: 3 booked" — two
   * numbers that cannot both be right, with nothing on screen to say they are measuring different
   * things.
   */
  private async periodRows(user: RequestUser, q: { from?: string; to?: string }) {
    const range = statsRange(q.from, q.to);
    const sight = await this.sightOf(user);
    const visible = appointmentReadOr(sight);
    const scoped = visible ? { OR: visible } : {};
    const rows = await this.prisma.appointment.findMany({
      where: {
        ...scoped, deletedAt: null,
        // `statsRange` has already defaulted and clamped, so this cannot be refused — but it goes
        // through the shared rule anyway, so the period here is the same half-open shape as the list.
        apptDate: dayRangeFilter(range.from, range.to),
      },
      select: {
        id: true, apptNo: true, status: true, source: true, directChannel: true, meetingMode: true, saleId: true,
        startTime: true, checkInAt: true, postponeCount: true, leadId: true,
        closerId: true, createdById: true, coSaleIds: true, participantIds: true, agencyId: true,
      },
    });
    return { range, sight, rows };
  }

  /** The deals on the leads of the period's arrivals: the funnel's "deal opened after arrival" and "sold". */
  private dealsOfArrivals(rows: StatsRow[]) {
    const leadIds = [...new Set(rows.filter((r) => r.leadId && (r.status === 'checked_in' || r.status === 'completed')).map((r) => r.leadId as string))];
    return leadIds.length
      ? this.prisma.booking.findMany({
          where: { leadId: { in: leadIds }, deletedAt: null, dataScope: { not: 'legacy' } },
          select: { leadId: true, createdAt: true, soldAt: true },
        })
      : Promise.resolve([]);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  private liveVisitFor(appointmentId: string) {
    return this.prisma.officeVisit.findFirst({
      where: { appointmentId, deletedAt: null },
      select: { id: true, visitNo: true, visitAt: true, note: true, result: true, status: true },
    });
  }

  /**
   * Office-visit numbers follow the office-visit form exactly (OV-yyyymmdd-###, server date) so the two
   * never collide on format; a race for the same number is retried.
   */
  private async withVisitNo<T>(run: (visitNo: string) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const d = new Date();
      const prefix = `OV-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-`;
      const count = await this.prisma.officeVisit.count({ where: { visitNo: { startsWith: prefix } } });
      try {
        return await run(`${prefix}${String(count + 1 + attempt).padStart(3, '0')}`);
      } catch (e) {
        const clash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        const target = clash ? JSON.stringify((e as Prisma.PrismaClientKnownRequestError).meta?.target ?? '') : '';
        // only a visit-number clash is worth another try; the appointment index means "already arrived"
        if (!clash || !target.includes('visit_no') || attempt >= 2) throw e;
      }
    }
  }

  private async closeWith(user: RequestUser, before: Row, status: 'cancelled' | 'no_show', reason: string | null) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.appointment.update({
        where: { id: before.id },
        data: { status, ...(status === 'cancelled' ? { cancelReason: reason } : {}) },
        include: ROW_INCLUDE,
      });
      await tx.appointmentEvent.create({
        data: {
          appointmentId: before.id, action: status, byUserId: user.id, reason,
          changes: { status: [before.status, status] } as Prisma.InputJsonValue,
        },
      });
      return row;
    });
    this.announce(user, 'update', before.id, { changes: ['status'], status });
    const [view] = await this.views([updated]);
    if (status === 'cancelled' && reason) {
      this.tell('appointment_changed', changeRecipients(updated, user.id), cancelledMessage(view, reason));
    }
    return view;
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.appointment.findFirst({ where: { id, deletedAt: null }, include: ROW_INCLUDE });
    if (!row) throw new NotFoundException('That appointment no longer exists.');
    if (!row.meetingMode) throw new BadRequestException('This is an appointment from the old form. Open it from the Appointments page.');
    return row;
  }

  private fieldsOrThrow(body: GalleryInput): GalleryFields {
    const c = cleanFields(body);
    if ('error' in c) throw new BadRequestException(c.error);
    return c.fields;
  }

  /** Every id on the form must point at something real; the lead also fills in a blank name/phone. */
  private async checkReferences(f: GalleryFields) {
    const userIds = [f.saleId, f.closerId, ...f.coSaleIds].filter((x): x is string => !!x);
    const [users, agency, lead, projects] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true } }),
      f.agencyId ? this.prisma.agency.findUnique({ where: { id: f.agencyId }, select: { id: true } }) : null,
      f.leadId ? this.prisma.customerLead.findUnique({ where: { id: f.leadId }, select: { id: true, name: true, phone: true, mobile: true } }) : null,
      f.projectIds.length ? this.prisma.project.findMany({ where: { id: { in: f.projectIds } }, select: { id: true } }) : [],
    ]);
    const found = new Set(users.map((u) => u.id));
    if (!found.has(f.saleId)) throw new BadRequestException('The salesperson was not found.');
    if (f.closerId && !found.has(f.closerId)) throw new BadRequestException('The closer was not found.');
    if (f.coSaleIds.some((u) => !found.has(u))) throw new BadRequestException('One of the co-sales was not found.');
    if (f.agencyId && !agency) throw new BadRequestException('The agency was not found.');
    if (f.leadId && !lead) throw new BadRequestException('The lead was not found.');
    if (projects.length !== f.projectIds.length) throw new BadRequestException('One of the projects was not found.');
    if (lead) {
      f.customerName = f.customerName ?? lead.name;
      f.contactPhone = f.contactPhone ?? (lead.mobile || lead.phone || null);
    }
  }

  private async soldLeadIds(leadIds: string[]): Promise<Set<string>> {
    if (!leadIds.length) return new Set();
    const rows = await this.prisma.booking.findMany({
      where: { leadId: { in: leadIds }, soldAt: { not: null }, deletedAt: null },
      select: { leadId: true },
    });
    return new Set(rows.map((r) => r.leadId).filter((x): x is string => !!x));
  }

  /** Appointment numbers are per Bangkok day; retry once if two bookings race for the same number. */
  private async withApptNo<T>(run: (apptNo: string) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const prefix = `APT-${bangkokDate().replace(/-/g, '')}-`;
      const count = await this.prisma.appointment.count({ where: { apptNo: { startsWith: prefix } } });
      try {
        return await run(`${prefix}${String(count + 1 + attempt).padStart(3, '0')}`);
      } catch (e) {
        const clash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!clash || attempt >= 2) throw e;
      }
    }
  }

  private editAction(changes: Record<string, unknown>): string {
    const people = ['saleId', 'closerId', 'coSaleIds'];
    return Object.keys(changes).every((k) => people.includes(k)) ? 'reassigned' : 'updated';
  }

  private snapshot(row: Row) {
    return {
      ...pick(row as unknown as GalleryFields, EDITABLE),
      apptDate: bangkokDate(row.startTime), startTime: hhmm(row.startTime), endTime: hhmm(row.endTime),
    };
  }

  private asInput(row: Row): GalleryInput {
    return {
      meetingMode: row.meetingMode ?? undefined, source: row.source ?? undefined, agencyId: row.agencyId,
      directChannel: row.directChannel, onlineChannel: row.onlineChannel, leadId: row.leadId,
      customerName: row.customerName, contactPerson: row.contactPerson, contactPhone: row.contactPhone,
      bringsCustomer: row.bringsCustomer, customerKind: row.customerKind, purposes: row.purposes,
      projectIds: row.projectIds, saleId: row.saleId, closerId: row.closerId, coSaleIds: row.coSaleIds, notes: row.notes,
    };
  }

  private announce(user: RequestUser, action: 'create' | 'update', id: string, meta: Record<string, unknown>) {
    this.realtime.emitChange('appointments');
    void this.audit.log(user.id, action, 'appointment', id, meta);
  }

  private async userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /** Rows → what the pages show: names resolved, dates as Bangkok wall-clock values. */
  private async views(rows: Row[]) {
    const projectIds = [...new Set(rows.flatMap((r) => r.projectIds))];
    const leadIds = [...new Set(rows.map((r) => r.leadId).filter((x): x is string => !!x))];
    const arrivedIds = rows.filter((r) => r.status === 'checked_in' || r.status === 'completed').map((r) => r.id);
    const [coNames, projects, leads, visits] = await Promise.all([
      this.userNames(rows.flatMap((r) => r.coSaleIds)),
      projectIds.length ? this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } }) : [],
      arrivedIds.length
        ? this.prisma.officeVisit.findMany({
            where: { appointmentId: { in: arrivedIds }, deletedAt: null },
            select: { id: true, visitNo: true, status: true, appointmentId: true, visitAt: true, note: true, result: true },
          })
        : [],
    ]);
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const leadName = new Map(leads.map((l) => [l.id, l.name]));
    const visitOf = new Map(visits.map((v) => [v.appointmentId as string, v]));
    return rows.map((r) => ({
      id: r.id,
      apptNo: r.apptNo,
      status: r.status,
      arrivedAt: r.checkInAt,
      // the office visit the arrival created — its report is what the salesperson completes on My Day
      visit: visitOf.has(r.id)
        ? (() => {
            const v = visitOf.get(r.id)!;
            return {
              id: v.id, visitNo: v.visitNo, reportDone: v.status === 'completed',
              // undo is only possible the same day and before anyone starts the report
              undoable: bangkokDate(v.visitAt) === bangkokDate() && !(v.note ?? '').trim() && !(v.result ?? '').trim(),
            };
          })()
        : null,
      meetingMode: r.meetingMode,
      // Both carried for the rows with NO meeting mode: an appointment from the old U/V/C/B form
      // reaches My Day now, and `meetingModeLabel(null)` is the empty string — a coloured chip with
      // no word in it. These two are what that row is labelled by instead.
      apptType: r.apptType,
      meetingType: r.meetingType,
      source: r.source,
      directChannel: r.directChannel,
      onlineChannel: r.onlineChannel,
      agency: r.agency ? { id: r.agency.id, name: r.agency.name, code: r.agency.code } : null,
      lead: r.leadId ? { id: r.leadId, name: leadName.get(r.leadId) ?? null } : null,
      customerName: r.customerName,
      contactPerson: r.contactPerson,
      contactPhone: r.contactPhone,
      bringsCustomer: r.bringsCustomer,
      customerKind: r.customerKind,
      purposes: r.purposes,
      projects: r.projectIds.map((id) => ({ id, name: projectName.get(id) ?? 'Unknown project' })),
      apptDate: bangkokDate(r.startTime),
      startTime: r.startTime,
      endTime: r.endTime,
      sale: r.sale ? { id: r.sale.id, name: r.sale.name } : null,
      closer: r.closer ? { id: r.closer.id, name: r.closer.name } : null,
      coSales: r.coSaleIds.map((id) => ({ id, name: coNames.get(id) ?? 'Unknown user' })),
      createdBy: { id: r.createdBy.id, name: r.createdBy.name },
      notes: r.notes,
      cancelReason: r.cancelReason,
      postponeCount: r.postponeCount,
      originalStartTime: r.originalStartTime,
      createdAt: r.createdAt,
    }));
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function pick<T extends object>(o: T, keys: string[]): Record<string, any> {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = (o as Record<string, unknown>)[k] ?? null;
  return out;
}

/** HH:mm of an instant, Bangkok wall clock. */
function hhmm(d: Date): string {
  return d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
}
