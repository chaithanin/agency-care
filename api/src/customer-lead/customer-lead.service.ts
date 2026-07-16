import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { VenioService } from '../venio/venio.service';
import { AuditService } from '../audit/audit.service';

const DAY = 86400000;

export type Segment =
  | 'all' | 'unassigned' | 'open_deals' | 'upcoming_followup' | 'pending_update'
  | 'ongoing' | 'not_recently_contacted' | 'incomplete_qso';

// Predicate for each smart segment (computed views, not user tags)
function segmentPredicate(seg: Segment, now: number, notContactedDays: number) {
  switch (seg) {
    case 'unassigned':
      return (c: any) => !(c.ownerIds?.length) && !c.ownerName;
    case 'open_deals':
      return (c: any) => c.status === 'active' && (c.dealStages?.length ?? 0) > 0
        && !c.dealStages.some((s: string) => /won|lost|closed|cancel/i.test(s));
    case 'upcoming_followup':
      return (c: any) => c.nextFollowUpAt && new Date(c.nextFollowUpAt).getTime() > now;
    case 'pending_update':
      return (c: any) => c.nextFollowUpAt && new Date(c.nextFollowUpAt).getTime() <= now && c.status === 'active';
    case 'ongoing':
      return (c: any) => (c.ongoingAppointments ?? 0) > 0 || (c.ongoingDealsClosed ?? 0) > 0;
    case 'not_recently_contacted':
      return (c: any) => !c.lastContactedAt || (now - new Date(c.lastContactedAt).getTime()) > notContactedDays * DAY;
    case 'incomplete_qso':
      return (c: any) => c.quotationStatus === 'incomplete' || c.salesOrderStatus === 'incomplete';
    default:
      return () => true;
  }
}

@Injectable()
export class CustomerLeadService {
  private readonly logger = new Logger(CustomerLeadService.name);
  constructor(
    private prisma: PrismaService,
    private venio: VenioService,
    private readonly audit: AuditService,
  ) {}

  // Auto-sync from Venio daily at 03:00 Bangkok (deals → CustomerLead, idempotent upsert)
  @Cron('0 3 * * *', { timeZone: 'Asia/Bangkok' })
  async autoSyncVenio() {
    try {
      const r = await this.importFromVenio();
      this.logger.log(`Venio auto-sync: imported/updated ${r.imported ?? 0} customers`);
    } catch (e) {
      this.logger.warn(`Venio auto-sync failed: ${(e as Error).message}`);
    }
  }

  async list(params: {
    primaryType?: string; segment?: Segment; scope?: string; employeeId?: string; teamId?: string;
    search?: string; type?: string; source?: string; owner?: string; classification?: string;
    group?: string; interestedIn?: string; status?: string; tags?: string;
    followup?: string; recent?: string; ageMin?: string; ageMax?: string;
    from?: string; to?: string; // ช่วงวันที่เพิ่มเข้าระบบ
    sort?: string; dir?: string; page?: string; limit?: string;
  }) {
    const where: Prisma.CustomerLeadWhereInput = {};
    if (params.primaryType && params.primaryType !== 'all') where.primaryType = params.primaryType;

    // scope: me / team / company
    if (params.scope === 'me' && params.employeeId) where.ownerIds = { has: params.employeeId };
    else if (params.scope === 'team' && params.teamId) where.teamId = params.teamId;

    // multi-select filters (comma separated → in)
    const inList = (v?: string) => (v ? v.split(',').filter(Boolean) : undefined);
    const st = inList(params.status);
    if (st?.length) where.status = { in: st };
    const types = inList(params.type);
    if (types?.length) where.companyType = { in: types };
    const sources = inList(params.source);
    if (sources?.length) where.source = { in: sources };
    const groups = inList(params.group);
    if (groups?.length) where.group = { in: groups };
    // Venio "Classification" filter = language/nationality → maps to languageTag
    const classes = inList(params.classification);
    if (classes?.length) where.languageTag = { in: classes };
    const owners = inList(params.owner);
    if (owners?.length) where.ownerIds = { hasSome: owners };
    const tags = inList(params.tags);
    if (tags?.length) where.tags = { hasSome: tags };
    if (params.interestedIn) where.interestedIn = { contains: params.interestedIn, mode: 'insensitive' };
    if (params.search) {
      const q = params.search;
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
        { mobile: { contains: q } },
        { agencyName: { contains: q, mode: 'insensitive' } },
        { interestedIn: { contains: q, mode: 'insensitive' } },
      ];
    }

