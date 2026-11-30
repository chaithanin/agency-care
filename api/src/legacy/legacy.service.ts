import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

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
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  private async count(table: string, where: string) {
    const rows = await this.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*)::bigint AS n FROM "${table}" WHERE ${where}`,
    ).catch(() => [{ n: BigInt(0) }]);
    return Number(rows?.[0]?.n ?? 0);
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

}
