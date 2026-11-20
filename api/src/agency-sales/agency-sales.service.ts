import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { dayRangeFilter } from '../common/day-range';
import type { RequestUser } from '../common/current-user.decorator';
import { MangoReportError, MangoSalesReport, parseMangoSalesReport } from './mango-sales-report.parse';
import { AGENCY_SALES_DEFINITION, NO_AGENT_KEY, linkerFor, summarise } from './agency-sales.rules';

const toSatang = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Math.round(Number(d) * 100));
const baht = (s: number | null | undefined) => (s == null ? null : s / 100);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export type SalesQuery = { project?: string; from?: string; to?: string };

@Injectable()
export class AgencySalesService {
  constructor(private prisma: PrismaService) {}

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
    return { imports: created };
  }

  /** Every upload, newest first, marked with which ones are showing. */
  async imports() {
    const all = await this.prisma.agencySaleImport.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    const current = new Set((await this.currentImports()).map((i) => i.id));
    return all.map((i) => ({ ...i, current: current.has(i.id) }));
  }

  /** Removes one upload and its rows. If it was showing, the project's previous upload shows again. */
  async removeImport(id: string) {
    const imp = await this.prisma.agencySaleImport.findUnique({ where: { id } });
    if (!imp) throw new NotFoundException('That upload no longer exists.');
    await this.prisma.agencySaleImport.delete({ where: { id } });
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

  /** One line per agency over the uploads showing now, filtered by project and book date. */
  async summary(q: SalesQuery) {
    const { imports, rows } = await this.currentRows(q);
    const register = await this.prisma.agency.findMany({ select: { id: true, code: true, name: true } });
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
      linkerFor(register),
    );
    const years = await this.prisma.$queryRaw<{ y: number }[]>`
      SELECT DISTINCT EXTRACT(YEAR FROM "book_date")::int AS y FROM "agency_sales"
       WHERE "import_id" = ANY(${imports.map((i) => i.id)}::text[]) ORDER BY y`;
    return {
      definition: AGENCY_SALES_DEFINITION,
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
    const { rows } = await this.currentRows(q, agentCode === undefined ? undefined : agentCode.trim());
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
}
