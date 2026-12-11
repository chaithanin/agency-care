import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RESERVING_STAGES } from './requisition.rules';
import { DEFAULT_VAT_RATE, parseVatRate, toSatang } from './requisition.pricing';

/**
 * Reads and writes of the flow-2 request, in SQL.
 *
 * The new columns on `material_requests`, `posm_items`, `users`, `projects` and `stock_locations` are
 * not in the Prisma models on purpose (see prisma/materials-requisition.migration.ts): a model that
 * names a column reads it on every query of the OLD screens too. So this file is the one place that
 * knows those column names. Every method takes the transaction client when it is part of a write.
 */
type Db = PrismaService | Prisma.TransactionClient;

export const newId = (prefix = 'c') => `${prefix}${randomBytes(12).toString('hex')}`;

export interface RequestRow {
  id: string; requestNo: string; agencyId: string; stage: string; flowVersion: number; requestType: 'FREE' | 'PAID';
  projectId: string | null; projectName: string | null; projectCode: string | null;
  fulfilmentMethod: string | null; deliveryAddress: string | null; neededBy: string | null; purpose: string | null; note: string | null;
  requesterUserId: string | null; createdById: string | null; idempotencyKey: string | null; submitRound: number; locationId: string | null;
  vatRate: string | null; subtotalExVat: string; vatAmount: string; grandTotal: string; paymentStatus: string;
  returnedLevel: number | null; returnedNote: string | null; receivedAt: Date | null; completedAt: Date | null; createdAt: Date; updatedAt: Date;
}

export interface LineRow {
  id: string; requestId: string; itemId: string; code: string; name: string; unit: string; pricingType: 'FREE' | 'PAID';
  unitPriceExVat: string; vatApplicable: boolean; requestedQty: number; approvedQty: number | null; issuedQty: number; lineExVat: string; lineVat: string;
}

export interface CatalogueRow {
  id: string; code: string; name: string; category: string; description: string | null; unit: string; isActive: boolean;
  pricingType: 'FREE' | 'PAID'; unitPrice: string | null; priceIncludesVat: boolean; vatApplicable: boolean; agencyVisible: boolean;
  maxPerRequest: number | null; lowStockThreshold: number | null; reorderPoint: number; imagePath: string | null;
}

const REQUEST_SELECT = Prisma.sql`
  r."id", r."request_no" AS "requestNo", r."agency_id" AS "agencyId", r."stage", r."flow_version" AS "flowVersion", r."request_type" AS "requestType",
  r."project_id" AS "projectId", p."name" AS "projectName", p."booking_code" AS "projectCode",
  r."fulfilment_method" AS "fulfilmentMethod", r."delivery_address" AS "deliveryAddress", r."needed_by"::text AS "neededBy", r."purpose", r."note",
  r."requester_user_id" AS "requesterUserId", r."created_by_id" AS "createdById", r."idempotency_key" AS "idempotencyKey", r."submit_round" AS "submitRound",
  r."location_id" AS "locationId", r."vat_rate"::text AS "vatRate", r."subtotal_ex_vat"::text AS "subtotalExVat", r."vat_amount"::text AS "vatAmount",
  r."grand_total"::text AS "grandTotal", r."payment_status" AS "paymentStatus", r."returned_level" AS "returnedLevel", r."returned_note" AS "returnedNote",
  r."received_at" AS "receivedAt", r."completed_at" AS "completedAt", r."created_at" AS "createdAt", r."updated_at" AS "updatedAt"`;

const CATALOGUE_SELECT = Prisma.sql`
  i."id", i."code", i."name", i."category", i."description", i."unit", i."is_active" AS "isActive", i."pricing_type" AS "pricingType",
  i."unit_price"::text AS "unitPrice", i."price_includes_vat" AS "priceIncludesVat", i."vat_applicable" AS "vatApplicable",
  i."agency_visible" AS "agencyVisible", i."max_per_request" AS "maxPerRequest", i."low_stock_threshold" AS "lowStockThreshold",
  i."reorder_point" AS "reorderPoint", i."image_path" AS "imagePath"`;

@Injectable()
export class RequisitionRepo {
  constructor(readonly prisma: PrismaService) {}

