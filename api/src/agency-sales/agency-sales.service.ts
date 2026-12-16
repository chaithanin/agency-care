import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { dayRangeFilter } from '../common/day-range';
import { calcAgencyScore } from '../agency/agency.service';
import type { RequestUser } from '../common/current-user.decorator';
import { MangoReportError, MangoSalesReport, parseMangoSalesReport } from './mango-sales-report.parse';
import {
  AGENCY_SALES_DEFINITION, NO_AGENT_KEY, RegisterAgency, customerKey, displayAgentName, linkerFor, registerChange, summarise,
  type Linker,
} from './agency-sales.rules';
import { CommissionSettingsService } from '../commission/commission-settings.service';
import {
  COUNT_BY_LABEL, SALES_COMMISSION_DEFINITION, type AgencyFacts, type SaleRow, linkAgents, readCountBy, salesCommission,
} from './sales-commission.rules';
import { AGENCY_SALES_SEARCH_BASIS, linkedAgencyIds, salesFound, searchWords } from './agency-sales-search.rules';

const toSatang = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Math.round(Number(d) * 100));
const baht = (s: number | null | undefined) => (s == null ? null : s / 100);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** `q`: the Agency Sales search, by agency or seller (agency-sales-search.rules). */
export type SalesQuery = { project?: string; from?: string; to?: string; q?: string };
export type SalesCommissionQuery = { by?: string; from?: string; to?: string; project?: string; agencyId?: string; q?: string };

/** The audit entity for a Mango sales upload (and the customer import that reads it). */
export const AGENCY_SALE_IMPORT_ENTITY = 'agency_sale_import';

@Injectable()
export class AgencySalesService {
  // AuditService is optional so the specs that build this with a fake database keep working; the
  // commission settings likewise (without it, the same service is built on the same database).
  constructor(
    private prisma: PrismaService,
    @Optional() private audit?: AuditService,
    @Optional() private commissionSettings?: CommissionSettingsService,
  ) {}

  /**
   * History (owner, 2026-12-01). An upload, its removal and the customer import are the module's
   * own records (`agency_sale_import`); a Mango agent linked to a register agency is a fact about
   * that AGENCY, so it is written against the agency and shows on the agency's own page.
   * Counts and names only - never the report's rows, customers or prices. Fire-and-forget.
   */
  private audited(userId: string | undefined, action: 'create' | 'update' | 'delete', entity: typeof AGENCY_SALE_IMPORT_ENTITY | 'agency', id: string | undefined, meta: Record<string, unknown>) {
    if (!userId) return;
    void this.audit?.log(userId, action, entity, id, meta)?.catch(() => {});
  }

