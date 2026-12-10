import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { moneyCell, checkRange, isReportKind, safeCell, MAX_REPORT_ROWS, type ReportKind } from './requisition.reports';
import { RequisitionRepo } from './requisition.repo';
import { StaffActor, StaffRequisitionService } from './staff.service';

/**
 * Reports on the flow-2 requisitions (phase P8): a dashboard summary and a spreadsheet. Read-only.
 *
 * Who may see them: management, and Finance (who need the money). Approvers and the people who hand stock over
 * have their own queues and are not given the whole picture, because the report carries every agency's
 * requests and every payment.
 *
 * Nothing here is added up in floating point: sums are taken by the database over exact decimals and arrive as
 * text. The spreadsheet gets typed text through `safeCell` so nothing an agency typed can run as a formula.
 */
@Injectable()
export class RequisitionReportService {
  constructor(private readonly repo: RequisitionRepo, private readonly staff: StaffRequisitionService) {}

  private async allowed(actor: StaffActor) {
    const a = await this.staff.accessOf(actor);
    if (!a.all && !a.finance) throw new ForbiddenException('Reports are for management and Finance');
  }

  private range(from: unknown, to: unknown) {
    const r = checkRange(from, to);
    if (r.ok === false) throw new BadRequestException(r.error);
    return { from: r.from, to: r.to, fromTs: new Date(`${r.from}T00:00:00Z`), toTs: new Date(Date.parse(`${r.to}T00:00:00Z`) + 86_400_000) };
  }

  async summary(actor: StaffActor, fromQ?: string, toQ?: string) {
    await this.allowed(actor);
    const { from, to, fromTs, toTs } = this.range(fromQ, toQ);
    const db = this.repo.prisma;
    const [byStage, money, waiting, topItems, byAgency] = await Promise.all([
      db.$queryRaw<{ stage: string; n: number }[]>`
        SELECT "stage", count(*)::int AS n FROM "material_requests" WHERE "flow_version" = 2 AND "created_at" >= ${fromTs} AND "created_at" < ${toTs} GROUP BY "stage" ORDER BY "stage"`,
      db.$queryRaw<{ billed: string; paid: string; unpaid: number; partial: number; settled: number }[]>`
        SELECT COALESCE(SUM(r."grand_total") FILTER (WHERE r."stage" NOT IN ('draft','rejected','cancelled')), 0)::text AS billed,
               COALESCE((SELECT SUM(p."amount") FROM "material_request_payments" p JOIN "material_requests" q ON q."id" = p."request_id"
                          WHERE q."flow_version" = 2 AND q."created_at" >= ${fromTs} AND q."created_at" < ${toTs}), 0)::text AS paid,
               count(*) FILTER (WHERE r."request_type" = 'PAID' AND r."stage" NOT IN ('draft','rejected','cancelled') AND r."payment_status" = 'UNPAID')::int AS unpaid,
               count(*) FILTER (WHERE r."request_type" = 'PAID' AND r."stage" NOT IN ('draft','rejected','cancelled') AND r."payment_status" = 'PARTIAL')::int AS partial,
               count(*) FILTER (WHERE r."request_type" = 'PAID' AND r."stage" NOT IN ('draft','rejected','cancelled') AND r."payment_status" = 'PAID')::int AS settled
        FROM "material_requests" r WHERE r."flow_version" = 2 AND r."created_at" >= ${fromTs} AND r."created_at" < ${toTs}`,
      // how long the oldest request has waited at each approval step (whatever the date range: a stuck request is stuck today)
      db.$queryRaw<{ stage: string; n: number; oldestDays: number }[]>`
        SELECT "stage", count(*)::int AS n, COALESCE(floor(extract(epoch FROM now() - min("updated_at")) / 86400), 0)::int AS "oldestDays"
        FROM "material_requests" WHERE "flow_version" = 2 AND "stage" IN ('pending_l1','pending_l2','approved','preparing','ready','partially_issued','issued') GROUP BY "stage" ORDER BY "stage"`,
      db.$queryRaw<{ itemId: string; code: string | null; name: string; requested: number; approved: number; issued: number }[]>`
        SELECT i."item_id" AS "itemId", p."code", p."name", SUM(i."requested_qty")::int AS requested, COALESCE(SUM(i."approved_qty"), 0)::int AS approved, COALESCE(SUM(i."issued_qty"), 0)::int AS issued
        FROM "material_request_items" i JOIN "material_requests" r ON r."id" = i."request_id" JOIN "posm_items" p ON p."id" = i."item_id"
        WHERE r."flow_version" = 2 AND r."stage" NOT IN ('draft','cancelled') AND r."created_at" >= ${fromTs} AND r."created_at" < ${toTs}
        GROUP BY i."item_id", p."code", p."name" ORDER BY SUM(i."requested_qty") DESC LIMIT 10`,
      db.$queryRaw<{ agency: string; n: number }[]>`
        SELECT COALESCE(a."name", r."agency_id") AS agency, count(*)::int AS n FROM "material_requests" r LEFT JOIN "agencies" a ON a."id" = r."agency_id"
        WHERE r."flow_version" = 2 AND r."stage" <> 'draft' AND r."created_at" >= ${fromTs} AND r."created_at" < ${toTs} GROUP BY 1 ORDER BY n DESC, 1 LIMIT 10`,
    ]);
    const m = money[0];
    return {
      from, to,
      byStage: Object.fromEntries(byStage.map((r) => [r.stage, r.n])),
      total: byStage.reduce((n, r) => n + r.n, 0),
      money: m ? { billed: m.billed, paid: m.paid, unpaid: m.unpaid, partial: m.partial, settled: m.settled } : null,
      open: waiting.map((w) => ({ stage: w.stage, count: w.n, oldestDays: w.oldestDays })),
      topItems, topAgencies: byAgency,
    };
  }