  // ── settings ─────────────────────────────────────────────────────────────
  async setting(key: string, db: Db = this.prisma): Promise<string | null> {
    const r = await db.$queryRaw<{ value: string }[]>`SELECT "value" FROM "material_settings" WHERE "key" = ${key}`;
    return r[0]?.value ?? null;
  }

  /** The VAT rate to copy onto a request, in basis points. A bad stored value falls back to the default, loudly in the return. */
  async vatBp(db: Db = this.prisma): Promise<{ bp: number; usedDefault: boolean }> {
    const raw = await this.setting('vat_rate_default', db);
    const bp = parseVatRate(raw ?? DEFAULT_VAT_RATE);
    if (bp === null) return { bp: parseVatRate(DEFAULT_VAT_RATE) as number, usedDefault: true };
    return { bp, usedDefault: raw === null };
  }

  async requirePaymentBeforeIssue(db: Db = this.prisma): Promise<boolean> {
    return (await this.setting('require_payment_before_issue', db)) !== 'false';
  }

  /** On unless an administrator switched it off: a hand-over carries at least one file as proof. */
  async requireHandoverEvidence(db: Db = this.prisma): Promise<boolean> {
    return (await this.setting('require_handover_evidence', db)) !== 'false';
  }

  /** On unless an administrator switched it off: nobody both approves (level 2) and hands over / takes the money for one round. */
  async separateDuties(db: Db = this.prisma): Promise<boolean> {
    return (await this.setting('separate_duties', db)) !== 'false';
  }

  // ── requests ─────────────────────────────────────────────────────────────
  async requestById(id: string, db: Db = this.prisma, lock = false): Promise<RequestRow | null> {
    const rows = await db.$queryRaw<RequestRow[]>(Prisma.sql`
      SELECT ${REQUEST_SELECT} FROM "material_requests" r LEFT JOIN "projects" p ON p."id" = r."project_id"
      WHERE r."id" = ${id} AND r."flow_version" = 2 ${lock ? Prisma.sql`FOR UPDATE OF r` : Prisma.empty}`);
    return rows[0] ?? null;
  }

  async requestsOfAgency(agencyId: string, stage?: string, limit = 200): Promise<RequestRow[]> {
    return this.prisma.$queryRaw<RequestRow[]>(Prisma.sql`
      SELECT ${REQUEST_SELECT} FROM "material_requests" r LEFT JOIN "projects" p ON p."id" = r."project_id"
      WHERE r."agency_id" = ${agencyId} AND r."flow_version" = 2 ${stage ? Prisma.sql`AND r."stage" = ${stage}` : Prisma.empty}
      ORDER BY r."created_at" DESC LIMIT ${limit}`);
  }

  async byIdempotencyKey(agencyId: string, key: string, db: Db = this.prisma): Promise<RequestRow | null> {
    const rows = await db.$queryRaw<RequestRow[]>(Prisma.sql`
      SELECT ${REQUEST_SELECT} FROM "material_requests" r LEFT JOIN "projects" p ON p."id" = r."project_id"
      WHERE r."agency_id" = ${agencyId} AND r."idempotency_key" = ${key}`);
    return rows[0] ?? null;
  }

  async lines(requestId: string, db: Db = this.prisma, lock = false): Promise<LineRow[]> {
    return db.$queryRaw<LineRow[]>(Prisma.sql`
      SELECT "id", "request_id" AS "requestId", "item_id" AS "itemId", "code", "name", "unit", "pricing_type" AS "pricingType",
             "unit_price_ex_vat"::text AS "unitPriceExVat", "vat_applicable" AS "vatApplicable", "requested_qty" AS "requestedQty",
             "approved_qty" AS "approvedQty", "issued_qty" AS "issuedQty", "line_ex_vat"::text AS "lineExVat", "line_vat"::text AS "lineVat"
      FROM "material_request_items" WHERE "request_id" = ${requestId} ORDER BY "name", "id" ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`);
  }