  private parse(file?: { buffer?: Buffer; originalname?: string }): MangoSalesReport {
    if (!file?.buffer?.length) throw new BadRequestException('Choose the Mango sales report file to upload.');
    try {
      return parseMangoSalesReport(file.buffer);
    } catch (e) {
      if (e instanceof MangoReportError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** The upload each project currently shows: its most recent one. */
  private async currentImports() {
    const all = await this.prisma.agencySaleImport.findMany({ orderBy: { createdAt: 'desc' } });
    const seen = new Set<string>();
    return all.filter((i) => (seen.has(i.project) ? false : (seen.add(i.project), true)));
  }

  /**
   * What an upload WOULD do, without doing it: per project, the rows and units in the file next to
   * what the page shows now. The page asks before replacing a project's figures, because a report
   * exported with a narrower date filter than last time would otherwise quietly shrink history.
   */
  async preview(file?: { buffer?: Buffer; originalname?: string }) {
    const report = this.parse(file);
    const current = new Map((await this.currentImports()).map((i) => [i.project, i]));
    return {
      fileName: file?.originalname ?? '',
      projects: report.projects.map((p) => {
        const rows = report.rows.filter((r) => r.project === p);
        const now = current.get(p);
        return {
          project: p,
          rows: rows.length,
          units: rows.reduce((s, r) => s + r.units, 0),
          firstSale: rows.reduce((m, r) => (r.bookDate < m ? r.bookDate : m), rows[0].bookDate),
          lastSale: rows.reduce((m, r) => (r.bookDate > m ? r.bookDate : m), rows[0].bookDate),
          current: now ? { rows: now.rowCount, units: now.units, uploadedAt: now.createdAt, uploadedByName: now.uploadedByName } : null,
        };
      }),
    };
  }

  async upload(file: { buffer?: Buffer; originalname?: string } | undefined, user: RequestUser) {
    const report = this.parse(file);
    const fileName = (file?.originalname ?? 'mango-report.xls').slice(0, 200);
    const created = await this.prisma.$transaction(async (tx) => {
      const out: { id: string; project: string; rows: number; units: number }[] = [];
      for (const project of report.projects) {
        const rows = report.rows.filter((r) => r.project === project);
        const units = rows.reduce((s, r) => s + r.units, 0);
        const imp = await tx.agencySaleImport.create({
          data: { project, fileName, rowCount: rows.length, units, uploadedById: user.id, uploadedByName: user.name ?? null },
        });
        await tx.agencySale.createMany({
          data: rows.map((r) => ({
            importId: imp.id,
            rowNo: r.rowNo,
            project: r.project,
            building: r.building,
            unit: r.unit,
            units: r.units,
            agentCode: r.agentCode,
            agentName: r.agentName,
            customerName: r.customerName,
            customerType: r.customerType,
            unitStatus: r.unitStatus,
            bookDate: new Date(`${r.bookDate}T00:00:00Z`),
            contractDate: r.contractDate ? new Date(`${r.contractDate}T00:00:00Z`) : null,
            transferDate: r.transferDate ? new Date(`${r.transferDate}T00:00:00Z`) : null,
            price: new Prisma.Decimal(r.priceSatang).div(100),
            saleStaff: r.saleStaff,
            paidAmount: r.paidSatang == null ? null : new Prisma.Decimal(r.paidSatang).div(100),
            cancelStatus: r.cancelStatus,
            originalUnit: r.originalUnit,
          })),
        });
        out.push({ id: imp.id, project, rows: rows.length, units });
      }
      return out;
    });
    for (const c of created) {
      this.audited(user?.id, 'create', AGENCY_SALE_IMPORT_ENTITY, c.id, { name: fileName, project: c.project, rows: c.rows, units: c.units });
    }
    return { imports: created };
  }

  /** Every upload, newest first, marked with which ones are showing. */
  async imports() {
    const all = await this.prisma.agencySaleImport.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    const current = new Set((await this.currentImports()).map((i) => i.id));
    return all.map((i) => ({ ...i, current: current.has(i.id) }));
  }

  /** Removes one upload and its rows. If it was showing, the project's previous upload shows again. */
  async removeImport(id: string, userId?: string) {
    const imp = await this.prisma.agencySaleImport.findUnique({ where: { id } });
    if (!imp) throw new NotFoundException('That upload no longer exists.');
    await this.prisma.agencySaleImport.delete({ where: { id } });
    this.audited(userId, 'delete', AGENCY_SALE_IMPORT_ENTITY, id, { name: imp.fileName, project: imp.project, rows: imp.rowCount });
    const now = (await this.currentImports()).find((i) => i.project === imp.project) ?? null;
    return { removed: { id, project: imp.project, rows: imp.rowCount }, nowShowing: now ? { id: now.id, rows: now.rowCount, uploadedAt: now.createdAt } : null };
  }

  private async currentRows(q: SalesQuery, agentCode?: string) {
    const imports = await this.currentImports();
    const range = dayRangeFilter(q.from, q.to, 'The book date range');
    const where: Prisma.AgencySaleWhereInput = {
      importId: { in: imports.filter((i) => !q.project || i.project === q.project).map((i) => i.id) },
      ...(range ? { bookDate: range } : {}),
    };
    if (agentCode !== undefined) {
      where.AND = [agentCode === NO_AGENT_KEY ? { OR: [{ agentCode: null }, { agentCode: '' }] } : { agentCode }];
    }
    const rows = await this.prisma.agencySale.findMany({ where, orderBy: [{ bookDate: 'desc' }, { rowNo: 'asc' }] });
    return { imports, rows };
  }

  /**
   * The bookings the search finds, by agency or by seller (owner, 15 Dec #42) - agency-sales-search.rules.
   * No search, every row. The sellers read are those actively assigned to the linked register agency.
   */
  private async found<R extends { agentCode: string | null; agentName: string | null; bookDate: Date; saleStaff: string | null }>(
    rows: R[], q: string | undefined, link: Linker,
  ): Promise<R[]> {
    if (!searchWords(q).length) return rows;
    const view = rows.map((r) => ({ agentCode: r.agentCode, agentName: r.agentName, bookDate: day(r.bookDate)!, saleStaff: r.saleStaff, row: r }));
    const ids = linkedAgencyIds(view, link);
    const sellersOf = new Map<string, string[]>();
    if (ids.length) {
      const assigned = await this.prisma.agencyAssignment.findMany({
        where: { agencyId: { in: ids }, isActive: true }, select: { agencyId: true, employee: { select: { name: true } } },
      });
      for (const a of assigned) {
        if (!a.employee?.name) continue;
        sellersOf.set(a.agencyId, [...(sellersOf.get(a.agencyId) ?? []), a.employee.name]);
      }
    }
    return salesFound(view, q, link, sellersOf).map((v) => v.row);
  }

  /** One line per agency over the uploads showing now, filtered by project and book date. */
  async summary(q: SalesQuery) {
    const { imports, rows: all } = await this.currentRows(q);
    const link = await this.linker();
    // The search narrows the rows themselves, so the tiles (totals), the lines and each line's
    // bookings are the same found rows (owner, 15 Dec #42: the tiles follow the search).
    const rows = await this.found(all, q.q, link);
    const { lines, totals } = summarise(
      rows.map((r) => ({
        agentCode: r.agentCode,
        agentName: r.agentName,
        project: r.project,
        units: r.units,
        bookDate: day(r.bookDate)!,
        priceSatang: toSatang(r.price)!,
        cancelStatus: r.cancelStatus,
      })),
      link,
    );
    const years = await this.prisma.$queryRaw<{ y: number }[]>`
      SELECT DISTINCT EXTRACT(YEAR FROM "book_date")::int AS y FROM "agency_sales"
       WHERE "import_id" = ANY(${imports.map((i) => i.id)}::text[]) ORDER BY y`;
    return {
      definition: AGENCY_SALES_DEFINITION,
      /** What the search reads; set only when there is a search. */
      search: searchWords(q.q).length ? { q: String(q.q).trim(), basis: AGENCY_SALES_SEARCH_BASIS, of: all.length } : null,
      imports: imports.map((i) => ({ id: i.id, project: i.project, fileName: i.fileName, rows: i.rowCount, units: i.units, uploadedAt: i.createdAt, uploadedByName: i.uploadedByName })),
      years: years.map((y) => y.y),
      totals: { ...totals, value: baht(totals.valueSatang) },
      lines: lines.map(({ valueSatang, ...l }) => ({ ...l, value: baht(valueSatang) })),
    };
  }

  /**
   * The bookings behind one line - `agentCode` '' is the line for rows with no agent - or, with no
   * agentCode at all, every booking the page is showing (for the CSV export).
   */
  async rows(agentCode: string | undefined, q: SalesQuery) {
    const { rows: all } = await this.currentRows(q, agentCode === undefined ? undefined : agentCode.trim());
    const rows = searchWords(q.q).length ? await this.found(all, q.q, await this.linker()) : all;
    return rows.map((r) => ({
      id: r.id,
      rowNo: r.rowNo,
      project: r.project,
      building: r.building,
      unit: r.unit,
      units: r.units,
      agentName: r.agentName,
      customerName: r.customerName,
      customerType: r.customerType,
      unitStatus: r.unitStatus,
      bookDate: day(r.bookDate),
      contractDate: day(r.contractDate),
      transferDate: day(r.transferDate),
      price: Number(r.price),
      saleStaff: r.saleStaff,
      paidAmount: r.paidAmount == null ? null : Number(r.paidAmount),
      cancelStatus: r.cancelStatus,
      originalUnit: r.originalUnit,
    }));
  }

  /**
   * Commission worked out from the Mango sales (owner, 2026-12-11): Price by contract × the agency's
   * rate, for the Commissions page's "From Mango sales" view. Every rule is an existing one; see
   * sales-commission.rules. READ ONLY - nothing is written and nothing is audited.
   *
   * The rows are the ones Agency Sales shows (the current upload per project); the period, the
   * agency and the search are applied in the rules, because a booking with no date of the kind
   * counted by has to be counted as such rather than dropped by a database filter.
   */
  async commission(q: SalesCommissionQuery) {
    const by = readCountBy(q.by);
    // Refuses an unreal or backwards period with a 400, as every other range in the app does.
    dayRangeFilter(q.from, q.to, 'The period');
    const { imports, rows } = await this.currentRows({ project: q.project });
    const sales: SaleRow[] = rows.map((r) => ({
      id: r.id, rowNo: r.rowNo, project: r.project, building: r.building, unit: r.unit, units: r.units,
      agentCode: r.agentCode, agentName: r.agentName, customerName: r.customerName,
      bookDate: day(r.bookDate)!, contractDate: day(r.contractDate), transferDate: day(r.transferDate),
      priceSatang: toSatang(r.price)!, cancelStatus: r.cancelStatus,
    }));
    const links = linkAgents(sales, await this.linker());
    const linkedIds = [...new Set([...links.values()].flatMap((l) => (l.status === 'linked' ? [l.agency.id] : [])))];
    const [facts, defaults] = await Promise.all([
      linkedIds.length
        ? this.prisma.agency.findMany({
          where: { id: { in: linkedIds } },
          select: { id: true, name: true, agencyType: true, commissionRatePct: true, agreementExpiry: true },
        })
        : Promise.resolve([]),
      (this.commissionSettings ?? new CommissionSettingsService(this.prisma)).defaults(),
    ]);
    const agencies = new Map<string, AgencyFacts>(facts.map((a) => [a.id, a]));
    const linkedNames = new Map<string, string>();
    for (const l of links.values()) {
      if (l.status === 'linked') linkedNames.set(l.agency.id, agencies.get(l.agency.id)?.name ?? l.agency.name);
    }
    const result = salesCommission(sales, links, agencies, defaults, {
      by, from: q.from || undefined, to: q.to || undefined, agencyId: q.agencyId || undefined, q: q.q,
    });
    return {
      definition: SALES_COMMISSION_DEFINITION,
      countedBy: COUNT_BY_LABEL[by],
      defaults,
      // `imports` from currentRows is every project's current upload; the project filter is the rows'
      imports: imports
        .filter((i) => !q.project || i.project === q.project)
        .map((i) => ({ project: i.project, fileName: i.fileName, uploadedAt: i.createdAt, uploadedByName: i.uploadedByName })),
      options: {
        projects: imports.map((i) => i.project).sort(),
        // every linked agency in the project's rows, whatever the other filters
        agencies: [...linkedNames].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      },
      ...result,
    };
  }

  // ---------------------------------------------------------------- links, agency, customers ---

  /** The register, with the links managers made by hand. */
  private async linker() {
    const [register, links] = await Promise.all([
      this.prisma.agency.findMany({ select: { id: true, code: true, name: true } }),
      this.prisma.agencySaleLink.findMany(),
    ]);
    const byId = new Map(register.map((a) => [a.id, a]));
    const manual = new Map<string, RegisterAgency>();
    for (const l of links) {
      const a = byId.get(l.agencyId);
      if (a) manual.set(l.agentCode, a);
    }
    return linkerFor(register, manual);
  }

  /** Link a Mango agent to a register agency by hand. Replaces any earlier hand-made link. */
  async setLink(agentCode: string, agencyId: string, user: RequestUser) {
    const code = String(agentCode ?? '').trim();
    if (!code) throw new BadRequestException('Which Mango agent? The agent code is missing.');
    const agency = await this.prisma.agency.findUnique({ where: { id: String(agencyId ?? '') }, select: { id: true, code: true, name: true } });
    if (!agency) throw new BadRequestException('That agency is not in the register.');
    await this.prisma.agencySaleLink.upsert({
      where: { agentCode: code },
      create: { agentCode: code, agencyId: agency.id, linkedById: user.id, linkedByName: user.name ?? null },
      update: { agencyId: agency.id, linkedById: user.id, linkedByName: user.name ?? null, linkedAt: new Date() },
    });
    this.audited(user?.id, 'update', 'agency', agency.id, { name: agency.name, changes: ['mangoAgentLink'], note: `linked Mango agent ${code}` });
    return { agentCode: code, agency };
  }

  async removeLink(agentCode: string, userId?: string) {
    const code = String(agentCode ?? '').trim();
    const was = userId ? await this.prisma.agencySaleLink.findUnique({ where: { agentCode: code }, select: { agencyId: true } }).catch(() => null) : null;
    const { count } = await this.prisma.agencySaleLink.deleteMany({ where: { agentCode: code } });
    if (count && was?.agencyId) this.audited(userId, 'update', 'agency', was.agencyId, { changes: ['mangoAgentLink'], note: `unlinked Mango agent ${code}` });
    return { removed: count };
  }

  private bookingOut(r: Prisma.AgencySaleGetPayload<object>) {
    return {
      id: r.id, rowNo: r.rowNo, project: r.project, building: r.building, unit: r.unit, units: r.units,
      agentCode: r.agentCode, agentName: r.agentName, customerName: r.customerName, customerType: r.customerType,
      unitStatus: r.unitStatus, bookDate: day(r.bookDate), contractDate: day(r.contractDate), transferDate: day(r.transferDate),
      price: Number(r.price), saleStaff: r.saleStaff, paidAmount: r.paidAmount == null ? null : Number(r.paidAmount),
      cancelStatus: r.cancelStatus, originalUnit: r.originalUnit,
    };
  }

  /** One register agency's Mango sales, for its own page (owner, 2026-11-20). */
  async forAgency(agencyId: string) {
    const all = await this.summary({});
    const lines = all.lines.filter((l) => l.link?.status === 'linked' && l.link.agency.id === agencyId);
    const codes = new Set(lines.map((l) => l.agentCode));
    const { rows } = await this.currentRows({});
    return {
      definition: all.definition,
      imports: all.imports,
      lines,
      totals: {
        units: lines.reduce((s, l) => s + l.units, 0),
        bookings: lines.reduce((s, l) => s + l.bookings, 0),
        cancelled: lines.reduce((s, l) => s + l.cancelled, 0),
        value: lines.reduce((s, l) => s + (l.value ?? 0), 0),
        lastSale: lines.reduce((m, l) => (l.lastSale > m ? l.lastSale : m), ''),
      },
      rows: rows.filter((r) => r.agentCode && codes.has(r.agentCode)).map((r) => this.bookingOut(r)),
    };
  }

  /** Customers in Agency Care, by customerKey of their name and of first + last name. */
  private async customerIndex() {
    const leads = await this.prisma.customerLead.findMany({ select: { id: true, name: true, firstName: true, lastName: true } });
    const idx = new Map<string, Set<string>>();
    const add = (k: string, id: string) => {
      if (!k) return;
      const s = idx.get(k) ?? new Set<string>();
      s.add(id);
      idx.set(k, s);
    };
    for (const c of leads) {
      add(customerKey(c.name), c.id);
      add(customerKey([c.firstName, c.lastName].filter(Boolean).join(' ')), c.id);
    }
    return idx;
  }

  /** Every booking of one customer across the projects uploaded, and their Agency Care record. */
  async customer(name: string) {
    const key = customerKey(name);
    if (!key) throw new BadRequestException('Which customer? The name is missing.');
    const { rows } = await this.currentRows({});
    const mine = rows.filter((r) => customerKey(r.customerName) === key);
    const mapped = await this.prisma.agencySaleCustomer.findUnique({ where: { customerKey: key } });
    let record: { id: string; name: string } | null = null;
    let sameName = 0;
    if (mapped) {
      record = await this.prisma.customerLead.findUnique({ where: { id: mapped.customerLeadId }, select: { id: true, name: true } });
    }
    if (!record) {
      const ids = [...((await this.customerIndex()).get(key) ?? [])];
      sameName = ids.length;
      if (ids.length === 1) record = await this.prisma.customerLead.findUnique({ where: { id: ids[0] }, select: { id: true, name: true } });
    }
    return {
      name: mine[0]?.customerName ?? name,
      record,
      /** More than one Agency Care customer has this name, so none is linked. */
      sameNameInCustomers: record ? 0 : sameName,
      totals: {
        units: mine.reduce((s, r) => s + r.units, 0),
        bookings: mine.length,
        value: mine.reduce((s, r) => s + Number(r.price), 0),
        paid: mine.reduce((s, r) => s + Number(r.paidAmount ?? 0), 0),
      },
      rows: mine.map((r) => this.bookingOut(r)),
    };
  }

  /**
   * What the Mango uploads would change in the agency register: raise-only (see registerChange).
   * One agency can be several Mango agents (a hand link and a name match), so they are added up.
   */
  private async registerPlan() {
    const all = await this.summary({});
    const per = new Map<string, { agency: RegisterAgency; units: number; lastSale: string; projects: Set<string> }>();
    for (const l of all.lines) {
      if (l.link?.status !== 'linked') continue;
      const p = per.get(l.link.agency.id) ?? { agency: l.link.agency, units: 0, lastSale: '', projects: new Set<string>() };
      p.units += l.units;
      if (l.lastSale > p.lastSale) p.lastSale = l.lastSale;
      l.projects.forEach((x) => p.projects.add(x));
      per.set(l.link.agency.id, p);
    }
    const current = await this.prisma.agency.findMany({
      where: { id: { in: [...per.keys()] } },
      select: { id: true, totalUnitsSold: true, lastSaleDate: true, sellsOurProjects: true, mainProjects: true },
    });
    const plan: { agency: RegisterAgency; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];
    for (const c of current) {
      const m = per.get(c.id)!;
      const cur = { totalUnitsSold: c.totalUnitsSold, lastSaleDate: day(c.lastSaleDate), sellsOurProjects: c.sellsOurProjects, mainProjects: c.mainProjects ?? [] };
      const change = registerChange(cur, { units: m.units, lastSale: m.lastSale, projects: [...m.projects].sort() });
      if (!change) continue;
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(change)) before[k] = (cur as Record<string, unknown>)[k];
      plan.push({ agency: m.agency, before, after: change });
    }
    plan.sort((a, b) => a.agency.name.localeCompare(b.agency.name));
    return { linkedAgencies: per.size, plan };
  }

  async registerPreview() {
    const { linkedAgencies, plan } = await this.registerPlan();
    return { linkedAgencies, changes: plan.length, plan };
  }

  /** Writes the plan, one audit entry per agency holding what it was before. */
  async registerApply(user: RequestUser) {
    const { linkedAgencies, plan } = await this.registerPlan();
    for (const p of plan) {
      const a = p.after as { totalUnitsSold?: number; lastSaleDate?: string; sellsOurProjects?: boolean; mainProjects?: string[] };
      const data: Prisma.AgencyUpdateInput = {
        ...(a.totalUnitsSold !== undefined ? { totalUnitsSold: a.totalUnitsSold, agencyScore: calcAgencyScore(a.totalUnitsSold) } : {}),
        ...(a.lastSaleDate !== undefined ? { lastSaleDate: new Date(`${a.lastSaleDate}T00:00:00Z`) } : {}),
        ...(a.sellsOurProjects !== undefined ? { sellsOurProjects: a.sellsOurProjects } : {}),
        ...(a.mainProjects !== undefined ? { mainProjects: a.mainProjects } : {}),
      };
      await this.prisma.$transaction([
        this.prisma.agency.update({ where: { id: p.agency.id }, data }),
        this.prisma.auditLog.create({
          data: {
            userId: user.id, action: 'update', entity: 'agency', entityId: p.agency.id,
            metadata: { source: 'mango_sales_report', before: p.before, after: p.after, changes: Object.keys(p.after) } as Prisma.InputJsonValue,
          },
        }),
      ]);
    }
    return { linkedAgencies, updated: plan.length };
  }

  /** Mango customers sorted into: already linked, found in Customers, same name twice, and new. */
  private async customerPlan() {
    const { rows } = await this.currentRows({});
    const latest = new Map<string, (typeof rows)[number]>();
    const projects = new Map<string, Set<string>>();
    for (const r of rows) {
      const k = customerKey(r.customerName);
      if (!k) continue;
      const cur = latest.get(k);
      if (!cur || r.bookDate > cur.bookDate) latest.set(k, r);
      const s = projects.get(k) ?? new Set<string>();
      s.add(r.project);
      projects.set(k, s);
    }
    const mapped = new Set((await this.prisma.agencySaleCustomer.findMany({ select: { customerKey: true } })).map((m) => m.customerKey));
    const idx = await this.customerIndex();
    const out = {
      linked: [] as string[],
      found: [] as { key: string; id: string }[],
      ambiguous: [] as string[],
      create: [] as { key: string; row: (typeof rows)[number]; projects: string[] }[],
    };
    for (const [k, r] of latest) {
      if (mapped.has(k)) { out.linked.push(k); continue; }
      const ids = [...(idx.get(k) ?? [])];
      if (ids.length === 1) out.found.push({ key: k, id: ids[0] });
      else if (ids.length > 1) out.ambiguous.push(r.customerName ?? k);
      else out.create.push({ key: k, row: r, projects: [...(projects.get(k) ?? [])].sort() });
    }
    return out;
  }

  async customersPreview() {
    const p = await this.customerPlan();
    return {
      alreadyLinked: p.linked.length,
      found: p.found.length,
      sameNameTwice: p.ambiguous,
      toCreate: p.create.length,
      sample: p.create.slice(0, 8).map((c) => c.row.customerName),
    };
  }

  /**
   * Creates the Mango customers Agency Care does not have, and links the ones it does
   * (owner, 2026-11-20).
   *
   * Created as LEGACY, report-ineligible rows - the way the Venio import did - so 500-odd past
   * buyers do not show up as leads registered today on every report. Written directly, not through
   * CustomerLeadService.create, which would announce each one as a "New lead created".
   */
  async customersApply(user: RequestUser) {
    const p = await this.customerPlan();
    const batch = await this.prisma.importBatch.create({
      data: { entity: 'customer_lead', source: 'mango_sales_report', importedByUserId: user.id, totalCount: p.create.length + p.found.length },
    });
    const now = new Date();
    for (const f of p.found) {
      await this.prisma.agencySaleCustomer.create({ data: { customerKey: f.key, customerLeadId: f.id, created: false } });
    }
    let created = 0;
    for (const c of p.create) {
      const r = c.row;
      await this.prisma.$transaction(async (tx) => {
        const lead = await tx.customerLead.create({
          data: {
            name: r.customerName ?? c.key,
            primaryType: 'customer',
            source: 'Mango',
            ownerName: r.saleStaff,
            interestedProjects: c.projects.slice(0, 3),
            note: `From the Mango sales report: ${r.project}${r.building ? ` ${r.building}` : ''} ${r.unit}, booked ${day(r.bookDate)}${r.agentName ? ` through ${displayAgentName(r.agentName)}` : ''}.`,
            dataSource: 'mango_sales_report',
            dataScope: 'legacy',
            reportEligible: false,
            importBatchId: batch.id,
            importedByUserId: user.id,
            importedAt: now,
            externalRecordId: `mango-sales:${c.key}`,
          },
          select: { id: true },
        });
        await tx.agencySaleCustomer.create({ data: { customerKey: c.key, customerLeadId: lead.id, created: true } });
      });
      created++;
    }
    await this.prisma.importBatch.update({
      where: { id: batch.id },
      data: { createdCount: created, updatedCount: p.found.length, skippedCount: p.ambiguous.length },
    });
    this.audited(user?.id, 'create', AGENCY_SALE_IMPORT_ENTITY, batch.id, {
      via: 'customers_apply', created, linked: p.found.length, sameNameTwice: p.ambiguous.length,
    });
    return { created, linked: p.found.length, sameNameTwice: p.ambiguous.length, alreadyLinked: p.linked.length };
  }
}