  /** The workbook as bytes. One sheet per kind asked for; `kind` "all" is not offered: a report asks for what it needs. */
  async workbook(actor: StaffActor, kindQ: unknown, fromQ?: string, toQ?: string): Promise<{ bytes: Buffer; fileName: string }> {
    await this.allowed(actor);
    if (!isReportKind(kindQ)) throw new BadRequestException('Choose a report: requests, lines, payments or handovers');
    const kind: ReportKind = kindQ;
    const { from, to, fromTs, toTs } = this.range(fromQ, toQ);
    const db = this.repo.prisma;
    const wb = new Workbook();
    wb.creator = 'Agency Care';
    const ws = wb.addWorksheet(kind);

    const cap = MAX_REPORT_ROWS + 1; // one more than allowed, to know whether the report was cut
    let rows: (string | number)[][] = [];
    let head: string[] = [];
    if (kind === 'requests') {
      head = ['Request no', 'Agency', 'Project', 'Type', 'Stage', 'Needed by', 'Subtotal ex VAT', 'VAT', 'Total', 'Paid', 'Payment status', 'Created', 'Updated'];
      const r = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT r."request_no", COALESCE(a."name", r."agency_id") AS agency, p."name" AS project, r."request_type", r."stage", r."needed_by"::text AS needed_by,
               r."subtotal_ex_vat"::text AS sub, r."vat_amount"::text AS vat, r."grand_total"::text AS total,
               COALESCE((SELECT SUM(x."amount") FROM "material_request_payments" x WHERE x."request_id" = r."id"), 0)::text AS paid,
               r."payment_status", r."created_at", r."updated_at"
        FROM "material_requests" r LEFT JOIN "agencies" a ON a."id" = r."agency_id" LEFT JOIN "projects" p ON p."id" = r."project_id"
        WHERE r."flow_version" = 2 AND r."created_at" >= ${fromTs} AND r."created_at" < ${toTs} ORDER BY r."created_at", r."id" LIMIT ${cap}`;
      rows = r.map((x) => [safeCell(x.request_no), safeCell(x.agency), safeCell(x.project), safeCell(x.request_type), safeCell(x.stage), safeCell(x.needed_by),
        moneyCell(x.sub), moneyCell(x.vat), moneyCell(x.total), moneyCell(x.paid), safeCell(x.payment_status), safeCell((x.created_at as Date).toISOString()), safeCell((x.updated_at as Date).toISOString())]);
    } else if (kind === 'lines') {
      head = ['Request no', 'Agency', 'Stage', 'Item code', 'Item', 'Unit', 'Pricing', 'Requested', 'Approved', 'Handed over', 'Unit price ex VAT', 'Line ex VAT', 'Line VAT'];
      const r = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT r."request_no", COALESCE(a."name", r."agency_id") AS agency, r."stage", p."code", p."name", p."unit", i."pricing_type", i."requested_qty", i."approved_qty", i."issued_qty",
               i."unit_price_ex_vat"::text AS price, i."line_ex_vat"::text AS line, i."line_vat"::text AS vat
        FROM "material_request_items" i JOIN "material_requests" r ON r."id" = i."request_id" JOIN "posm_items" p ON p."id" = i."item_id" LEFT JOIN "agencies" a ON a."id" = r."agency_id"
        WHERE r."flow_version" = 2 AND r."created_at" >= ${fromTs} AND r."created_at" < ${toTs} ORDER BY r."created_at", r."id", p."name" LIMIT ${cap}`;
      rows = r.map((x) => [safeCell(x.request_no), safeCell(x.agency), safeCell(x.stage), safeCell(x.code), safeCell(x.name), safeCell(x.unit), safeCell(x.pricing_type),
        Number(x.requested_qty), x.approved_qty === null ? '' : Number(x.approved_qty), Number(x.issued_qty), moneyCell(x.price), moneyCell(x.line), moneyCell(x.vat)]);
    } else if (kind === 'payments') {
      head = ['Paid at', 'Request no', 'Agency', 'Kind', 'Amount', 'Method', 'Reference', 'Recorded by', 'Note'];
      const r = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT x."paid_at", r."request_no", COALESCE(a."name", r."agency_id") AS agency, x."kind", x."amount"::text AS amount, x."method", x."reference", x."recorded_by_name", x."note"
        FROM "material_request_payments" x JOIN "material_requests" r ON r."id" = x."request_id" LEFT JOIN "agencies" a ON a."id" = r."agency_id"
        WHERE r."flow_version" = 2 AND x."paid_at" >= ${fromTs} AND x."paid_at" < ${toTs} ORDER BY x."paid_at", x."id" LIMIT ${cap}`;
      rows = r.map((x) => [safeCell((x.paid_at as Date).toISOString()), safeCell(x.request_no), safeCell(x.agency), safeCell(x.kind), moneyCell(x.amount), safeCell(x.method), safeCell(x.reference), safeCell(x.recorded_by_name), safeCell(x.note)]);
    } else {
      head = ['Handed over at', 'Request no', 'Agency', 'Items', 'Handed over by', 'Note'];
      const r = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT x."issued_at", x."request_id", r."request_no", COALESCE(a."name", r."agency_id") AS agency, x."lines", x."issued_by_name", x."note"
        FROM "material_request_issues" x JOIN "material_requests" r ON r."id" = x."request_id" LEFT JOIN "agencies" a ON a."id" = r."agency_id"
        WHERE r."flow_version" = 2 AND x."issued_at" >= ${fromTs} AND x."issued_at" < ${toTs} ORDER BY x."issued_at", x."id" LIMIT ${cap}`;
      // a hand-over stores only which item and how many; the name is the request's own line
      const ids = [...new Set(r.map((x) => String(x.request_id)))];
      const names = new Map<string, string>();
      if (ids.length) {
        for (const l of await db.$queryRaw<{ requestId: string; itemId: string; name: string }[]>`SELECT "request_id" AS "requestId", "item_id" AS "itemId", "name" FROM "material_request_items" WHERE "request_id" = ANY(${ids}::text[])`) names.set(`${l.requestId}|${l.itemId}`, l.name);
      }
      rows = r.map((x) => [safeCell((x.issued_at as Date).toISOString()), safeCell(x.request_no), safeCell(x.agency),
        safeCell(Array.isArray(x.lines) ? (x.lines as { materialId?: string; qty?: number }[]).map((l) => `${names.get(`${x.request_id}|${l.materialId}`) ?? l.materialId} x ${l.qty}`).join('; ') : ''), safeCell(x.issued_by_name), safeCell(x.note)]);
    }

    const cut = rows.length > MAX_REPORT_ROWS;
    if (cut) rows = rows.slice(0, MAX_REPORT_ROWS);
    ws.addRow(head).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const row of rows) ws.addRow(row);
    ws.columns.forEach((c, i) => { c.width = Math.min(48, Math.max(12, head[i].length + 4)); });
    if (cut) ws.addRow([`Only the first ${MAX_REPORT_ROWS} rows are shown — choose a shorter period`]);
    const bytes = Buffer.from(await wb.xlsx.writeBuffer());
    return { bytes, fileName: `requisitions-${kind}-${from}-to-${to}.xlsx` };
  }
}