  /** The next request number of the day. Two writers may read the same count; the unique index refuses the second and the caller asks again. */
  async nextRequestNo(day: string, build: (day: string, existing: number) => string, db: Db = this.prisma): Promise<string> {
    const prefix = build(day, 0).slice(0, -2);
    const r = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "material_requests" WHERE "request_no" LIKE ${prefix + '%'}`;
    return build(day, Number(r[0]?.n ?? 0));
  }

  // ── catalogue ────────────────────────────────────────────────────────────
  async catalogue(ids?: string[], db: Db = this.prisma): Promise<CatalogueRow[]> {
    return db.$queryRaw<CatalogueRow[]>(Prisma.sql`
      SELECT ${CATALOGUE_SELECT} FROM "posm_items" i
      WHERE ${ids ? Prisma.sql`i."id" = ANY(${ids}::text[])` : Prisma.sql`i."is_active" AND i."agency_visible"`} ORDER BY i."name"`);
  }

  // ── stock, per warehouse ─────────────────────────────────────────────────
  /** The one warehouse of a project, if it has one and it is in use. */
  async warehouseOfProject(projectId: string, db: Db = this.prisma): Promise<string | null> {
    const r = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "stock_locations" WHERE "project_id" = ${projectId} AND "is_active"`;
    return r[0]?.id ?? null;
  }

  /** On hand minus promised, per item, at one warehouse. `exceptRequestId` leaves one request's own promise out. */
  async freeAt(locationId: string, itemIds: string[], db: Db = this.prisma, exceptRequestId: string | null = null): Promise<Record<string, number>> {
    if (!itemIds.length) return {};
    const [on, held] = await Promise.all([
      db.$queryRaw<{ itemId: string; qty: number }[]>`SELECT "item_id" AS "itemId", "qty" FROM "stock_balances" WHERE "location_id" = ${locationId} AND "item_id" = ANY(${itemIds}::text[])`,
      db.$queryRaw<{ itemId: string; held: bigint }[]>(Prisma.sql`
        SELECT i."item_id" AS "itemId", COALESCE(SUM(i."approved_qty" - i."issued_qty"), 0)::bigint AS held
        FROM "material_request_items" i JOIN "material_requests" r ON r."id" = i."request_id"
        WHERE r."location_id" = ${locationId} AND r."stage" = ANY(${[...RESERVING_STAGES]}::text[]) AND i."item_id" = ANY(${itemIds}::text[])
          ${exceptRequestId ? Prisma.sql`AND r."id" <> ${exceptRequestId}` : Prisma.empty}
        GROUP BY i."item_id"`),
    ]);
    const out: Record<string, number> = {};
    for (const id of itemIds) out[id] = 0;
    for (const r of on) out[r.itemId] = r.qty;
    for (const h of held) out[h.itemId] = (out[h.itemId] ?? 0) - Number(h.held);
    return out;
  }

  // ── the agency's account ─────────────────────────────────────────────────
  async portalAccount(userId: string): Promise<{ id: string; name: string; bookingUserId: string | null; agencyId: string | null; agencyCode: string | null; agencyName: string | null; isActive: boolean; role: string } | null> {
    const r = await this.prisma.$queryRaw<{ id: string; name: string; bookingUserId: string | null; agencyId: string | null; agencyCode: string | null; agencyName: string | null; isActive: boolean; role: string }[]>`
      SELECT u."id", u."name", u."booking_user_id" AS "bookingUserId", u."agency_id" AS "agencyId", a."code" AS "agencyCode", a."name" AS "agencyName",
             u."is_active" AS "isActive", u."role"::text AS "role"
      FROM "users" u LEFT JOIN "agencies" a ON a."id" = u."agency_id" WHERE u."id" = ${userId}`;
    return r[0] ?? null;
  }

  /** Projects the account may work in AND that are linked to a project here. */
  async projectsOfAccount(bookingUserId: string, db: Db = this.prisma): Promise<{ key: string; code: string; projectId: string; name: string; warehouseId: string | null }[]> {
    return db.$queryRaw`
      SELECT bp."project_key" AS "key", bp."project_code" AS "code", bp."project_id" AS "projectId", p."name" AS "name",
             (SELECT l."id" FROM "stock_locations" l WHERE l."project_id" = p."id" AND l."is_active") AS "warehouseId"
      FROM "booking_user_projects" bp JOIN "projects" p ON p."id" = bp."project_id"
      WHERE lower(bp."booking_user_id") = lower(${bookingUserId}) AND bp."project_code" IS NOT NULL ORDER BY p."name"`;
  }

  // ── conversions ──────────────────────────────────────────────────────────
  satang(v: string | null | undefined): number { return toSatang(v ?? '0') ?? 0; }
}
