import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { ASSIGNMENT_ENTITY, SETTING_ENTITY } from './requisition.rules';
import { checkAssignment, checkItemSettings, checkSetting, SETTING_RULES } from './requisition.approvers';
import { RequisitionRepo, newId } from './requisition.repo';
import { toSatang } from './requisition.pricing';

/**
 * What an administrator sets for the flow (phase P4): who approves, the VAT rate, which items agencies may
 * request and at what price, and which warehouse belongs to which project.
 *
 * Nothing is deleted: a person who stops being an approver is CLOSED (so the history of who could decide
 * what stays readable), and every change is a History row. All of it takes effect on the next request;
 * requests already priced keep the rate they were saved with.
 */
@Injectable()
export class RequisitionAdminService {
  constructor(private readonly repo: RequisitionRepo, @Optional() private readonly audit?: AuditService) {}

  // ── approvers and finance ────────────────────────────────────────────────
  async listAssignments(includeClosed = false) {
    return this.repo.prisma.$queryRaw<{ id: string; roleKey: string; userId: string; userName: string; agencyId: string | null; agencyName: string | null; projectId: string | null; projectName: string | null; isActive: boolean; createdBy: string; createdAt: Date; deactivatedAt: Date | null }[]>(Prisma.sql`
      SELECT a."id", a."role_key" AS "roleKey", a."user_id" AS "userId", u."name" AS "userName", a."agency_id" AS "agencyId", ag."name" AS "agencyName",
             a."project_id" AS "projectId", p."name" AS "projectName", a."is_active" AS "isActive", a."created_by" AS "createdBy", a."created_at" AS "createdAt", a."deactivated_at" AS "deactivatedAt"
      FROM "material_role_assignments" a JOIN "users" u ON u."id" = a."user_id" LEFT JOIN "agencies" ag ON ag."id" = a."agency_id" LEFT JOIN "projects" p ON p."id" = a."project_id"
      ${includeClosed ? Prisma.empty : Prisma.sql`WHERE a."is_active"`} ORDER BY a."role_key", u."name", a."created_at"`);
  }

