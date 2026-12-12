import { ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { WorkVisibilityService, type EmployeeHolder } from '../common/work-visibility';
import { CustomerSightService, type Sight } from '../common/customer-sight';
import type { RoleHolder } from '../common/role-access';
import { newestReport, shortenReport } from '../deals/seller-report';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { stripSystemFields } from '../common/sanitize';
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';

/** The signed-in person a read is for. */
export type AcquisitionViewer = RoleHolder & EmployeeHolder;

export const NOT_YOUR_ACQUISITION_LEAD = 'This prospective agency is not yours. Ask a manager to assign it to you.';

/**
 * Prospective agencies in sight (owner, 2026-12-10: "every seller can only see this customer and
 * agency list"). A manager, super_admin or admin: every one. Anybody else: the ones assigned to them
 * (`assignedToId`, an EMPLOYEE id) or that they recorded (`recordedById`, a USER id) - and, for the
 * leader set on a team, their team's. A recruiting lead has no deal yet, so deals do not widen it.
 * `null` = no limit.
 */
export function acquisitionSightWhere(s: Sight): Prisma.AgencyLeadWhereInput | null {
  if (s.all) return null;
  const or: Prisma.AgencyLeadWhereInput[] = [{ recordedById: { in: s.userIds } }];
  if (s.employeeIds.length) or.push({ assignedToId: { in: s.employeeIds } });
  return { OR: or };
}

const STEP_ORDER = [
  'new_lead', 'assigned', 'qualification', 'contacted', 'appointment',
  'site_visit', 'evaluation', 'approval', 'agreement', 'onboarding',
  'training', 'marketing_support', 'first_sale', 'active_agency',
];

@Injectable()
export class AcquisitionService {
  // AuditService is optional so the specs that build this with a fake database keep working.
  constructor(private prisma: PrismaService, @Optional() private audit?: AuditService) {}

  /**
   * One History row per staff step on a recruiting lead (owner, 2026-12-01: "whom edit information
   * or add new information"). The lead's own name is the subject; a step that moves the pipeline
   * says from which stage to which. Never the lead's phone, email or social links. Fire-and-forget.
   */
  private audited(
    actorId: string | undefined, action: 'create' | 'update' | 'assign',
    lead: { id: string; agencyName?: string | null; status?: string | null } | null | undefined,
    meta: Record<string, unknown>, nextStatus?: string | null,
  ) {
    if (!actorId || !lead?.id) return;
    const moved = nextStatus && nextStatus !== lead.status
      ? { changes: ['status'], before: { status: lead.status ?? null }, after: { status: nextStatus } }
      : {};
    void this.audit?.log(actorId, action, 'agency_lead', lead.id, { name: lead.agencyName ?? null, ...moved, ...meta })?.catch(() => {});
  }

  /** Built here rather than injected, so the specs that build this with a fake database keep working. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  private async scopeFor(viewer?: AcquisitionViewer): Promise<Prisma.AgencyLeadWhereInput | null> {
    if (!viewer) return null; // internal callers
    return acquisitionSightWhere(await this.sight.sightFor(viewer, { deals: false }));
  }

  /** Lead fields that are contact details: a History entry names them as changed, never copies them. */
  private static readonly CONTACT_FIELDS = ['phone', 'email', 'facebook', 'website', 'contactPerson'];

  async list(query: { status?: string; assignedTo?: string; search?: string; from?: string; to?: string }, viewer?: AcquisitionViewer) {
    const where: any = {};
    // In an AND, so the search's OR below cannot replace it (2026-12-10)
    const scoped = await this.scopeFor(viewer);
    if (scoped) where.AND = [scoped];
    if (query.status && query.status !== 'all') where.status = query.status;
    if (query.assignedTo) where.assignedToId = query.assignedTo;
    if (query.search) {
      where.OR = [
        { agencyName: { contains: query.search, mode: 'insensitive' } },
        { contactPerson: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
      ];
    }
    const created = businessInstants(dayRangeFilter(query.from, query.to)); // createdAt is a timestamp
    if (created) where.createdAt = created;
    const rows = await this.prisma.agencyLead.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        assignedTo: { select: { id: true, name: true, code: true } },
        recordedBy: { select: { id: true, name: true } },
        _count: { select: { contacts: true, appointments: true, siteVisits: true } },
        // the newest of each with something written, for the card's seller report (2026-12-08)
        // a few of each, because a call saved with an empty note must not hide the report before it
        contacts: { where: { AND: [{ notes: { not: null } }, { notes: { not: '' } }] }, orderBy: [{ contactDate: 'desc' }, { createdAt: 'desc' }], take: 5, select: { contactDate: true, notes: true } },
        siteVisits: { where: { AND: [{ report: { not: null } }, { report: { not: '' } }] }, orderBy: { createdAt: 'desc' }, take: 5, select: { visitedAt: true, createdAt: true, report: true } },
      },
    });
    // `contacts` and `siteVisits` stay off the list rows: the lead's own page has them all
    return rows.map(({ contacts, siteVisits, ...lead }) => {
      const c = contacts?.find((x) => x.notes?.trim());
      const v = siteVisits?.find((x) => x.report?.trim());
      const found = newestReport([
        c ? { kind: 'conversation', text: c.notes?.trim() ?? '', at: c.contactDate, byId: null } : null,
        v ? { kind: 'visit', text: v.report?.trim() ?? '', at: v.visitedAt ?? v.createdAt, byId: null } : null,
      ]);
      return { ...lead, latestReport: found ? { kind: found.kind, text: shortenReport(found.text), at: found.at } : null };
    });
  }

  async create(userId: string, dto: any) {
    const created = await this.prisma.agencyLead.create({
      data: {
        agencyName: dto.agencyName,
        contactPerson: dto.contactPerson,
        phone: dto.phone,
        email: dto.email,
        province: dto.province,
        facebook: dto.facebook,
        website: dto.website,
        source: dto.source ?? 'walk_in',
        notes: dto.notes,
        recordedById: userId,
        assignedToId: dto.assignedToId || null,
        assignedAt: dto.assignedToId ? new Date() : null,
        status: dto.assignedToId ? 'assigned' : 'new_lead',
      },
    });
    this.audited(userId, 'create', created, { after: { name: created?.agencyName ?? dto.agencyName ?? null, source: created?.source ?? null, status: created?.status ?? null } });
    return created;
  }

  /** `GET /acquisition/leads/:id`: {@link findOne}, refused unless the lead is in the caller's sight. */
  async open(id: string, viewer: AcquisitionViewer) {
    const lead = await this.findOne(id);
    await this.assertInSight(id, viewer);
    return lead;
  }

  /**
   * Refuse a lead outside the caller's sight (403), before any `:id` route reads or writes it (owner,
   * 2026-12-10: a seller works their own prospective agencies, a manager every one). Every write here
   * answers with the lead's row - its phone, email and notes - so a write left open was a read left
   * open too, as well as a way to move or reassign another seller's lead. No viewer = an in-process
   * caller, not limited; a lead that does not exist is the route's own 404.
   */
  async assertInSight(id: string, viewer?: AcquisitionViewer): Promise<void> {
    const scoped = await this.scopeFor(viewer);
    if (!scoped) return;
    if (await this.prisma.agencyLead.findFirst({ where: { AND: [{ id }, scoped] }, select: { id: true } })) return;
    const exists = await this.prisma.agencyLead.findFirst({ where: { id }, select: { id: true } });
    throw exists ? new ForbiddenException(NOT_YOUR_ACQUISITION_LEAD) : new NotFoundException('Lead not found');
  }

  async findOne(id: string) {
    const lead = await this.prisma.agencyLead.findUnique({
      where: { id },
      include: {
        assignedTo: { select: { id: true, name: true, code: true } },
        recordedBy: { select: { id: true, name: true } },
        contacts: { orderBy: { createdAt: 'desc' } },
        appointments: { orderBy: { apptDate: 'asc' } },
        siteVisits: { orderBy: { createdAt: 'desc' } },
        marketingItems: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
  }

  async update(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    // Mass-assignment guard: strip system-managed + ownership fields a client must not set.
    const data = stripSystemFields(dto, ['recordedById', 'assignedAt', 'assignedToId']);
    const updated = await this.prisma.agencyLead.update({ where: { id }, data });
    const was = lead as unknown as Record<string, unknown>;
    const changed = Object.keys(data ?? {}).filter((k) => {
      const v = (data as Record<string, unknown>)[k];
      if (v === undefined || (v !== null && typeof v === 'object' && !(v instanceof Date))) return false;
      return String(was[k] ?? '') !== String(v ?? '');
    });
    const shown = changed.filter((k) => !AcquisitionService.CONTACT_FIELDS.includes(k));
    this.audited(actorId, 'update', lead, {
      changes: changed,
      before: Object.fromEntries(shown.map((k) => [k, was[k] ?? null])),
      after: Object.fromEntries(shown.map((k) => [k, (data as Record<string, unknown>)[k] ?? null])),
    }, (data as Record<string, unknown>)?.status as string | undefined);
    return updated;
  }

  async assign(id: string, employeeId: string, actorId?: string) {
    const lead = await this.findOne(id);
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        assignedToId: employeeId || null,
        assignedAt: employeeId ? new Date() : null,
        status: employeeId ? 'assigned' : 'new_lead',
      },
    });
    this.audited(actorId, employeeId ? 'assign' : 'update', lead, {
      changes: ['assignedToId'], before: { assignedToId: lead.assignedToId ?? null }, after: { assignedToId: employeeId || null },
    });
    return written;
  }

  async saveQualification(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const nextStatus = dto.result === 'qualified' ? 'qualification' : (dto.result === 'not_qualified' ? 'not_qualified' : 'qualification');
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        qualResult: dto.result,
        qualHasOffice: dto.hasOffice,
        qualAgentCount: dto.agentCount ? parseInt(dto.agentCount) : undefined,
        qualPropertyType: dto.propertyType,
        qualDoesMarketing: dto.doesMarketing,
        qualHasPotential: dto.hasPotential,
        qualServiceArea: dto.serviceArea,
        qualNotes: dto.notes,
        qualifiedAt: new Date(),
        status: nextStatus,
      },
    });
    this.audited(actorId, 'update', lead, { note: `qualification saved: ${dto.result ?? 'no result'}` }, nextStatus);
    return written;
  }

  async addContact(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const [contact] = await this.prisma.$transaction([
      this.prisma.leadContact.create({
        data: {
          leadId: id,
          contactDate: new Date(dto.contactDate),
          result: dto.result,
          contactedBy: dto.contactedBy,
          notes: dto.notes,
        },
      }),
      this.prisma.agencyLead.update({
        where: { id },
        data: {
          status: dto.result === 'not_interested' ? 'not_qualified' : 'contacted',
        },
      }),
    ]);
    this.audited(actorId, 'update', lead, { note: `contact logged: ${dto.result ?? ''}`.trim() }, dto.result === 'not_interested' ? 'not_qualified' : 'contacted');
    return contact;
  }

  async addAppointment(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const [appt] = await this.prisma.$transaction([
      this.prisma.leadAppointmentEntry.create({
        data: {
          leadId: id,
          type: dto.type,
          apptDate: new Date(dto.apptDate),
          location: dto.location,
          attendees: dto.attendees,
          notes: dto.notes,
        },
      }),
      this.prisma.agencyLead.update({ where: { id }, data: { status: 'appointment' } }),
    ]);
    this.audited(actorId, 'update', lead, { note: `appointment added: ${dto.type ?? ''} ${String(dto.apptDate ?? '').slice(0, 10)}`.trim() }, 'appointment');
    return appt;
  }

  async addSiteVisit(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const [visit] = await this.prisma.$transaction([
      this.prisma.leadSiteVisit.create({
        data: {
          leadId: id,
          visitedAt: dto.visitedAt ? new Date(dto.visitedAt) : new Date(),
          latitude: dto.latitude ? parseFloat(dto.latitude) : undefined,
          longitude: dto.longitude ? parseFloat(dto.longitude) : undefined,
          report: dto.report,
          aiSummary: dto.aiSummary,
        },
      }),
      this.prisma.agencyLead.update({ where: { id }, data: { status: 'site_visit' } }),
    ]);
    this.audited(actorId, 'update', lead, { note: 'site visit recorded' }, 'site_visit');
    return visit;
  }

  async saveEvaluation(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const scores = [dto.relationship, dto.businessPotential, dto.marketing,
      dto.location, dto.salesTeam, dto.financial, dto.competition].map(Number);
    const total = scores.reduce((a, b) => a + (b || 0), 0);
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        evalRelationship: scores[0],
        evalBusinessPotential: scores[1],
        evalMarketing: scores[2],
        evalLocation: scores[3],
        evalSalesTeam: scores[4],
        evalFinancial: scores[5],
        evalCompetition: scores[6],
        evalTotalScore: total,
        evalNotes: dto.notes,
        evaluatedAt: new Date(),
        status: 'evaluation',
      },
    });
    this.audited(actorId, 'update', lead, { note: `evaluation saved: total ${total}` }, 'evaluation');
    return written;
  }

  async saveApproval(id: string, userId: string, dto: any) {
    const lead = await this.findOne(id);
    const nextStatus = dto.decision === 'approved' ? 'agreement' : 'rejected';
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        approvalDecision: dto.decision,
        approvalNotes: dto.notes,
        approvedById: dto.decision === 'approved' ? userId : undefined,
        approvedAt: dto.decision === 'approved' ? new Date() : undefined,
        rejectReason: dto.rejectReason,
        status: nextStatus,
      },
    });
    this.audited(userId, 'update', lead, {
      note: `decision: ${dto.decision ?? 'none'}`, ...(dto.rejectReason ? { reason: String(dto.rejectReason) } : {}),
    }, nextStatus);
    return written;
  }

  async saveAgreement(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        agreementNo: dto.agreementNo,
        agreementStart: dto.startDate ? new Date(dto.startDate) : undefined,
        agreementEnd: dto.endDate ? new Date(dto.endDate) : undefined,
        agreementUrl: dto.contractUrl,
        agreementSigned: dto.signed ?? false,
        status: 'onboarding',
      },
    });
    this.audited(actorId, 'update', lead, { note: `agreement saved${dto.agreementNo ? ` (${dto.agreementNo})` : ''}${dto.signed ? ', signed' : ''}` }, 'onboarding');
    return written;
  }

  async saveOnboarding(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const allDone = Object.values(dto.checklist ?? {}).every(Boolean);
    const ticked = Object.values(dto.checklist ?? {}).filter(Boolean).length;
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        onboardingChecklist: dto.checklist,
        onboardingDoneAt: allDone ? new Date() : undefined,
        status: allDone ? 'training' : 'onboarding',
      },
    });
    this.audited(actorId, 'update', lead, { note: `onboarding checklist ${ticked} of ${Object.keys(dto.checklist ?? {}).length} done` }, allDone ? 'training' : 'onboarding');
    return written;
  }

  async saveTraining(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        trainingDate: dto.date ? new Date(dto.date) : undefined,
        trainingTopics: dto.topics,
        trainingTrainer: dto.trainer,
        trainingScore: dto.score ? parseInt(dto.score) : undefined,
        trainingCertified: dto.certified ?? false,
        status: 'marketing_support',
      },
    });
    this.audited(actorId, 'update', lead, { note: `training saved${dto.certified ? ', certified' : ''}` }, 'marketing_support');
    return written;
  }

  async addMarketingItem(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const written = await this.prisma.leadMarketingItem.create({
      data: {
        leadId: id,
        type: dto.type,
        quantity: dto.quantity ? parseInt(dto.quantity) : undefined,
        notes: dto.notes,
        deliveredAt: dto.deliveredAt ? new Date(dto.deliveredAt) : undefined,
      },
    });
    this.audited(actorId, 'update', lead, { note: `marketing support added: ${dto.type ?? ''}`.trim() });
    return written;
  }

  async recordFirstSale(id: string, dto: any, actorId?: string) {
    const lead = await this.findOne(id);
    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: {
        firstSaleDate: dto.date ? new Date(dto.date) : new Date(),
        firstSaleProject: dto.project,
        firstSaleUnits: dto.units ? parseInt(dto.units) : undefined,
        firstSaleValue: dto.value ? parseFloat(dto.value) : undefined,
        status: 'active_agency',
      },
    });
    this.audited(actorId, 'update', lead, { note: `first sale recorded${dto.project ? `: ${dto.project}` : ''}` }, 'active_agency');
    return written;
  }

  /**
   * The Dashboard tab's figures, over the leads in the caller's sight (owner, 2026-12-10). They were
   * the whole company's beside a list that is the seller's own, so the two tabs disagreed and every
   * seller read the company's recruiting counts.
   */
  async dashboard(viewer?: AcquisitionViewer) {
    const scoped = await this.scopeFor(viewer);
    const all = await this.prisma.agencyLead.findMany({ ...(scoped ? { where: scoped } : {}), select: { status: true, createdAt: true } });
    const byStatus: Record<string, number> = {};
    for (const s of STEP_ORDER) byStatus[s] = 0;
    byStatus['not_qualified'] = 0;
    byStatus['rejected'] = 0;
    for (const l of all) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;

    const total = all.length;
    const active = byStatus['active_agency'] ?? 0;
    const convRate = total > 0 ? Math.round((active / total) * 100) : 0;

    // monthly new leads (last 6 months)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    const recent = all.filter(l => l.createdAt >= sixMonthsAgo);
    const monthly: Record<string, number> = {};
    for (const l of recent) {
      const key = bangkokToday(l.createdAt).slice(0, 7); // the Bangkok month of a timestamp
      monthly[key] = (monthly[key] ?? 0) + 1;
    }

    return { total, active, convRate, byStatus, monthly };
  }

  async employees() {
    return this.prisma.employee.findMany({
      where: { isActive: true, position: 'sales' },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    });
  }

  async updateLeadStatus(id: string, newStatus: string, actorId?: string) {
    const lead = await this.prisma.agencyLead.findUnique({ where: { id } });
    if (!lead) throw new Error('Lead not found');

    const written = await this.prisma.agencyLead.update({
      where: { id },
      data: { status: newStatus },
      include: {
        assignedTo: true,
        recordedBy: true,
        contacts: true,
        appointments: true,
        siteVisits: true,
        marketingItems: true,
      },
    });
    this.audited(actorId, 'update', lead, {}, newStatus);
    return written;
  }
}
