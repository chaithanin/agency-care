import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { recordAudit } from '../audit/audit-record';
import { promisedByItem, STOCK_PROMISE_LOCK } from '../material-request/material-request.rules';
import { AssignmentRow, Approvers, approversFor, financeFor } from './requisition.approvers';
import { fromSatang, paymentStatusOf, repriceLine, toSatang } from './requisition.pricing';
import { LineRow, RequestRow, RequisitionRepo, newId } from './requisition.repo';
import { REQUISITION_ENTITY, Stage, STAGE_LABEL, approvalLevelAt, canDo, isStage, separationProblem } from './requisition.rules';

export interface StaffActor { userId: string; name: string; role?: string | null; position?: string | null }

/** Management accounts: may look at everything and administer the flow. They are not approvers by being managers. */
export const isRequisitionAdmin = (a: StaffActor) => a.role === 'manager' || a.role === 'admin' || a.role === 'super_admin';

export type Decision = 'approve' | 'reject' | 'return';

/** The switch these notifications answer to on the Notification Center page (notification-gate/registry.ts). */
const KEY = 'material_request_updates';

type Tx = Prisma.TransactionClient;

/**
 * The staff side of a flow-2 request: who may decide it, and deciding it (phase P4).
 *
 * What makes it safe:
 *   - Who may decide is read from the `material_role_assignments` table and from who looks after the agency
 *     (requisition.approvers.ts). Being an administrator does not make anyone an approver.
 *   - The decision is a conditional UPDATE (`… WHERE stage = <the stage that was read>`): two people pressing two
 *     buttons on one request cannot both succeed, and neither can the same person twice.
 *   - Nobody decides their own request, and one person cannot approve both levels of one round.
 *   - Approving at level 2 reserves the stock under the same advisory lock every spender takes, and refuses
 *     what is not free — counting what other requests hold, old and new.
 *   - Rejecting or sending back needs a reason (also enforced by a CHECK in the database).
 *   - Every decision is a row in an append-only table, written in the same transaction as the stage change.
 *
 * Inside `$transaction(async (tx) => …)` every query goes through `tx` — production runs a one-connection pool.
 */
@Injectable()
export class StaffRequisitionService {
  /**
   * `notifier` is NOT optional on purpose: an @Optional() dependency that the module forgot to import is a silent
   * "nobody is ever told" — the application starts, and approvers never learn they have something waiting. Required, a
   * missing import stops the application at start (application wiring spec). Specs pass a fake.
   */
  constructor(readonly repo: RequisitionRepo, private readonly notifier: NotificationService, @Optional() private readonly audit?: AuditService) {}

  // ── who may decide ───────────────────────────────────────────────────────
  async assignments(db: Tx | RequisitionRepo['prisma'] = this.repo.prisma): Promise<AssignmentRow[]> {
    return db.$queryRaw<AssignmentRow[]>`
      SELECT a."role_key" AS "roleKey", a."user_id" AS "userId", a."agency_id" AS "agencyId", a."project_id" AS "projectId"
      FROM "material_role_assignments" a JOIN "users" u ON u."id" = a."user_id"
      WHERE a."is_active" AND u."is_active"`;
  }

  /** Active Agency Support Managers: those assigned to the agency, and all of them. */
  async supportManagers(agencyId: string | null, db: Tx | RequisitionRepo['prisma'] = this.repo.prisma): Promise<{ assigned: string[]; all: string[] }> {
    const all = await db.$queryRaw<{ userId: string }[]>`
      SELECT e."user_id" AS "userId" FROM "employees" e JOIN "users" u ON u."id" = e."user_id"
      WHERE e."is_active" AND u."is_active" AND e."position"::text = 'agency_support_manager'`;
    const assigned = agencyId
      ? await db.$queryRaw<{ userId: string }[]>`
          SELECT e."user_id" AS "userId" FROM "agency_assignments" aa JOIN "employees" e ON e."id" = aa."employee_id" JOIN "users" u ON u."id" = e."user_id"
          WHERE aa."agency_id" = ${agencyId} AND aa."is_active" AND e."is_active" AND u."is_active" AND e."position"::text = 'agency_support_manager'`
      : [];
    return { assigned: assigned.map((r) => r.userId), all: all.map((r) => r.userId) };
  }