    // Age (relationship length in months) → createdAt range
    const now = Date.now();
    const MONTH = 30 * 86400000;
    if (params.ageMin || params.ageMax) {
      const gte = params.ageMax ? new Date(now - Number(params.ageMax) * MONTH) : undefined;
      const lte = params.ageMin ? new Date(now - Number(params.ageMin) * MONTH) : undefined;
      where.createdAt = { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
    }

    // ช่วงวันที่ที่เพิ่มเข้าระบบ — ต้อง merge กับ createdAt ของ age filter ข้างบน ไม่ใช่เขียนทับ
    // ไม่งั้นใช้ทั้งสองพร้อมกันแล้วอันหนึ่งจะหายเงียบ ๆ
    const fromDate = params.from ? new Date(`${params.from}T00:00:00.000Z`) : undefined;
    const toDate = params.to ? new Date(`${params.to}T23:59:59.999Z`) : undefined;
    if (fromDate || toDate) {
      where.createdAt = {
        ...((where.createdAt as object) ?? {}),
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toDate ? { lte: toDate } : {}),
      };
    }

    let rows: any[] = await this.prisma.customerLead.findMany({ where, take: 3000 });

    // ── Merge Agencies as customer rows (sync with the Agency Activity Report) ──
    // Agencies without an active seller assignment become "unassigned" here, so /customers
    // and /reports show the same set. Only when the primary tab is All or Agency.
    const includeAgencies = !params.primaryType || params.primaryType === 'all' || params.primaryType === 'agency';
    if (includeAgencies && params.scope !== 'me' && params.scope !== 'team') {
      const seenAgencyIds = new Set(rows.map((r) => r.agencyId).filter(Boolean));
      const seenNames = new Set(rows.map((r) => (r.name ?? '').trim().toLowerCase()).filter(Boolean));
      const agencies = await this.prisma.agency.findMany({
        // agency ถูกดึงมาคนละ query กับ customerLead — ต้องกรองวันที่ด้วย
        // ไม่งั้นผู้ใช้กรองช่วงวันแล้ว agency ยังโผล่มาครบ ตัวเลขจะไม่ตรงกับที่กรอง
        where: {
          status: 'active',
          ...(fromDate || toDate
            ? { createdAt: { ...(fromDate ? { gte: fromDate } : {}), ...(toDate ? { lte: toDate } : {}) } }
            : {}),
        },
        select: {
          id: true, name: true, phone: true, status: true, zone: true,
          gradeRelationship: true, lastVisitAt: true, createdAt: true, updatedAt: true,
          assignments: { where: { isActive: true }, select: { employee: { select: { id: true, name: true } } } },
        },
        take: 3000,
      });
      const q = params.search?.toLowerCase();
      for (const a of agencies) {
        if (seenAgencyIds.has(a.id)) continue;
        if (seenNames.has((a.name ?? '').trim().toLowerCase())) continue;
        if (q && !(a.name?.toLowerCase().includes(q) || a.phone?.includes(params.search ?? ''))) continue;
        const ownerIds = a.assignments.map((x) => x.employee.id);
        const ownerName = a.assignments.map((x) => x.employee.name).join(', ') || null;
        rows.push({
          id: `ag:${a.id}`, name: a.name, companyType: null, languageTag: null,
          primaryType: 'agency', status: a.status === 'active' ? 'active' : (a.status ?? 'active'),
          ownerIds, ownerName, dealStages: [], interestedIn: null, source: 'Agency',
          group: null, classification: null, tags: a.gradeRelationship ? [`Grade ${a.gradeRelationship}`] : [],
          phone: a.phone ?? null, mobile: null, email: null, latitude: null, longitude: null,
          satisfactionScore: null, nextFollowUpAt: null, lastContactedAt: a.lastVisitAt ?? null,
          lostReason: null, closedAt: null, ongoingAppointments: 0, ongoingDealsClosed: 0,
          conversationsThisYear: 0, appointmentsThisYear: 0, quotationStatus: 'none', salesOrderStatus: 'none',
          dealValue: null, agencyId: a.id, agencyName: a.name, venioDealNo: null, teamId: null,
          createdAt: a.createdAt, updatedAt: a.updatedAt,
        });
      }
    }

