import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestUser } from '../common/current-user.decorator';
import { zeroOnError } from '../common/swallow';

/**
 * `ESCAPE '\'` as SQL text, built from a char code.
 *
 * Writing it inline is a trap: `'\'` inside a template literal is an escaped quote, so the SQL
 * comes out as `ESCAPE ''` — no escape character — and the backslashes added by `escapeLike` below
 * become literals the search then looks for. It reads correctly and does the opposite of its job,
 * so the backslash is produced once, here, where it can be seen.
 */
const BACKSLASH = String.fromCharCode(92);
/** Exported so a test can assert the built SQL rather than trusting how it reads. */
export const ESC = `ESCAPE '${BACKSLASH}'`;

/**
 * Escape the ILIKE wildcards in a user's search text.
 *
 * `%` and `_` are wildcards, so without this a search for `_` matches every row that has any
 * character in that position and a search for `%` matches everything — which looks like a broken
 * search box rather than a working one. The backslash itself has to go first, or it would escape
 * the escapes added after it.
 */
export function escapeLike(text: string): string {
  return text
    .replace(/\\/g, `${BACKSLASH}${BACKSLASH}`)
    .replace(/%/g, `${BACKSLASH}%`)
    .replace(/_/g, `${BACKSLASH}_`);
}

/**
 * แยกข้อมูลเก่า (import จาก Venio/Excel) ออกจากข้อมูลใช้งานจริง
 *  - ไม่ลบ/ไม่ย้ายข้อมูล — ใช้วิธี "ติดป้าย" แล้วให้แต่ละหน้า filter
 *  - unknown source ห้ามจัดเป็นข้อมูลจริงอัตโนมัติ (ต้องให้ Admin ตรวจ)
 */
@Injectable()
export class LegacyService {
  private readonly logger = new Logger(LegacyService.name);
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  /** SQL เงื่อนไขจำแนกแหล่งข้อมูล (ใช้ marker ที่มีอยู่จริงในฐานข้อมูล) */
  private readonly RULES = {
    customer_leads: {
      venio: `venio_deal_no IS NOT NULL`,
      excel: `venio_deal_no IS NULL AND agency_id IS NULL AND (source IS NULL OR source <> 'system') AND import_batch_id IS NOT NULL`,
    },
    bookings: {
      venio: `(venio_deal_no IS NOT NULL OR source = 'venio' OR booking_no LIKE 'VEN-%')`,
      excel: `import_batch_id IS NOT NULL`,
    },
    agencies: {
      venio: `venio_code IS NOT NULL`,
      excel: `import_batch_id IS NOT NULL`,
    },
  };