  async approversOf(r: Pick<RequestRow, 'agencyId' | 'projectId'>, level: 1 | 2, db: Tx | RequisitionRepo['prisma'] = this.repo.prisma): Promise<Approvers> {
    const [rows, managers] = await Promise.all([this.assignments(db), level === 1 ? this.supportManagers(r.agencyId, db) : Promise.resolve({ assigned: [], all: [] })]);
    return approversFor(level, rows, { agencyId: r.agencyId, projectId: r.projectId }, managers);
  }

  async financeOf(r: Pick<RequestRow, 'agencyId' | 'projectId'>, db: Tx | RequisitionRepo['prisma'] = this.repo.prisma): Promise<string[]> {
    return financeFor(await this.assignments(db), { agencyId: r.agencyId, projectId: r.projectId });
  }

  // ── what a staff member sees ─────────────────────────────────────────────
  private asStaffView(r: RequestRow) {
    const st: Stage = isStage(r.stage) ? r.stage : 'draft';
    return {
      id: r.id, requestNo: r.requestNo, stage: r.stage, stageLabel: STAGE_LABEL[st], requestType: r.requestType,
      agencyId: r.agencyId, project: r.projectCode ? { code: r.projectCode, name: r.projectName } : null,
      neededBy: r.neededBy, grandTotal: r.requestType === 'PAID' ? r.grandTotal : null, paymentStatus: r.paymentStatus,
      submitRound: r.submitRound, createdAt: r.createdAt, updatedAt: r.updatedAt,
    };
  }

