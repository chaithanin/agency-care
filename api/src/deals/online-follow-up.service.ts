import { BadRequestException, Body, Controller, Get, Injectable, Logger, Optional, Param, Post } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';
import { bangkokToday, businessDay, businessDayStart, parseDayUTC } from '../common/day-range';
import { isOnlinePipelineDeal } from '../online-sale/online-summary.rules';
import { placeShown } from '../integrations/zoho/zoho-import.rules';
import { OPEN_STATUSES } from '../appointment/gallery.rules';
import { WorkflowService } from '../automation/automation.service';
import { dueAtOf } from '../seller-follow-up/seller-follow-up.rules';
import { DealsService } from './deals.service';
import { plansOf } from './online-follow-up.plans';
import {
  CHECKLIST, REPORT_ACTION, REPORT_KEY, answered, dayOfPlan, locationOf, needsAppointmentAt, planDays, planNextDay,
  reportAskOf, reportLine, reportOf, reportProblems, shiftDay, storedReport, ticksSoFar,
} from './online-follow-up.rules';

type Deal = Awaited<ReturnType<DealsService['dealToWorkOn']>>;
interface Lead { id: string; name: string; leadType: string | null; nationality: string | null; onlineChannel: string | null }

/**
 * The follow-up report of an online deal and its 3-day plan (owner, 2026-12-09, 53.jpg;
 * online-follow-up.rules.ts). Who may read or write it is the deal's own rule (`dealToWorkOn`), so
 * a seller sees and reports only on deals in their sight.
 */
@Injectable()
export class OnlineFollowUpService {
  private readonly logger = new Logger(OnlineFollowUpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly deals: DealsService,
    // the customer's last contact and next follow-up, as a General Note written anywhere sets them
    @Optional() private readonly wf?: WorkflowService,
  ) {}

  /** What the deal window shows: the plan, the ticks, where the customer is and what the report still needs. */
  async view(user: RequestUser, dealId: string, now: Date = new Date()) {
    const d = await this.deals.dealToWorkOn(user, dealId);
    const lead = await this.leadOf(d);
    if (!lead || !isOnlinePipelineDeal(d, () => lead.leadType === 'online')) return { online: false as const };
    const f = await this.factsOf(d, lead, now);
    const today = bangkokToday(now);
    const nationality = answered(lead.nationality);
    return {
      online: true as const,
      dealId: d.id,
      leadId: lead.id,
      customerName: lead.name,
      onlineChannel: lead.onlineChannel,
      saleId: d.saleId,
      plan: f.plan
        ? { start: f.plan.start, sellerId: f.plan.sellerId, today: dayOfPlan(f.plan.start, today), days: planDays(f.plan.start, today, f.reportDays) }
        : null,
      checklist: CHECKLIST.map((c) => ({ key: c.key, label: c.label, done: f.ticks[c.key] })),
      location: f.location,
      nationality,
      missing: [...(f.location ? [] : ['location']), ...(nationality ? [] : ['nationality'])],
      needsAppointment: needsAppointmentAt(f.location) && !f.appointment,
      inPattayaOrBangkok: needsAppointmentAt(f.location),
      appointment: f.appointment,
      nextFollowUp: { earliest: shiftDay(today, 1), mustBe: planNextDay(f.plan?.start, today) },
    };
  }