  async addAssignment(adminId: string, body: unknown) {
    const c = checkAssignment(body);
    if (c.ok === false) throw new BadRequestException(c.error);
    const { roleKey, userId, agencyId, projectId } = c.value;
    const db = this.repo.prisma;
    const user = await db.$queryRaw<{ role: string; isActive: boolean }[]>`SELECT "role"::text AS "role", "is_active" AS "isActive" FROM "users" WHERE "id" = ${userId}`;
    if (!user.length || !user[0].isActive) throw new BadRequestException('That user could not be found or is switched off');
    // an agency's own login must never be able to approve a request — not even by mistake
    if (user[0].role === 'agency_user') throw new BadRequestException('An agency account cannot be an approver or record payments');
    if (agencyId && !(await db.agency.findUnique({ where: { id: agencyId }, select: { id: true } }))) throw new BadRequestException('That agency could not be found');
    if (projectId && !(await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "projects" WHERE "id" = ${projectId}`).length) throw new BadRequestException('That project could not be found');
    const dup = await db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "material_role_assignments" WHERE "is_active" AND "role_key" = ${roleKey} AND "user_id" = ${userId}
        AND "agency_id" IS NOT DISTINCT FROM ${agencyId} AND "project_id" IS NOT DISTINCT FROM ${projectId}`;
    if (dup.length) throw new ConflictException('That assignment already exists');
    const id = newId('r');
    await db.$executeRaw`INSERT INTO "material_role_assignments" ("id","role_key","user_id","agency_id","project_id","created_by") VALUES (${id}, ${roleKey}, ${userId}, ${agencyId}, ${projectId}, ${adminId})`;
    recordAudit(this.audit, adminId, 'create', ASSIGNMENT_ENTITY, id, { name: roleKey, after: { userId, agencyId, projectId } });
    return { id, roleKey, userId, agencyId, projectId };
  }

  async closeAssignment(adminId: string, id: string) {
    const done = await this.repo.prisma.$executeRaw`UPDATE "material_role_assignments" SET "is_active" = false, "deactivated_by" = ${adminId}, "deactivated_at" = now() WHERE "id" = ${id} AND "is_active"`;
    if (done !== 1) throw new NotFoundException('Assignment not found, or already closed');
    recordAudit(this.audit, adminId, 'delete', ASSIGNMENT_ENTITY, id, { note: 'closed' });
    return { id, isActive: false };
  }

  // ── settings ─────────────────────────────────────────────────────────────
  async settings() {
    const rows = await this.repo.prisma.$queryRaw<{ key: string; value: string; updatedAt: Date; updatedBy: string | null }[]>`SELECT "key", "value", "updated_at" AS "updatedAt", "updated_by" AS "updatedBy" FROM "material_settings" ORDER BY "key"`;
    return { settings: rows, editable: Object.fromEntries(Object.entries(SETTING_RULES).map(([k, r]) => [k, r.hint])) };
  }

  async setSetting(adminId: string, key: string, value: unknown) {
    const c = checkSetting(key, value);
    if (c.ok === false) throw new BadRequestException(c.error);
    const before = await this.repo.setting(key);
    await this.repo.prisma.$executeRaw`
      INSERT INTO "material_settings" ("key","value","updated_by") VALUES (${key}, ${c.value}, ${adminId})
      ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()`;
    recordAudit(this.audit, adminId, 'update', SETTING_ENTITY, key, { name: key, changes: ['value'], before: { value: before }, after: { value: c.value } });
    return { key, value: c.value };
  }

  // ── what agencies may request ────────────────────────────────────────────
  async items() {
    return this.repo.prisma.$queryRaw<{ id: string; code: string; name: string; category: string; isActive: boolean; agencyVisible: boolean; pricingType: string; unitPrice: string | null; priceIncludesVat: boolean; vatApplicable: boolean; maxPerRequest: number | null; lowStockThreshold: number | null }[]>`
      SELECT "id", "code", "name", "category", "is_active" AS "isActive", "agency_visible" AS "agencyVisible", "pricing_type" AS "pricingType", "unit_price"::text AS "unitPrice",
             "price_includes_vat" AS "priceIncludesVat", "vat_applicable" AS "vatApplicable", "max_per_request" AS "maxPerRequest", "low_stock_threshold" AS "lowStockThreshold"
      FROM "posm_items" ORDER BY "name"`;
  }

  async setItem(adminId: string, id: string, body: unknown) {
    const c = checkItemSettings(body);
    if (c.ok === false) throw new BadRequestException(c.error);
    const set = c.value;
    const cur = (await this.repo.catalogue([id]))[0];
    if (!cur) throw new NotFoundException('Item not found');
    const after = {
      agencyVisible: set.agencyVisible ?? cur.agencyVisible, pricingType: set.pricingType ?? cur.pricingType,
      unitPrice: set.unitPrice !== undefined ? set.unitPrice : cur.unitPrice, priceIncludesVat: set.priceIncludesVat ?? cur.priceIncludesVat,
      vatApplicable: set.vatApplicable ?? cur.vatApplicable, maxPerRequest: set.maxPerRequest !== undefined ? set.maxPerRequest : cur.maxPerRequest,
      lowStockThreshold: set.lowStockThreshold !== undefined ? set.lowStockThreshold : cur.lowStockThreshold,
    };
    // A paid item an agency can see must have a price, and a free one carries none that could be mistaken for a charge.
    if (after.pricingType === 'PAID' && after.agencyVisible && (after.unitPrice === null || (toSatang(after.unitPrice) ?? 0) <= 0)) throw new BadRequestException('A paid item needs a price before agencies can see it');
    await this.repo.prisma.$executeRaw`
      UPDATE "posm_items" SET "agency_visible" = ${after.agencyVisible}, "pricing_type" = ${after.pricingType}, "unit_price" = ${after.unitPrice}::numeric,
        "price_includes_vat" = ${after.priceIncludesVat}, "vat_applicable" = ${after.vatApplicable}, "max_per_request" = ${after.maxPerRequest}, "low_stock_threshold" = ${after.lowStockThreshold},
        "updated_at" = now() WHERE "id" = ${id}`;
    recordAudit(this.audit, adminId, 'update', 'posm_item', id, { name: cur.name, changes: Object.keys(set), before: { agencyVisible: cur.agencyVisible, pricingType: cur.pricingType, unitPrice: cur.unitPrice }, after: { agencyVisible: after.agencyVisible, pricingType: after.pricingType, unitPrice: after.unitPrice } });
    return { id, ...after };
  }

  // ── one warehouse per project ────────────────────────────────────────────
  async warehouses() {
    return this.repo.prisma.$queryRaw<{ id: string; name: string; isActive: boolean; projectId: string | null; projectName: string | null }[]>`
      SELECT l."id", l."name", l."is_active" AS "isActive", l."project_id" AS "projectId", p."name" AS "projectName" FROM "stock_locations" l LEFT JOIN "projects" p ON p."id" = l."project_id" ORDER BY l."name"`;
  }

  async linkWarehouse(adminId: string, locationId: string, projectId: string | null) {
    const db = this.repo.prisma;
    const loc = await db.$queryRaw<{ name: string; projectId: string | null }[]>`SELECT "name", "project_id" AS "projectId" FROM "stock_locations" WHERE "id" = ${locationId}`;
    if (!loc.length) throw new NotFoundException('Warehouse not found');
    if (projectId) {
      if (!(await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "projects" WHERE "id" = ${projectId}`).length) throw new BadRequestException('That project could not be found');
      const taken = await db.$queryRaw<{ name: string }[]>`SELECT "name" FROM "stock_locations" WHERE "project_id" = ${projectId} AND "id" <> ${locationId}`;
      if (taken.length) throw new ConflictException(`That project already has a warehouse (${taken[0].name}) — one warehouse per project`);
    } else {
      // taking the link away while requests hold stock there would strand them
      const held = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "material_requests" WHERE "location_id" = ${locationId} AND "flow_version" = 2 AND "stage" IN ('approved','preparing','ready','partially_issued')`;
      if (Number(held[0]?.n ?? 0) > 0) throw new ConflictException('Requisitions are holding stock in this warehouse — hand them over or cancel them first');
    }
    await db.$executeRaw`UPDATE "stock_locations" SET "project_id" = ${projectId}, "updated_at" = now() WHERE "id" = ${locationId}`;
    recordAudit(this.audit, adminId, 'update', 'stock_location', locationId, { name: loc[0].name, changes: ['projectId'], before: { projectId: loc[0].projectId }, after: { projectId } });
    return { id: locationId, projectId };
  }
}
