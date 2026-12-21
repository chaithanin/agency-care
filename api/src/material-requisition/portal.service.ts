import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { bangkokToday } from '../common/day-range';
import { materialRequestNo } from '../material-request/material-request.rules';
import { CatalogueRow, LineRow, RequestRow, RequisitionRepo, newId } from './requisition.repo';
import { fromSatang, paymentStatusOf, priceRequest, toSatang } from './requisition.pricing';
import { StaffRequisitionService } from './staff.service';
import {
  Action, EDITABLE_STAGES, REQUISITION_ENTITY, PortalDraftInput, STAGE_LABEL, Stage, agencyActions, availabilityOf, canDo,
  checkIdempotencyKey, checkPortalDraft, draftFingerprint, isStage, lineProblem, requestTypeOf,
} from './requisition.rules';

export interface PortalActor { userId: string; name: string; bookingUserId: string; agencyId: string; agencyCode: string; agencyName: string }

/** What the agency's own screens may see of a level: the role, never the person. */
export const LEVEL_LABEL = { 1: 'Agency manager', 2: 'Marketing' } as const;

interface Built {
  project: { projectId: string; code: string; name: string; warehouseId: string | null };
  requestType: 'FREE' | 'PAID';
  vatBp: number;
  lines: { item: CatalogueRow; qty: number; unitExVat: number; lineExVat: number; lineVat: number }[];
  totals: { subtotalExVat: number; vatAmount: number; grandTotal: number };
}

const isUnique = (e: unknown, what: string) => (e as { code?: string })?.code === 'P2010' && JSON.stringify((e as { meta?: unknown }).meta ?? '').includes(what);

/**
 * ── A rule for everything in this file that runs inside a transaction ───────
 * Production runs with a ONE-connection pool (see the comments in jwt.strategy.ts and cron-lock.ts). A query made
 * through `this.repo.prisma` while a transaction callback is open waits for a connection that the transaction itself
 * is holding — it never returns. So inside `$transaction(async (tx) => …)` every query goes through `tx`, with no
 * exception. The specs run with `connection_limit=1` to make a slip a failure here and not an outage there.
 *
 * The agency's side of a request (Marketing Materials, phase P3): browse, draft, send, cancel, confirm receipt.
 *
 * What makes it safe to expose to an outside account:
 *   - the agency is NEVER read from the request: it is the account's own agency, looked up here;
 *   - another agency's request is a 404, not a 403 (a stranger learns nothing about which ids exist);
 *   - prices, totals, VAT, stage and stock room are decided here; the body can name only a project,
 *     how it should reach them, a date, free text, and items with quantities;
 *   - stock is shown as a word (available / low / out), never as a number, and no warehouse is named;
 *   - the staff who decided are never named, only the level.
 */
@Injectable()
export class PortalService {
  constructor(private readonly repo: RequisitionRepo, private readonly staff: StaffRequisitionService, @Optional() private readonly audit?: AuditService) {}

  // ── who is asking ────────────────────────────────────────────────────────
  async actor(userId: string): Promise<PortalActor> {
    const a = await this.repo.portalAccount(userId);
    if (!a || !a.isActive || a.role !== 'agency_user' || !a.agencyId || !a.agencyCode || !a.bookingUserId) {
      throw new ForbiddenException('This account is not set up for Marketing Materials');
    }
    return { userId: a.id, name: a.name, bookingUserId: a.bookingUserId, agencyId: a.agencyId, agencyCode: a.agencyCode, agencyName: a.agencyName ?? a.agencyCode };
  }

  // ── browsing ─────────────────────────────────────────────────────────────
  async projects(actor: PortalActor) {
    const rows = await this.repo.projectsOfAccount(actor.bookingUserId);
    return rows.map((p) => ({ code: p.code, name: p.name, canRequest: !!p.warehouseId }));
  }