  /**
   * Save a follow-up report: a General Note of the customer with the three ticks, the customer's
   * location and nationality where they were missing, and the next follow-up of the deal (whose one
   * task moves with it). Refused, with every reason at once, while anything the rules ask is missing.
   */
  async report(user: RequestUser, dealId: string, body: unknown, now: Date = new Date()) {
    const d = await this.deals.dealToWorkOn(user, dealId);
    const lead = await this.leadOf(d);
    if (!lead || !isOnlinePipelineDeal(d, () => lead.leadType === 'online')) {
      throw new BadRequestException('The follow-up report is for deals of the Online Pipeline. Add a General Note instead.');
    }
    const f = await this.factsOf(d, lead, now);
    const typed = reportAskOf(body);
    // What is recorded wins: the report only fills in what the customer is missing.
    const ask = { ...typed, location: f.location ?? typed.location, nationality: answered(lead.nationality) ?? typed.nationality };
    const problems = reportProblems(ask, { planStart: f.plan?.start ?? null, hasUpcomingAppointment: !!f.appointment }, now);
    if (problems.length) throw new BadRequestException({ message: problems.join(' '), problems });

    const today = bangkokToday(now);
    const planDay = dayOfPlan(f.plan?.start, today);
    const nextAt = dueAtOf(ask.next.date, ask.next.time);

    if (!answered(lead.nationality) && ask.nationality) {
      await this.prisma.customerLead.update({ where: { id: lead.id }, data: { nationality: ask.nationality } });
    }
    if (!f.location && ask.location) {
      await this.prisma.customerRecord.create({
        data: { customerLeadId: lead.id, kind: 'address', data: { locationName: ask.location }, createdById: user.id },
      });
    }
    const note = await this.prisma.customerRecord.create({
      data: {
        customerLeadId: lead.id, kind: 'conversation', createdById: user.id, dueDate: nextAt,
        data: { note: ask.note, followUpDate: ask.next.date, [REPORT_KEY]: storedReport(d.id, ask, planDay, nextAt) },
      },
    });
    const updated = await this.prisma.booking.update({ where: { id: d.id }, data: { nextFollowUpAt: nextAt } });
    await this.deals.syncFollowUpTask(user, updated).catch((e) => this.logger.warn(`syncFollowUpTask(${d.id}) after a report failed: ${(e as Error).message}`));
    void this.audit.log(user.id, 'update', 'deal', d.id, {
      action: REPORT_ACTION, recordId: note.id, line: reportLine(ask.ticks, planDay),
      changes: ['nextFollowUpAt'], before: { nextFollowUpAt: d.nextFollowUpAt }, after: { nextFollowUpAt: nextAt },
    });
    void this.audit.log(user.id, 'create', 'customer_record', note.id, { after: { kind: 'conversation', leadId: lead.id } });
    // the same as a General Note written on the customer page: last contact, next follow-up, first answer
    void this.wf?.emit('activity.logged', 'lead', lead.id, { channel: 'Other', outcome: 'Follow-up report', followUpDate: nextAt.toISOString() }, user.id);
    return { ok: true, recordId: note.id, nextFollowUpAt: nextAt, planDay };
  }

  private leadOf(d: Deal): Promise<Lead | null> {
    if (!d.leadId) return Promise.resolve(null);
    return this.prisma.customerLead.findUnique({ where: { id: d.leadId }, select: { id: true, name: true, leadType: true, nationality: true, onlineChannel: true } });
  }

  /** The plan, the days reported, the ticks so far, where the customer is, and the next open appointment. */
  private async factsOf(d: Deal, lead: Lead, now: Date) {
    const plan = (await plansOf(this.prisma, [d.id])).get(d.id) ?? null;
    const since = plan ? businessDayStart(parseDayUTC(plan.start)!) : undefined;
    const [places, notes, appointment] = await Promise.all([
      this.prisma.customerRecord.findMany({
        where: { customerLeadId: lead.id, kind: { in: ['address', 'zoho_place', 'zoho_link'] } },
        select: { kind: true, data: true }, orderBy: { createdAt: 'desc' }, take: 50,
      }),
      this.prisma.customerRecord.findMany({
        where: { customerLeadId: lead.id, kind: 'conversation', ...(since ? { createdAt: { gte: since } } : {}) },
        select: { data: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 200,
      }),
      this.prisma.appointment.findFirst({
        where: { leadId: lead.id, deletedAt: null, status: { in: OPEN_STATUSES }, apptDate: { gte: businessDay(now).dateKey } },
        orderBy: [{ apptDate: 'asc' }, { startTime: 'asc' }],
        select: { id: true, apptNo: true, apptDate: true, startTime: true, status: true },
      }),
    ]);
    const zoho = placeShown([...places].reverse().filter((p) => p.kind !== 'address'));
    return {
      plan,
      location: locationOf(places.filter((p) => p.kind === 'address'), zoho),
      reportDays: notes.map((n) => bangkokToday(n.createdAt)),
      ticks: ticksSoFar(notes.map((n) => reportOf(n.data, d.id)).filter((r) => !!r)),
      appointment: appointment
        ? { id: appointment.id, apptNo: appointment.apptNo, date: appointment.apptDate.toISOString().slice(0, 10), startTime: appointment.startTime, status: appointment.status }
        : null,
    };
  }
}

/**
 * `/deal-follow-up` rather than `/deals/...`: DealsController answers `GET /deals/:id`, and a sibling
 * route under the same prefix would depend on which controller Nest registers first (as `/holds`).
 * Staff only; the deal's own rule decides which deals, inside the service.
 */
@Controller('deal-follow-up')
export class OnlineFollowUpController {
  constructor(private readonly svc: OnlineFollowUpService) {}

  @Roles('sales', 'staff')
  @Get(':dealId')
  view(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.svc.view(user, dealId);
  }

  @Roles('sales', 'staff')
  @Post(':dealId/report')
  report(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: Record<string, unknown>) {
    return this.svc.report(user, dealId, body ?? {});
  }
}