    // Customer Follow-up filter — days since last contact (or 'none' = no next follow-up)
    if (params.followup && params.followup !== 'all') {
      if (params.followup === 'none') rows = rows.filter((r) => !r.nextFollowUpAt);
      else {
        const d = Number(params.followup);
        rows = rows.filter((r) => !r.lastContactedAt || (now - new Date(r.lastContactedAt).getTime()) > d * 86400000);
      }
    }
    // Customer Filter — recent activity
    if (params.recent && params.recent !== 'all') {
      const within = (t?: Date | null) => t && (now - new Date(t).getTime()) < 14 * 86400000;
      if (params.recent === 'created') rows = rows.filter((r) => within(r.createdAt));
      else if (params.recent === 'modified') rows = rows.filter((r) => within(r.updatedAt));
      else if (params.recent === 'never_visited') rows = rows.filter((r) => !r.lastContactedAt);
      else {
        // recently_<kind>: has a customer_record of that kind created in last 14 days
        const kind = params.recent.replace('recently_', '');
        const recs = await this.prisma.customerRecord.findMany({
          where: { kind, createdAt: { gte: new Date(now - 14 * 86400000) } },
          select: { customerLeadId: true },
        });
        const ids = new Set(recs.map((r) => r.customerLeadId));
        rows = rows.filter((r) => ids.has(r.id));
      }
    }

    const notContactedDays = 30;

    // segment counts over the filtered base set
    const SEGMENTS: Segment[] = ['all', 'unassigned', 'open_deals', 'upcoming_followup', 'pending_update', 'ongoing', 'not_recently_contacted', 'incomplete_qso'];
    const counts: Record<string, number> = {};
    for (const s of SEGMENTS) counts[s] = rows.filter(segmentPredicate(s, now, notContactedDays)).length;

    // apply active segment
    const seg = (params.segment ?? 'all') as Segment;
    let filtered = rows.filter(segmentPredicate(seg, now, notContactedDays));

    // sort
    const dir = params.dir === 'asc' ? 1 : -1;
    const sort = params.sort ?? 'updatedAt';
    filtered.sort((a: any, b: any) => {
      let av: any = a[sort]; let bv: any = b[sort];
      if (sort === 'nextFollowUpAt' || sort === 'updatedAt' || sort === 'createdAt' || sort === 'lastContactedAt') {
        av = av ? new Date(av).getTime() : 0; bv = bv ? new Date(bv).getTime() : 0;
      }
      if (av == null) av = ''; if (bv == null) bv = '';
      return av < bv ? -dir : av > bv ? dir : 0;
    });