  async catalogue(actor: PortalActor, projectCode?: string) {
    const items = await this.repo.catalogue();
    let free: Record<string, number> | null = null;
    if (projectCode) {
      const project = (await this.repo.projectsOfAccount(actor.bookingUserId)).find((p) => p.code.toLowerCase() === projectCode.trim().toLowerCase());
      if (!project) throw new NotFoundException('Project not found');
      free = project.warehouseId ? await this.repo.freeAt(project.warehouseId, items.map((i) => i.id)) : {};
    }
    return items.map((i) => ({
      id: i.id, code: i.code, name: i.name, category: i.category, description: i.description, unit: i.unit,
      imageUrl: null as string | null, // the picture is served by a later phase; the column exists
      pricingType: i.pricingType,
      unitPrice: i.pricingType === 'PAID' ? i.unitPrice : null, priceIncludesVat: i.priceIncludesVat, vatApplicable: i.vatApplicable,
      maxPerRequest: i.maxPerRequest,
      // a word, or null when no project was chosen — never a count, never a location
      availability: free ? availabilityOf(free[i.id] ?? 0, i.lowStockThreshold ?? (i.reorderPoint > 0 ? i.reorderPoint : null)) : null,
    }));
  }

  // ── building a request from what the agency sent ─────────────────────────
  private async build(actor: PortalActor, input: PortalDraftInput, db: Prisma.TransactionClient | RequisitionRepo['prisma']): Promise<Built> {
    const project = (await this.repo.projectsOfAccount(actor.bookingUserId, db)).find((p) => p.code.toLowerCase() === input.projectCode.toLowerCase());
    if (!project) throw new BadRequestException('That project is not available to your account');

    const catalogue = await this.repo.catalogue(input.lines.map((l) => l.materialId), db);
    const byId = new Map(catalogue.map((c) => [c.id, c]));
    const lines: Built['lines'] = [];
    const priceable: { item: { pricingType: 'FREE' | 'PAID'; unitPrice: number | null; includesVat: boolean; vatApplicable: boolean }; qty: number }[] = [];
    for (const l of input.lines) {
      const item = byId.get(l.materialId);
      if (!item) throw new BadRequestException('One of the items could not be found');
      const problem = lineProblem({ name: item.name, isActive: item.isActive, agencyVisible: item.agencyVisible, pricingType: item.pricingType, unitPrice: item.unitPrice === null ? null : toSatang(item.unitPrice), maxPerRequest: item.maxPerRequest }, l.qty);
      if (problem) throw new BadRequestException(problem);
      priceable.push({ item: { pricingType: item.pricingType, unitPrice: item.unitPrice === null ? null : toSatang(item.unitPrice), includesVat: item.priceIncludesVat, vatApplicable: item.vatApplicable }, qty: l.qty });
      lines.push({ item, qty: l.qty, unitExVat: 0, lineExVat: 0, lineVat: 0 });
    }
    const type = requestTypeOf(lines.map((l) => l.item.pricingType));
    if (type.ok === false) throw new BadRequestException(type.error);
    const { bp } = await this.repo.vatBp(db);
    const priced = priceRequest(priceable, bp);
    lines.forEach((l, i) => { l.unitExVat = priced.lines[i].unitExVat; l.lineExVat = priced.lines[i].lineExVat; l.lineVat = priced.lines[i].lineVat; });
    return { project: { projectId: project.projectId, code: project.code, name: project.name, warehouseId: project.warehouseId }, requestType: type.type, vatBp: bp, lines, totals: priced.totals };
  }

  private async writeLines(tx: Prisma.TransactionClient, requestId: string, b: Built) {
    await tx.$executeRaw`DELETE FROM "material_request_items" WHERE "request_id" = ${requestId}`;
    for (const l of b.lines) {
      await tx.$executeRaw`
        INSERT INTO "material_request_items" ("id","request_id","item_id","code","name","unit","pricing_type","unit_price_ex_vat","vat_applicable","requested_qty","issued_qty","line_ex_vat","line_vat")
        VALUES (${newId('i')}, ${requestId}, ${l.item.id}, ${l.item.code}, ${l.item.name}, ${l.item.unit}, ${l.item.pricingType}, ${fromSatang(l.unitExVat)}::numeric,
                ${l.item.vatApplicable}, ${l.qty}, 0, ${fromSatang(l.lineExVat)}::numeric, ${fromSatang(l.lineVat)}::numeric)`;
    }
  }

  private money(b: Built) {
    return { sub: fromSatang(b.totals.subtotalExVat), vat: fromSatang(b.totals.vatAmount), grand: fromSatang(b.totals.grandTotal), rate: fromSatang(b.vatBp), pay: paymentStatusOf(b.requestType, b.totals.grandTotal, 0, false) };
  }