  private async count(table: string, where: string) {
    const rows = await this.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*)::bigint AS n FROM "${table}" WHERE ${where}`,
    ).catch(() => [{ n: BigInt(0) }]);
    return Number(rows?.[0]?.n ?? 0);
  }

  /** Phase 2 — Dry Run: จำแนกข้อมูลโดยยังไม่แก้อะไร */
  async dryRun() {
    const out: Record<string, any> = {};
    for (const [table, rule] of Object.entries(this.RULES)) {
      const total = await this.count(table, '1=1');
      const venio = await this.count(table, rule.venio);
      const excel = await this.count(table, `NOT (${rule.venio}) AND ${rule.excel}`);
      // system = มีคนสร้างจริงในระบบ และไม่ใช่ import (แต่ละตารางใช้คอลัมน์ผู้สร้างต่างกัน)
      const hasCreatedBy = table === 'bookings' ? 'created_by_id IS NOT NULL'
        : table === 'agencies' ? 'added_by_id IS NOT NULL'
        : 'FALSE'; // customer_leads ไม่มีคอลัมน์ผู้สร้าง → จัดเป็น unknown ให้ Admin ตรวจ
      const system = await this.count(table, `NOT (${rule.venio}) AND NOT (${rule.excel}) AND ${hasCreatedBy}`);
      const unknown = total - venio - excel - system;
      out[table] = { total, venio, excel, system, unknown: unknown < 0 ? 0 : unknown };
    }
    return {
      note: 'Dry run only — nothing has been changed. Records with an unknown source are NOT classified automatically.',
      tables: out,
    };
  }

  /** Phase 4 — Backfill: ติดป้ายข้อมูลเก่า (venio/excel) เป็น legacy + ไม่เข้ารายงาน */
  async backfill(user: RequestUser, opts: { includeUnknown?: boolean } = {}) {
    const batch = `backfill-${Date.now().toString(36)}`;
    const result: Record<string, any> = {};
    for (const [table, rule] of Object.entries(this.RULES)) {
      const mark = async (source: 'venio_import' | 'excel_import', where: string) => {
        const n = await this.prisma.$executeRawUnsafe(
          `UPDATE "${table}" SET data_source = $1, data_scope = 'legacy', report_eligible = FALSE,
             imported_at = COALESCE(imported_at, created_at), original_created_at = COALESCE(original_created_at, created_at)
           WHERE (${where}) AND (data_scope IS DISTINCT FROM 'legacy')`,
          source,
        ).catch(zeroOnError(this.logger, `legacy backfill: marking ${table}`));
        return Number(n) || 0;
      };
      const venio = await mark('venio_import', rule.venio);
      const excel = await mark('excel_import', `NOT (${rule.venio}) AND ${rule.excel}`);
      // unknown source → legacy ด้วย (ตามที่ Management ตัดสินใจ) แต่ติดป้ายแยกไว้ให้ตรวจย้อนหลังได้
      let unknown = 0;
      if (opts.includeUnknown !== false) {
        const hasCreatedBy = table === 'bookings' ? 'created_by_id IS NOT NULL'
          : table === 'agencies' ? 'added_by_id IS NOT NULL' : 'FALSE';
        unknown = await mark('unknown_import' as never,
          `NOT (${rule.venio}) AND NOT (${rule.excel}) AND NOT (${hasCreatedBy})`);
      }
      result[table] = { venio, excel, unknown };
    }
    await this.audit.log(user.id, 'update', 'legacy_backfill', batch, { result, batch }).catch(() => {});
    this.logger.log(`legacy backfill ${batch}: ${JSON.stringify(result)}`);
    return { batch, result, note: 'Legacy records are tagged. Nothing was deleted or moved.' };
  }

  /** ข้อมูลเก่า (Legacy Data Center) — หน้า /venio */
  async legacyList(params: { type?: string; source?: string; search?: string; assigned?: string; limit?: number; viewerUserId?: string; isManager?: boolean }) {
    // `type`, `cols` and `lim` are chosen from literals and a Math.min, never taken from the
    // request as text — only the search text and the viewer's id are caller-supplied, and those
    // now travel as PARAMETERS.
    const type = params.type === 'deals' ? 'bookings' : 'customer_leads';
    const lim = Math.min(500, Number(params.limit) || 200);
    const where: string[] = [`data_scope = 'legacy'`];
    const args: unknown[] = [];
    /** Add a parameter and return its placeholder, so the two can never drift apart. */
    const p = (v: unknown) => { args.push(v); return `$${args.length}`; };

    // เห็นเฉพาะข้อมูลที่ตัวเอง import — Manager/Admin เห็นทั้งหมด
    if (!params.isManager && params.viewerUserId) {
      where.push(`imported_by_user_id = ${p(params.viewerUserId)}`);
    }
    if (params.source === 'venio') where.push(`data_source = 'venio_import'`);
    if (params.source === 'excel') where.push(`data_source = 'excel_import'`);
    // Zoho (2026-11-27): the 4,009 legacy Zoho leads had no filter of their own
    if (params.source === 'zoho') where.push(`data_source = 'zoho_import'`);
    if (params.assigned === 'unassigned') {
      where.push(type === 'customer_leads' ? `(owner_ids IS NULL OR cardinality(owner_ids) = 0)` : `sale_id IS NULL`);
    }
    if (params.assigned === 'activated') where.push(`activated_at IS NOT NULL`);
    if (params.search?.trim()) {
      // ILIKE treats % and _ as wildcards, so they have to be escaped in the VALUE or a search for
      // "_" matches every row with any character in that position and "%" matches everything. The
      // backslash is declared as the escape character explicitly rather than relying on the
      // server's default.
      const like = `%${escapeLike(params.search.trim())}%`;
      const ph = p(like);
      // ESC is written once: a bare '\' inside a template literal is an escaped quote, which
      // silently produces ESCAPE '' — no escape character at all, leaving the backslashes above as
      // literals to be matched. Worse than doing nothing, and it still looks right on the page.
      where.push(type === 'customer_leads'
        ? `(name ILIKE ${ph} ${ESC} OR phone ILIKE ${ph} ${ESC} OR email ILIKE ${ph} ${ESC})`
        : `(booking_no ILIKE ${ph} ${ESC} OR customer_name ILIKE ${ph} ${ESC})`);
    }
    const cols = type === 'customer_leads'
      ? `id, name, phone, email, owner_name, data_source, original_created_at, created_at, activated_at, status`
      : `id, booking_no AS name, customer_name, data_source, original_created_at, created_at, activated_at, status`;
    const rows = await this.prisma.$queryRawUnsafe<any[]>(
      `SELECT ${cols} FROM "${type}" WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ${lim}`,
      ...args,
    ).catch(() => []);
    return rows;
  }

  /** สรุป 4 กล่องบนหน้า /venio */
  async legacySummary() {
    const s: Record<string, any> = {};
    for (const [key, table] of [['customers', 'customer_leads'], ['deals', 'bookings'], ['agencies', 'agencies']] as [string, string][]) {
      const total = await this.count(table, `data_scope = 'legacy'`);
      const venio = await this.count(table, `data_scope = 'legacy' AND data_source = 'venio_import'`);
      const excel = await this.count(table, `data_scope = 'legacy' AND data_source = 'excel_import'`);
      const zoho = await this.count(table, `data_scope = 'legacy' AND data_source = 'zoho_import'`);
      const unassigned = await this.count(table, `data_scope = 'legacy' AND ` +
        (table === 'customer_leads' ? `(owner_ids IS NULL OR cardinality(owner_ids) = 0)`
          : table === 'bookings' ? `sale_id IS NULL` : `1=0`));
      const activated = await this.count(table, `data_scope = 'legacy' AND activated_at IS NOT NULL`);
      s[key] = { total, venio, excel, zoho, unassigned, activated };
    }
    return s;
  }

  /**
   * นำลูกค้าเก่ากลับมาดำเนินการ — ตัวเลือก A (แสดงใน /customers)
   * ยังคง dataSource เดิม + reportEligible = false (ไม่นับเป็นลูกค้าใหม่)
   */
  async activateCustomer(user: RequestUser, id: string, ownerEmployeeId?: string) {
    const lead = await this.prisma.customerLead.findUnique({ where: { id } });
    if (!lead) throw new BadRequestException('Legacy customer not found');
    const data: any = { dataScope: 'operational', activatedAt: new Date(), activatedByUserId: user.id, reportEligible: false };
    if (ownerEmployeeId) data.ownerIds = [ownerEmployeeId];
    const updated = await this.prisma.customerLead.update({ where: { id }, data });
    await this.audit.log(user.id, 'update', 'legacy_activate_customer', id, {
      name: lead.name, ownerEmployeeId: ownerEmployeeId ?? null,
      note: 'Legacy customer brought back into operation. Still not counted as a new customer.',
    }).catch(() => {});
    return updated;
  }
}