    const page = Math.max(1, Number(params.page ?? 1));
    const limit = Math.min(200, Number(params.limit ?? 50));
    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);

    return { total, page, limit, counts, items };
  }

  get(id: string) {
    return this.prisma.customerLead.findUnique({ where: { id } });
  }

  async create(dto: any, userId?: string) {
    const d = this.clean(dto);
    // Company is optional — a Lead can be an individual. Derive the display name.
    const fullName = [d.firstName, d.lastName].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
    if (!d.name || !String(d.name).trim()) d.name = fullName || d.companyName || '';
    if (!d.name) throw new BadRequestException('First name or company name is required');
    if (!d.phone && !d.mobile && !d.email) throw new BadRequestException('At least one of phone or email is required');
    const created = await this.prisma.customerLead.create({ data: d });
    void this.audit.log(userId, 'create', 'customer_lead', created.id, {
      after: { name: created.name, primaryType: created.primaryType },
    });
    return created;
  }

  async update(id: string, dto: any, userId?: string) {
    // #5 ปิด Lead → ต้องมีเหตุผล (Closed Reason) + บันทึกเวลา
    const isClosing = dto.status && ['closed', 'ended', 'lost'].includes(dto.status);
    if (isClosing) {
      if (!dto.lostReason) {
        const cur = await this.prisma.customerLead.findUnique({ where: { id }, select: { lostReason: true } });
        if (!cur?.lostReason) throw new BadRequestException('กรุณาระบุเหตุผลที่ปิด/เสียโอกาส (Closed Reason)');
      }
      if (!dto.closedAt) dto.closedAt = new Date();
    }
    const updated = await this.prisma.customerLead.update({ where: { id }, data: this.clean(dto) });
    const changes: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(dto)) {
      changes[k] = v instanceof Date ? v.toISOString() : v;
    }
    void this.audit.log(userId, 'update', 'customer_lead', id, {
      changes,
      ...(isClosing
        ? { closed: true, status: updated.status, lostReason: dto.lostReason ?? updated.lostReason }
        : {}),
    });
    return updated;
  }

  async delete(id: string, userId?: string) {
    const before = await this.prisma.customerLead.findUnique({ where: { id }, select: { name: true } });
    const deleted = await this.prisma.customerLead.delete({ where: { id } });
    void this.audit.log(userId, 'delete', 'customer_lead', id, {
      before: { name: before?.name },
    });
    return deleted;
  }

  // ── per-customer sub-records (contact/address/task/conversation/deal/...) ──
  listRecords(customerLeadId: string, kind?: string) {
    return this.prisma.customerRecord.findMany({
      where: { customerLeadId, ...(kind ? { kind } : {}) },
      orderBy: { createdAt: 'desc' },
    });
  }

  createRecord(customerLeadId: string, userId: string, dto: { kind: string; data?: any; status?: string; dueDate?: string }) {
    return this.prisma.customerRecord.create({
      data: {
        customerLeadId, kind: dto.kind, data: dto.data ?? {}, status: dto.status,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined, createdById: userId,
      },
    });
  }

  updateRecord(recordId: string, dto: { data?: any; status?: string; dueDate?: string }) {
    return this.prisma.customerRecord.update({
      where: { id: recordId },
      data: {
        ...(dto.data !== undefined ? { data: dto.data } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.dueDate !== undefined ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null } : {}),
      },
    });
  }

  deleteRecord(recordId: string) {
    return this.prisma.customerRecord.delete({ where: { id: recordId } });
  }

  // Global contacts list (all customer_records of kind 'contact', joined with company name)
  async allContacts(params: { search?: string; owner?: string }) {
    // 1) ผู้ติดต่อรายบุคคล (CustomerRecord kind='contact' — สร้างเอง/import จาก Venio)
    const recs = await this.prisma.customerRecord.findMany({
      where: { kind: 'contact' }, orderBy: { updatedAt: 'desc' }, take: 2000,
    });
    const leadIds = [...new Set(recs.map((r) => r.customerLeadId))];
    const leads = await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, ownerIds: true } });
    const leadMap = new Map(leads.map((l) => [l.id, l]));
    const personRows = recs.map((r) => {
      const d: any = r.data ?? {};
      const lead = leadMap.get(r.customerLeadId);
      return {
        id: r.id, customerLeadId: r.customerLeadId, agencyId: null as string | null,
        name: d.name ?? '', position: d.position ?? '', phone: d.phone ?? '', mobile: d.mobile ?? '',
        email: d.email ?? '', birthdate: d.birthdate ?? '', tags: d.tags ?? [],
        company: lead?.name ?? '', ownerIds: lead?.ownerIds ?? [], updatedAt: r.updatedAt as Date | null,
      };
    });

    // 2) ผู้ติดต่อจาก Agency (ร้านที่มีเบอร์/อีเมล/ผู้จัดการ) — ข้อมูลติดต่อหลักของแต่ละร้าน
    const agencies = await this.prisma.agency.findMany({
      where: { status: 'active', OR: [{ phone: { not: null } }, { email: { not: null } }, { managerName: { not: null } }] },
      select: {
        id: true, name: true, code: true, managerName: true, ownerName: true, phone: true, email: true, lineId: true, updatedAt: true,
        assignments: { where: { isActive: true }, select: { employeeId: true } },
      },
      orderBy: { name: 'asc' }, take: 3000,
    });
    const agencyRows = agencies.map((a) => ({
      id: `ag-${a.id}`, customerLeadId: '', agencyId: a.id,
      name: a.managerName ?? a.ownerName ?? a.name, position: a.managerName ? 'ผู้จัดการร้าน' : 'ผู้ติดต่อร้าน (Agency)',
      phone: a.phone ?? '', mobile: '', email: a.email ?? '', birthdate: '',
      tags: [a.code, ...(a.lineId ? ['LINE'] : [])].filter(Boolean) as string[],
      company: a.name, ownerIds: a.assignments.map((x) => x.employeeId), updatedAt: a.updatedAt as Date | null,
    }));

    let rows: any[] = [...personRows, ...agencyRows];
    if (params.search) {
      const q = params.search.toLowerCase();
      rows = rows.filter((r) => [r.name, r.company, r.phone, r.mobile, r.email, r.position].some((v) => String(v).toLowerCase().includes(q)));
    }
    if (params.owner) rows = rows.filter((r) => r.ownerIds.includes(params.owner!));
    return rows;
  }

  // counts per kind (for tab badges on the detail page)
  async recordCounts(customerLeadId: string) {
    const grouped = await this.prisma.customerRecord.groupBy({
      by: ['kind'], where: { customerLeadId }, _count: { _all: true },
    });
    return Object.fromEntries(grouped.map((g) => [g.kind, g._count._all]));
  }

  // quick "log contact" — bumps lastContactedAt and optionally sets next follow-up
  async logContact(id: string, nextFollowUpAt?: string) {
    return this.prisma.customerLead.update({
      where: { id },
      data: { lastContactedAt: new Date(), ...(nextFollowUpAt ? { nextFollowUpAt: new Date(nextFollowUpAt) } : {}) },
    });
  }

  private clean(dto: any) {
    const d: any = { ...dto };
    delete d.id; delete d.createdAt; delete d.updatedAt;
    for (const k of ['nextFollowUpAt', 'lastContactedAt']) if (d[k]) d[k] = new Date(d[k]);
    return d;
  }

  // Seed / refresh CustomerLeads from Venio deals (each deal = a buyer under an agency)
  async importFromVenio() {
    let deals: any[] = [];
    try { const r = await this.venio.fetchDeals(); deals = r.deals ?? []; } catch { return { imported: 0, error: 'venio unavailable' }; }
    // map agency code → agency id/name
    const agencies = await this.prisma.agency.findMany({ select: { id: true, code: true, name: true } });
    const byCode = new Map(agencies.map((a) => [a.code, a]));
    let imported = 0;
    for (const d of deals) {
      if (!d.no) continue;
      const ag = d.customerCode ? byCode.get(d.customerCode) : undefined;
      const stage = d.stage ? [d.stage] : [];
      const primaryType = d.probability >= 50 ? 'customer' : d.probability > 0 ? 'prospect' : 'lead';
      await this.prisma.customerLead.upsert({
        where: { venioDealNo: d.no },
        create: {
          name: d.name || d.customerName || d.no,
          venioDealNo: d.no,
          primaryType,
          status: 'active',
          dealStages: stage,
          ownerName: d.seller || undefined,
          dealValue: d.value || undefined,
          agencyId: ag?.id, agencyName: ag?.name ?? d.customerName,
          nextFollowUpAt: d.expectedCloseDate ? new Date(d.expectedCloseDate) : undefined,
          source: 'venio',
        },
        update: {
          dealStages: stage,
          dealValue: d.value || undefined,
          ownerName: d.seller || undefined,
          agencyId: ag?.id, agencyName: ag?.name ?? d.customerName,
          primaryType,
        },
      }).then(() => { imported++; }).catch(() => {});
    }
    return { imported };
  }
}