  // ── reading ──────────────────────────────────────────────────────────────
  private async own(actor: PortalActor, id: string, db: Prisma.TransactionClient | RequisitionRepo['prisma'] = this.repo.prisma, lock = false): Promise<RequestRow> {
    const r = await this.repo.requestById(id, db, lock);
    // A request that is not this agency's is "not found", exactly like one that does not exist.
    if (!r || r.agencyId !== actor.agencyId) throw new NotFoundException('Request not found');
    return r;
  }

  private async view(r: RequestRow, lines: LineRow[]) {
    const db = this.repo.prisma;
    const [history, issues, paid] = await Promise.all([
      db.$queryRaw<{ round: number; level: number; action: string; note: string | null; createdAt: Date }[]>`
        SELECT "round", "level", "action", "note", "created_at" AS "createdAt" FROM "material_request_approvals" WHERE "request_id" = ${r.id} ORDER BY "created_at", "id"`,
      db.$queryRaw<{ issuedAt: Date; lines: unknown }[]>`SELECT "issued_at" AS "issuedAt", "lines" FROM "material_request_issues" WHERE "request_id" = ${r.id} ORDER BY "issued_at", "id"`,
      db.$queryRaw<{ paid: string }[]>`SELECT COALESCE(SUM("amount"), 0)::text AS paid FROM "material_request_payments" WHERE "request_id" = ${r.id}`,
    ]);
    const stage = isStage(r.stage) ? r.stage : ('draft' as Stage);
    const grand = this.repo.satang(r.grandTotal);
    const paidSatang = this.repo.satang(paid[0]?.paid);
    return {
      id: r.id, requestNo: r.requestNo, stage: r.stage, stageLabel: STAGE_LABEL[stage],
      requestType: r.requestType, project: r.projectCode ? { code: r.projectCode, name: r.projectName } : null,
      fulfilmentMethod: r.fulfilmentMethod, deliveryAddress: r.deliveryAddress, neededBy: r.neededBy, purpose: r.purpose, note: r.note,
      returned: r.stage === 'revision_requested' ? { by: r.returnedLevel === 1 || r.returnedLevel === 2 ? LEVEL_LABEL[r.returnedLevel] : null, note: r.returnedNote } : null,
      lines: lines.map((l) => ({
        materialId: l.itemId, code: l.code, name: l.name, unit: l.unit, pricingType: l.pricingType,
        requestedQty: l.requestedQty, approvedQty: l.approvedQty, issuedQty: l.issuedQty,
        unitPriceExVat: l.pricingType === 'PAID' ? l.unitPriceExVat : null, lineExVat: l.lineExVat, lineVat: l.lineVat,
      })),
      money: r.requestType === 'PAID'
        ? { vatRate: r.vatRate, subtotalExVat: r.subtotalExVat, vatAmount: r.vatAmount, grandTotal: r.grandTotal, paid: fromSatang(paidSatang), balanceDue: fromSatang(grand - paidSatang), paymentStatus: r.paymentStatus }
        : null,
      // who decided, by level — never a name; a note only where the agency needs the reason
      history: history.map((h) => ({ round: h.round, level: h.level, by: LEVEL_LABEL[h.level === 2 ? 2 : 1], action: h.action, note: h.action === 'approve' ? null : h.note, at: h.createdAt })),
      handovers: issues.map((i) => ({ at: i.issuedAt, lines: Array.isArray(i.lines) ? i.lines : [] })),
      actions: agencyActions(r.stage), createdAt: r.createdAt, updatedAt: r.updatedAt, receivedAt: r.receivedAt, completedAt: r.completedAt,
    };
  }

  async list(actor: PortalActor, stage?: string) {
    if (stage && !isStage(stage)) throw new BadRequestException('Unknown stage');
    const rows = await this.repo.requestsOfAgency(actor.agencyId, stage);
    return rows.map((r) => {
      const st = isStage(r.stage) ? r.stage : ('draft' as Stage);
      return {
        id: r.id, requestNo: r.requestNo, stage: r.stage, stageLabel: STAGE_LABEL[st], requestType: r.requestType,
        project: r.projectCode ? { code: r.projectCode, name: r.projectName } : null, neededBy: r.neededBy,
        grandTotal: r.requestType === 'PAID' ? r.grandTotal : null, paymentStatus: r.requestType === 'PAID' ? r.paymentStatus : null,
        actions: agencyActions(r.stage), createdAt: r.createdAt, updatedAt: r.updatedAt,
      };
    });
  }