  private async agencyNames(ids: string[]): Promise<Map<string, { name: string; code: string }>> {
    if (!ids.length) return new Map();
    const rows = await this.repo.prisma.agency.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, code: true } });
    return new Map(rows.map((a) => [a.id, { name: a.name, code: a.code }]));
  }

  /** Requests waiting for this person to decide. */
  async inbox(actor: StaffActor) {
    const pending = await this.repo.prisma.$queryRaw<RequestRow[]>`
      SELECT r."id", r."request_no" AS "requestNo", r."agency_id" AS "agencyId", r."stage", r."request_type" AS "requestType", r."project_id" AS "projectId",
             p."name" AS "projectName", p."booking_code" AS "projectCode", r."needed_by"::text AS "neededBy", r."grand_total"::text AS "grandTotal",
             r."payment_status" AS "paymentStatus", r."submit_round" AS "submitRound", r."created_at" AS "createdAt", r."updated_at" AS "updatedAt"
      FROM "material_requests" r LEFT JOIN "projects" p ON p."id" = r."project_id"
      WHERE r."flow_version" = 2 AND r."stage" IN ('pending_l1','pending_l2') ORDER BY r."updated_at" LIMIT 500`;
    if (!pending.length) return [];
    const [rows, managers, names] = await Promise.all([
      this.assignments(), this.supportManagers(null), this.agencyNames(pending.map((r) => r.agencyId)),
    ]);
    // assigned managers differ per agency: one query for all the agencies in the list
    const agencyIds = [...new Set(pending.map((r) => r.agencyId))];
    const assignedRows = agencyIds.length
      ? await this.repo.prisma.$queryRaw<{ agencyId: string; userId: string }[]>`
          SELECT aa."agency_id" AS "agencyId", e."user_id" AS "userId" FROM "agency_assignments" aa JOIN "employees" e ON e."id" = aa."employee_id" JOIN "users" u ON u."id" = e."user_id"
          WHERE aa."agency_id" = ANY(${agencyIds}::text[]) AND aa."is_active" AND e."is_active" AND u."is_active" AND e."position"::text = 'agency_support_manager'`
      : [];
    const assignedBy = new Map<string, string[]>();
    for (const a of assignedRows) assignedBy.set(a.agencyId, [...(assignedBy.get(a.agencyId) ?? []), a.userId]);
    return pending
      .filter((r) => {
        const level = approvalLevelAt(r.stage) as 1 | 2;
        const a = approversFor(level, rows, { agencyId: r.agencyId, projectId: r.projectId }, { assigned: assignedBy.get(r.agencyId) ?? [], all: managers.all });
        return a.userIds.includes(actor.userId);
      })
      .map((r) => ({ ...this.asStaffView(r), level: approvalLevelAt(r.stage), agency: names.get(r.agencyId) ?? null }));
  }

  /** Everything, for management and for those who work on requests (a request they cannot open is one they cannot answer). */
  async list(actor: StaffActor, filter: { stage?: string } = {}) {
    if (filter.stage && !isStage(filter.stage)) throw new BadRequestException('Unknown stage');
    const access = await this.accessOf(actor);
    if (!access.any) throw new ForbiddenException('You do not work on marketing requisitions');
    const rows = await this.repo.prisma.$queryRaw<RequestRow[]>(Prisma.sql`
      SELECT r."id", r."request_no" AS "requestNo", r."agency_id" AS "agencyId", r."stage", r."request_type" AS "requestType", r."project_id" AS "projectId",
             p."name" AS "projectName", p."booking_code" AS "projectCode", r."needed_by"::text AS "neededBy", r."grand_total"::text AS "grandTotal",
             r."payment_status" AS "paymentStatus", r."submit_round" AS "submitRound", r."created_at" AS "createdAt", r."updated_at" AS "updatedAt"
      FROM "material_requests" r LEFT JOIN "projects" p ON p."id" = r."project_id"
      WHERE r."flow_version" = 2 ${filter.stage ? Prisma.sql`AND r."stage" = ${filter.stage}` : Prisma.empty}
        ${access.all ? Prisma.empty : access.fulfil && !access.finance ? Prisma.sql`AND r."stage" = ANY(${['approved', 'preparing', 'ready', 'partially_issued', 'issued', 'completed']}::text[])` : access.finance && !access.fulfil ? Prisma.sql`AND r."request_type" = 'PAID'` : Prisma.empty}
      ORDER BY r."created_at" DESC LIMIT 500`);
    const names = await this.agencyNames(rows.map((r) => r.agencyId));
    return rows.map((r) => ({ ...this.asStaffView(r), agency: names.get(r.agencyId) ?? null }));
  }

  /** What this person can be to requests in general: used to decide what to show them. */
  async accessOf(actor: StaffActor): Promise<{ all: boolean; approver: boolean; finance: boolean; fulfil: boolean; any: boolean }> {
    const all = isRequisitionAdmin(actor);
    const rows = await this.assignments();
    const approver = rows.some((r) => r.userId === actor.userId && (r.roleKey === 'approver_l1' || r.roleKey === 'approver_l2'))
      || (await this.supportManagers(null)).all.includes(actor.userId);
    const finance = rows.some((r) => r.userId === actor.userId && r.roleKey === 'finance');
    const fulfil = await this.canFulfil(actor);
    return { all, approver, finance, fulfil, any: all || approver || finance || fulfil };
  }

  /** The inventory's own rule (managers and Agency Support) — asked, not copied. */
  async canFulfil(actor: StaffActor): Promise<boolean> {
    const { inventoryCan } = await import('../inventory/inventory.permissions');
    return inventoryCan.postTransaction({ userId: actor.userId, role: actor.role ?? undefined, position: actor.position });
  }

  async get(actor: StaffActor, id: string) {
    const r = await this.repo.requestById(id);
    if (!r) throw new NotFoundException('Request not found');
    const [access, l1, l2, finance] = await Promise.all([this.accessOf(actor), this.approversOf(r, 1), this.approversOf(r, 2), this.financeOf(r)]);
    const mine = { l1: l1.userIds.includes(actor.userId), l2: l2.userIds.includes(actor.userId), finance: finance.includes(actor.userId) };
    const seen = access.all || mine.l1 || mine.l2 || mine.finance || (access.fulfil && ['approved', 'preparing', 'ready', 'partially_issued', 'issued', 'completed'].includes(r.stage));
    if (!seen) throw new NotFoundException('Request not found'); // not "forbidden": a stranger learns nothing about which ids exist
    const db = this.repo.prisma;
    const [lines, history, issues, payments, names] = await Promise.all([
      this.repo.lines(id),
      db.$queryRaw<{ round: number; level: number; action: string; byName: string; note: string | null; qtyChanges: unknown; createdAt: Date }[]>`
        SELECT "round", "level", "action", "by_name" AS "byName", "note", "qty_changes" AS "qtyChanges", "created_at" AS "createdAt" FROM "material_request_approvals" WHERE "request_id" = ${id} ORDER BY "created_at", "id"`,
      db.$queryRaw<{ id: string; issuedAt: Date; issuedByName: string; lines: unknown; note: string | null }[]>`
        SELECT "id", "issued_at" AS "issuedAt", "issued_by_name" AS "issuedByName", "lines", "note" FROM "material_request_issues" WHERE "request_id" = ${id} ORDER BY "issued_at", "id"`,
      db.$queryRaw<{ id: string; kind: string; amount: string; method: string | null; reference: string | null; paidAt: Date; recordedByName: string; note: string | null }[]>`
        SELECT "id", "kind", "amount"::text AS "amount", "method", "reference", "paid_at" AS "paidAt", "recorded_by_name" AS "recordedByName", "note" FROM "material_request_payments" WHERE "request_id" = ${id} ORDER BY "created_at", "id"`,
      this.agencyNames([r.agencyId]),
    ]);
    // the proof kept with each hand-over (one file is stored once per log row; show it once)
    const proof = await db.$queryRaw<{ issueId: string; distributionId: string; fileId: string; name: string; mime: string | null; size: number | null }[]>`
      SELECT DISTINCT ON (d."issue_id", f."path") d."issue_id" AS "issueId", d."id" AS "distributionId", f."id" AS "fileId", f."file_name" AS "name", f."mime_type" AS "mime", f."size"
      FROM "stock_distributions" d JOIN "stock_distribution_files" f ON f."distribution_id" = d."id"
      WHERE d."request_id" = ${id} AND d."issue_id" IS NOT NULL ORDER BY d."issue_id", f."path", f."created_at"`;
    const level = approvalLevelAt(r.stage);
    return {
      ...this.asStaffView(r), agency: names.get(r.agencyId) ?? null,
      fulfilmentMethod: r.fulfilmentMethod, deliveryAddress: r.deliveryAddress, purpose: r.purpose, note: r.note, locationId: r.locationId,
      returned: r.returnedLevel ? { level: r.returnedLevel, note: r.returnedNote } : null,
      lines: lines.map((l) => ({ materialId: l.itemId, code: l.code, name: l.name, unit: l.unit, pricingType: l.pricingType, requestedQty: l.requestedQty, approvedQty: l.approvedQty, issuedQty: l.issuedQty, unitPriceExVat: l.unitPriceExVat, lineExVat: l.lineExVat, lineVat: l.lineVat })),
      money: r.requestType === 'PAID' ? { vatRate: r.vatRate, subtotalExVat: r.subtotalExVat, vatAmount: r.vatAmount, grandTotal: r.grandTotal, paymentStatus: r.paymentStatus } : null,
      approvers: { level1: { tier: l1.tier, count: l1.userIds.length }, level2: { tier: l2.tier, count: l2.userIds.length } }, // who, never listed to the agency; counted here so a stranded request is visible
      history, payments,
      evidenceRequired: await this.repo.requireHandoverEvidence(),
      handovers: issues.map((h) => ({ ...h, evidence: proof.filter((x) => x.issueId === h.id).map((x) => ({ distributionId: x.distributionId, fileId: x.fileId, name: x.name, mime: x.mime, size: x.size })) })),
      can: {
        decide: level !== null && ((level === 1 && mine.l1) || (level === 2 && mine.l2)),
        decideLevel: level,
        fulfil: access.fulfil && ['approved', 'preparing', 'ready', 'partially_issued'].includes(r.stage),
        recordPayment: mine.finance && r.requestType === 'PAID',
      },
    };
  }

  // ── deciding ─────────────────────────────────────────────────────────────
  async decide(actor: StaffActor, id: string, action: Decision, body: { note?: unknown; quantities?: unknown } = {}) {
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if ((action === 'reject' || action === 'return') && !note) throw new BadRequestException(action === 'reject' ? 'Please say why it is rejected' : 'Please say what needs changing');
    if (note.length > 1000) throw new BadRequestException('The note is too long (at most 1000 characters)');
    if (action !== 'approve' && body.quantities !== undefined) throw new BadRequestException('Quantities can only be changed when approving');

    let after!: { requestNo: string; requesterUserId: string | null; nextStage: string; nextApprovers: string[]; level: 1 | 2 };
    await this.repo.prisma.$transaction(async (tx) => {
      const r = await this.repo.requestById(id, tx, true);
      if (!r) throw new NotFoundException('Request not found');
      if (!canDo(action, r.stage)) throw new ConflictException('This request is not waiting for a decision');
      const level = approvalLevelAt(r.stage) as 1 | 2;

      const approvers = await this.approversOf(r, level, tx);
      if (!approvers.userIds.includes(actor.userId)) {
        // 404 for a stranger (it hides which ids exist), 403 for somebody who may see it but not decide it
        throw new ForbiddenException(approvers.userIds.length ? `You are not an approver for this request at level ${level}` : `Nobody has been given level ${level} approval for this request yet — ask an administrator`);
      }
      const l1 = level === 2
        ? await tx.$queryRaw<{ byUserId: string }[]>`SELECT "by_user_id" AS "byUserId" FROM "material_request_approvals" WHERE "request_id" = ${id} AND "round" = ${r.submitRound} AND "level" = 1 AND "action" = 'approve' ORDER BY "created_at" DESC LIMIT 1`
        : [];
      const clash = separationProblem({ level, requesterUserId: r.requesterUserId, approverUserId: actor.userId, level1ApproverThisRound: l1[0]?.byUserId ?? null });
      if (clash) throw new ForbiddenException(clash);

      let nextStage: Stage; let qtyChanges: unknown = null; let location: string | null = null;
      if (action === 'reject') nextStage = 'rejected';
      else if (action === 'return') nextStage = 'revision_requested';
      else if (level === 1) {
        if (body.quantities !== undefined) throw new BadRequestException('Quantities are set by the marketing approval (level 2)');
        nextStage = 'pending_l2';
      } else {
        const reserved = await this.reserve(tx, r, body.quantities);
        nextStage = 'approved'; qtyChanges = reserved.changes.length ? reserved.changes : null; location = reserved.locationId;
      }

      await tx.$executeRaw`
        INSERT INTO "material_request_approvals" ("id","request_id","round","level","action","by_user_id","by_name","note","qty_changes")
        VALUES (${newId('a')}, ${id}, ${r.submitRound}, ${level}, ${action}, ${actor.userId}, ${actor.name || actor.userId}, ${note || null}, ${qtyChanges === null ? null : JSON.stringify(qtyChanges)}::jsonb)`;
      const moved = await tx.$executeRaw`
        UPDATE "material_requests" SET "stage" = ${nextStage}, "updated_at" = now(),
          "location_id" = CASE WHEN ${location}::text IS NULL THEN "location_id" ELSE ${location} END,
          "returned_level" = ${action === 'return' ? level : null}::smallint, "returned_note" = ${action === 'return' ? note : null}
        WHERE "id" = ${id} AND "stage" = ${r.stage}`;
      if (moved !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
      after = { requestNo: r.requestNo, requesterUserId: r.requesterUserId, level, nextStage, nextApprovers: nextStage === 'pending_l2' ? (await this.approversOf(r, 2, tx)).userIds : [] };
    });

    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { name: after.requestNo, note: `${action} at level ${after.level} → ${after.nextStage}` });
    await this.notify(after, { id });
    return this.get(actor, id);
  }

  /**
   * Level-2 approval promises stock. Under the one lock every spender takes: set the approved quantities
   * (an approver may lower, never raise), refuse what is not free at the project's warehouse, re-price what
   * changed from the unit prices frozen at sending, and write the lines.
   */
  private async reserve(tx: Tx, r: RequestRow, rawQuantities: unknown): Promise<{ locationId: string; changes: { materialId: string; from: number; to: number }[] }> {
    if (!r.projectId) throw new ConflictException('This request has no project');
    const locationId = await this.repo.warehouseOfProject(r.projectId, tx);
    if (!locationId) throw new ConflictException('This project has no stock room set up — an administrator must link one before this can be approved');

    await tx.$executeRawUnsafe(STOCK_PROMISE_LOCK);
    const lines = await this.repo.lines(r.id, tx, true);
    const wanted = new Map<string, number>();
    if (rawQuantities !== undefined) {
      if (!Array.isArray(rawQuantities)) throw new BadRequestException('quantities must be a list of { materialId, qty }');
      for (const q of rawQuantities as { materialId?: unknown; qty?: unknown }[]) {
        const line = lines.find((l) => l.itemId === q?.materialId);
        if (!line) throw new BadRequestException('quantities names an item that is not in this request');
        if (typeof q.qty !== 'number' || !Number.isInteger(q.qty) || q.qty < 0) throw new BadRequestException('Each approved quantity must be a whole number, zero or more');
        if (q.qty > line.requestedQty) throw new BadRequestException(`${line.name}: an approver may lower a quantity but not raise it (asked ${line.requestedQty})`);
        wanted.set(line.itemId, q.qty);
      }
    }
    const approved = lines.map((l) => ({ line: l, qty: wanted.has(l.itemId) ? (wanted.get(l.itemId) as number) : l.requestedQty }));
    if (!approved.some((a) => a.qty > 0)) throw new BadRequestException('Nothing would be approved — reject the request instead');

    // free at this warehouse = on hand − what other flow-2 requests hold here − what the old requests promised (company-wide, so conservative)
    const free = await this.repo.freeAt(locationId, approved.map((a) => a.line.itemId), tx, r.id);
    const legacy = promisedByItem(await tx.$queryRaw<{ items: unknown }[]>`SELECT "items" FROM "material_requests" WHERE "stage" = 'approved' AND "flow_version" = 1`);
    const short = approved.filter((a) => a.qty > 0 && a.qty > Math.max(0, (free[a.line.itemId] ?? 0) - (legacy[a.line.itemId] ?? 0)));
    if (short.length) {
      throw new ConflictException(`Not enough free stock to approve: ${short.map((a) => `${a.line.name} — asked ${a.qty}, ${Math.max(0, (free[a.line.itemId] ?? 0) - (legacy[a.line.itemId] ?? 0))} free`).join('; ')}`);
    }

    const vatBp = toSatang(r.vatRate ?? '0') ?? 0;
    let sub = 0; let vat = 0;
    for (const a of approved) {
      const unit = toSatang(a.line.unitPriceExVat) ?? 0;
      const priced = a.line.pricingType === 'PAID' ? repriceLine(unit, a.line.vatApplicable, a.qty, vatBp) : { lineExVat: 0, lineVat: 0 };
      sub += priced.lineExVat; vat += priced.lineVat;
      await tx.$executeRaw`UPDATE "material_request_items" SET "approved_qty" = ${a.qty}, "line_ex_vat" = ${fromSatang(priced.lineExVat)}::numeric, "line_vat" = ${fromSatang(priced.lineVat)}::numeric WHERE "id" = ${a.line.id}`;
    }
    if (r.requestType === 'PAID') {
      const paid = (await tx.$queryRaw<{ paid: string }[]>`SELECT COALESCE(SUM("amount"), 0)::text AS paid FROM "material_request_payments" WHERE "request_id" = ${r.id}`)[0]?.paid ?? '0';
      const ever = (await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "material_request_payments" WHERE "request_id" = ${r.id}`)[0]?.n ?? 0n;
      await tx.$executeRaw`
        UPDATE "material_requests" SET "subtotal_ex_vat" = ${fromSatang(sub)}::numeric, "vat_amount" = ${fromSatang(vat)}::numeric, "grand_total" = ${fromSatang(sub + vat)}::numeric,
          "payment_status" = ${paymentStatusOf('PAID', sub + vat, toSatang(paid) ?? 0, ever > 0n)} WHERE "id" = ${r.id}`;
    }
    return { locationId, changes: approved.filter((a) => a.qty !== a.line.requestedQty).map((a) => ({ materialId: a.line.itemId, from: a.line.requestedQty, to: a.qty })) };
  }

  // ── telling people ───────────────────────────────────────────────────────
  /**
   * After the commit, never a reason for a decision to fail. English only (the repo's rule); the web app translates.
   * Goes through `createInAppFor('material_request_updates', …)`: it answers to that switch on the Notification Center page
   * and to the In-app channel master, like every other notification the system sends.
   */
  async notify(a: { requestNo: string; requesterUserId: string | null; nextStage: string; nextApprovers: string[] }, extra: { id?: string } = {}): Promise<void> {
    try {
      const to: { userId: string; body: string }[] = [];
      if (a.nextStage === 'pending_l2') for (const u of a.nextApprovers) to.push({ userId: u, body: 'Waiting for your approval (level 2).' });
      const agencyWords: Record<string, string> = {
        approved: 'was approved and the stock is set aside for you.', rejected: 'was not approved.', revision_requested: 'was sent back — please review the note and send it again.',
        partially_issued: 'has been partly handed over.', issued: 'has been handed over — please confirm you received it.',
      };
      if (a.requesterUserId && agencyWords[a.nextStage]) to.push({ userId: a.requesterUserId, body: `Your request ${agencyWords[a.nextStage]}` });
      for (const t of to) await this.notifier.createInAppFor(KEY, t.userId, `Marketing requisition ${a.requestNo}`, t.body, 'material_requisition', extra.id ? `/marketing-materials/requests/${extra.id}` : undefined);
    } catch { /* a missed notification is not a failed decision */ }
  }

  /** Tell level-1 approvers a request is waiting (called after an agency sends it). */
  async notifyNew(id: string): Promise<void> {
    try {
      const r = await this.repo.requestById(id);
      if (!r || r.stage !== 'pending_l1') return;
      const a = await this.approversOf(r, 1);
      for (const u of a.userIds) await this.notifier.createInAppFor(KEY, u, `Marketing requisition ${r.requestNo}`, 'Waiting for your approval (level 1).', 'material_requisition', `/marketing-materials/requests/${r.id}`);
    } catch { /* never a reason to fail */ }
  }
}

export type { LineRow };