  async get(actor: PortalActor, id: string) {
    const r = await this.own(actor, id);
    return this.view(r, await this.repo.lines(r.id));
  }

  // ── writing ──────────────────────────────────────────────────────────────
  private asDraft(r: RequestRow, lines: LineRow[]): PortalDraftInput {
    return {
      projectCode: r.projectCode ?? '', fulfilmentMethod: (r.fulfilmentMethod as PortalDraftInput['fulfilmentMethod']) ?? null, deliveryAddress: r.deliveryAddress,
      neededBy: r.neededBy, purpose: r.purpose, note: r.note, lines: lines.map((l) => ({ materialId: l.itemId, qty: l.requestedQty })),
    };
  }

  /** `created` is false when the same Idempotency-Key was already used for the same request: the first answer is returned again. */
  async create(actor: PortalActor, body: unknown, rawKey: unknown): Promise<{ created: boolean; request: Awaited<ReturnType<PortalService['view']>> }> {
    const key = checkIdempotencyKey(rawKey);
    if (key.ok === false) throw new BadRequestException(key.error);
    const checked = checkPortalDraft(body);
    if (checked.ok === false) throw new BadRequestException(checked.error);
    const input = checked.value;

    const replay = async () => {
      const prior = await this.repo.byIdempotencyKey(actor.agencyId, key.key);
      if (!prior) return null;
      const lines = await this.repo.lines(prior.id);
      if (draftFingerprint(this.asDraft(prior, lines)) !== draftFingerprint(input)) {
        throw new ConflictException('This Idempotency-Key was already used for a different request');
      }
      return { created: false, request: await this.view(prior, lines) };
    };
    const again = await replay();
    if (again) return again;

    const built = await this.build(actor, input, this.repo.prisma);
    const m = this.money(built);
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = newId();
      let created_no = '';
      try {
        await this.repo.prisma.$transaction(async (tx) => {
          // Numbering is "how many today, plus one". Taking this lock first makes the readers of the count queue up, so
          // two requests never choose the same number; the unique index remains the last word against the old screens.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('material_request_no'))`;
          const requestNo = await this.repo.nextRequestNo(bangkokToday(), materialRequestNo, tx);
          created_no = requestNo;
          await tx.$executeRaw`
            INSERT INTO "material_requests" ("id","request_no","agency_id","purpose","needed_by","deliver_to","note","items","stage","created_by_id","updated_at",
              "flow_version","request_type","project_id","fulfilment_method","delivery_address","requester_user_id","idempotency_key","submit_round",
              "vat_rate","subtotal_ex_vat","vat_amount","grand_total","payment_status")
            VALUES (${id}, ${requestNo}, ${actor.agencyId}, ${input.purpose}, ${input.neededBy}::date, ${input.deliveryAddress}, ${input.note}, '[]'::jsonb, 'draft', ${actor.userId}, now(),
              2, ${built.requestType}, ${built.project.projectId}, ${input.fulfilmentMethod}, ${input.deliveryAddress}, ${actor.userId}, ${key.key}, 0,
              ${m.rate}::numeric, ${m.sub}::numeric, ${m.vat}::numeric, ${m.grand}::numeric, ${m.pay})`;
          await this.writeLines(tx, id, built);
        });
        recordAudit(this.audit, actor.userId, 'create', REQUISITION_ENTITY, id, { name: created_no, note: `draft by agency ${actor.agencyCode}` });
        return { created: true, request: await this.get(actor, id) };
      } catch (e) {
        if (isUnique(e, 'idempotency_key')) { const r = await replay(); if (r) return r; }
        if (isUnique(e, 'request_no')) continue; // somebody else took that number; ask again
        throw e;
      }
    }
    throw new ConflictException('Could not number this request — please try again');
  }

  async update(actor: PortalActor, id: string, body: unknown) {
    const checked = checkPortalDraft(body);
    if (checked.ok === false) throw new BadRequestException(checked.error);
    const input = checked.value;
    await this.repo.prisma.$transaction(async (tx) => {
      const r = await this.own(actor, id, tx, true);
      if (!canDo('edit', r.stage)) throw new ConflictException(`A request that is "${STAGE_LABEL[r.stage as Stage] ?? r.stage}" can no longer be edited`);
      const built = await this.build(actor, input, tx);
      const m = this.money(built);
      const done = await tx.$executeRaw`
        UPDATE "material_requests" SET "purpose" = ${input.purpose}, "needed_by" = ${input.neededBy}::date, "deliver_to" = ${input.deliveryAddress}, "note" = ${input.note},
          "request_type" = ${built.requestType}, "project_id" = ${built.project.projectId}, "fulfilment_method" = ${input.fulfilmentMethod}, "delivery_address" = ${input.deliveryAddress},
          "vat_rate" = ${m.rate}::numeric, "subtotal_ex_vat" = ${m.sub}::numeric, "vat_amount" = ${m.vat}::numeric, "grand_total" = ${m.grand}::numeric, "payment_status" = ${m.pay}, "updated_at" = now()
        WHERE "id" = ${id} AND "stage" = ${r.stage}`;
      if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
      await this.writeLines(tx, id, built);
    });
    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { note: 'edited by agency' });
    return this.get(actor, id);
  }

  async submit(actor: PortalActor, id: string) {
    await this.repo.prisma.$transaction(async (tx) => {
      const r = await this.own(actor, id, tx, true);
      if (!canDo('submit', r.stage)) throw new ConflictException('This request has already been sent');
      const lines = await this.repo.lines(id, tx);
      // Re-read the catalogue and the rate now: the figures the agency approves are the ones at the moment of sending.
      const built = await this.build(actor, this.asDraft(r, lines), tx);
      if (!built.project.warehouseId) throw new ConflictException('This project has no stock room set up yet — please contact marketing');
      const m = this.money(built);
      const done = await tx.$executeRaw`
        UPDATE "material_requests" SET "stage" = 'pending_l1', "submit_round" = "submit_round" + 1, "request_type" = ${built.requestType}, "location_id" = NULL,
          "vat_rate" = ${m.rate}::numeric, "subtotal_ex_vat" = ${m.sub}::numeric, "vat_amount" = ${m.vat}::numeric, "grand_total" = ${m.grand}::numeric, "payment_status" = ${m.pay},
          "returned_level" = NULL, "returned_note" = NULL, "updated_at" = now()
        WHERE "id" = ${id} AND "stage" = ${r.stage}`;
      if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
      await this.writeLines(tx, id, built);
    });
    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { note: 'sent for approval' });
    void this.staff.notifyNew(id);
    return this.get(actor, id);
  }

  async cancel(actor: PortalActor, id: string) {
    const r = await this.own(actor, id);
    if (!canDo('cancel', r.stage)) throw new ConflictException('This request can no longer be cancelled');
    const done = await this.repo.prisma.$executeRaw`UPDATE "material_requests" SET "stage" = 'cancelled', "updated_at" = now() WHERE "id" = ${id} AND "stage" = ${r.stage} AND "agency_id" = ${actor.agencyId}`;
    if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { note: `cancelled by agency (was ${r.stage})` });
    return this.get(actor, id);
  }

  async receive(actor: PortalActor, id: string) {
    const r = await this.own(actor, id);
    if (!canDo('receive', r.stage)) throw new ConflictException('There is nothing to confirm yet');
    const done = await this.repo.prisma.$executeRaw`
      UPDATE "material_requests" SET "stage" = 'completed', "received_at" = now(), "received_by_user_id" = ${actor.userId}, "completed_at" = now(), "updated_at" = now()
      WHERE "id" = ${id} AND "stage" = 'issued' AND "agency_id" = ${actor.agencyId}`;
    if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { note: 'receipt confirmed by agency' });
    return this.get(actor, id);
  }

  /** A rejected request is over; this starts a new draft from it. */
  async copy(actor: PortalActor, id: string) {
    const r = await this.own(actor, id);
    if (!canDo('copy', r.stage)) throw new ConflictException('Only a rejected request can be copied');
    const lines = await this.repo.lines(id);
    const draft = this.asDraft(r, lines);
    // a fresh key per copy: copying twice makes two drafts, as asked
    return (await this.create(actor, { ...draft, items: draft.lines }, `copy:${id}:${newId('')}`)).request;
  }
}

export type { Action };
export { EDITABLE_STAGES, REQUISITION_ENTITY };
