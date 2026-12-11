import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { isAllowedEvidence } from '../distribution/distribution.rules';
import { InventoryService } from '../inventory/inventory.service';
import { StorageService } from '../storage/storage.service';
import { LineRow, RequestRow, RequisitionRepo, newId } from './requisition.repo';
import {
  REQUISITION_ENTITY, EvidenceFile, canDo, checkEvidence, checkIdempotencyKey, checkIssueLines, issueBodyOf, issueFingerprint, paymentBlock, stageAfter, stageAfterIssue, IssueLineInput,
} from './requisition.rules';
import { StaffActor, StaffRequisitionService, isRequisitionAdmin } from './staff.service';

const SHOW = ['approved', 'preparing', 'ready', 'partially_issued'];

/**
 * Getting the stock to the agency (phase P5): prepare, ready, hand over (all of it or part), cancel.
 *
 * The one rule that matters: stock leaves ONLY through the ledger (`InventoryService.postTogether`, the single path
 * a balance ever changes by), in the same transaction that records the hand-over and the quantities — so a hand-over
 * either happened completely or not at all, and the three records (ledger row, issued quantity, hand-over record)
 * cannot disagree.
 *
 * What stops a double or an over-issue, in layers, because one layer is a bug away from nothing:
 *   1. the Idempotency-Key — the same key with the same lines returns the first hand-over; with other lines it is a 409;
 *   2. the request row is locked, the stage and the quantities re-read under the lock;
 *   3. `issued_qty` only moves by an UPDATE that refuses to pass `approved_qty` (and the database CHECK says the same);
 *   4. the ledger refuses to take more than the warehouse holds, and may not eat into what other requisitions hold;
 *   5. unique (request, key) on the hand-over table: two at the same moment cannot both insert.
 */
@Injectable()
export class FulfilmentService {
  constructor(
    private readonly repo: RequisitionRepo,
    private readonly staff: StaffRequisitionService,
    private readonly inventory: InventoryService,
    private readonly storage: StorageService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private async load(id: string): Promise<RequestRow> {
    const r = await this.repo.requestById(id);
    if (!r) throw new NotFoundException('Request not found');
    return r;
  }

  /** Who gave level-2 approval to the round the request is in now. */
  private async level2Approver(requestId: string, round: number, db = this.repo.prisma): Promise<string | null> {
    const r = await db.$queryRaw<{ by: string }[]>`SELECT "by_user_id" AS "by" FROM "material_request_approvals" WHERE "request_id" = ${requestId} AND "round" = ${round} AND "level" = 2 AND "action" = 'approve' ORDER BY "created_at" DESC LIMIT 1`;
    return r[0]?.by ?? null;
  }

  private async mayWork(actor: StaffActor, r: RequestRow, db = this.repo.prisma): Promise<void> {
    if (!(await this.staff.canFulfil(actor))) throw new ForbiddenException('Only managers and Agency Support hand stock over');
    if (await this.repo.separateDuties(db)) {
      const approver = await this.level2Approver(r.id, r.submitRound, db);
      if (approver && approver === actor.userId) throw new ForbiddenException('The person who gave the level-2 approval cannot also hand the stock over (an administrator can switch this rule off)');
    }
  }

  private async step(actor: StaffActor, id: string, action: 'prepare' | 'ready') {
    const r = await this.load(id);
    await this.mayWork(actor, r);
    if (!canDo(action, r.stage)) throw new ConflictException(`This request is "${r.stage}" — it cannot be marked ${action === 'prepare' ? 'as being prepared' : 'ready'} now`);
    const to = stageAfter(action, r.stage as never);
    const done = await this.repo.prisma.$executeRaw`UPDATE "material_requests" SET "stage" = ${to}, "updated_at" = now() WHERE "id" = ${id} AND "stage" = ${r.stage}`;
    if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { name: r.requestNo, note: `${action} (${r.stage} → ${to})` });
    return this.staff.get(actor, id);
  }

  prepare(actor: StaffActor, id: string) { return this.step(actor, id, 'prepare'); }
  ready(actor: StaffActor, id: string) { return this.step(actor, id, 'ready'); }

  /** An administrator may cancel before anything has gone out; what was set aside is released at once (the hold follows the stage). */
  async cancel(actor: StaffActor, id: string, note: unknown) {
    if (!isRequisitionAdmin(actor)) throw new ForbiddenException('Only management can cancel an approved request');
    const why = typeof note === 'string' ? note.trim() : '';
    if (!why) throw new BadRequestException('Please say why it is cancelled');
    const r = await this.load(id);
    if (!['approved', 'preparing', 'ready'].includes(r.stage)) throw new ConflictException('Nothing is set aside for this request, or part of it has already gone out');
    const done = await this.repo.prisma.$executeRaw`UPDATE "material_requests" SET "stage" = 'cancelled', "updated_at" = now() WHERE "id" = ${id} AND "stage" = ${r.stage}`;
    if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
    recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { name: r.requestNo, note: `cancelled by management: ${why}` });
    return this.staff.get(actor, id);
  }

  /**
   * Hand over all or part. Safe to retry with the same key.
   *
   * `files` are the proof (photos or a scan of the signed note). They are kept in the Distribution log's own private
   * bucket and linked to the log rows this hand-over creates, so the log, the download and the "evidence is permanent"
   * rule are the ones that already exist. A retry with the same key stores nothing again.
   */
  async issue(actor: StaffActor, id: string, rawBody: unknown, rawKey: unknown, files: EvidenceFile[] = []): Promise<{ replay: boolean; request: Awaited<ReturnType<StaffRequisitionService['get']>> }> {
    const key = checkIdempotencyKey(rawKey);
    if (key.ok === false) throw new BadRequestException(key.error);
    const body = issueBodyOf(rawBody);
    const shape = checkEvidence(files, false, isAllowedEvidence); // what is wrong with the files themselves, before anything is stored
    if (shape.ok === false) throw new BadRequestException(shape.error);
    const note = typeof (body as { note?: unknown })?.note === 'string' ? ((body as { note: string }).note.trim().slice(0, 500) || null) : null;

    // Proof goes to the private bucket first (an orphan is harmless if a later check refuses the hand-over), and not at all
    // when this key was already used: the first hand-over keeps its own files.
    const already = await this.repo.prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "material_request_issues" WHERE "request_id" = ${id} AND "idempotency_key" = ${key.key}`;
    const saved: { path: string; name: string; mime: string; size: number }[] = [];
    if (!already.length) {
      for (const f of files) {
        const { path } = await this.storage.savePrivate({ buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype }, 'distribution-evidence');
        saved.push({ path, name: f.originalname, mime: f.mimetype, size: f.size });
      }
    }

    // The permission is the ledger's own (managers and Agency Support); the rest are checked under the lock.
    let replay = false;
    let afterStage = ''; let requestNo = ''; let requesterUserId: string | null = null;
    await this.inventory.postTogether({ userId: actor.userId, role: actor.role ?? undefined, position: actor.position }, async (tx, post) => {
      const r = await this.repo.requestById(id, tx, true);
      if (!r) throw new NotFoundException('Request not found');
      requestNo = r.requestNo; requesterUserId = r.requesterUserId;
      if (await this.repo.separateDuties(tx)) {
        const approver = await this.level2Approver(r.id, r.submitRound, tx as never);
        if (approver && approver === actor.userId) throw new ForbiddenException('The person who gave the level-2 approval cannot also hand the stock over (an administrator can switch this rule off)');
      }
      const lines = await this.repo.lines(id, tx, true);

      // 1. the same key again → the first answer, or a refusal if it was not the same hand-over
      const prior = await tx.$queryRaw<{ id: string; lines: IssueLineInput[]; note: string | null }[]>`SELECT "id", "lines", "note" FROM "material_request_issues" WHERE "request_id" = ${id} AND "idempotency_key" = ${key.key}`;
      const parsed = checkIssueLines(body, lines);
      if (prior.length) {
        const same = parsed.ok === true ? issueFingerprint(parsed.lines, note) === issueFingerprint(prior[0].lines, prior[0].note) : false;
        // the lines were checked against what is left AFTER the first hand-over, so compare what was asked, not what is allowed now
        const asked = (body as { lines?: IssueLineInput[] })?.lines;
        const sameAsked = Array.isArray(asked) && issueFingerprint(asked.map((l) => ({ materialId: l.materialId, qty: l.qty })), note) === issueFingerprint(prior[0].lines, prior[0].note);
        if (!(same || sameAsked)) throw new ConflictException('This Idempotency-Key was already used for a different hand-over');
        replay = true; afterStage = r.stage;
        return;
      }

      // 2. the stage, the payment, the lines
      if (!canDo('issue', r.stage)) throw new ConflictException(`Nothing can be handed over while the request is "${r.stage}"`);
      const block = paymentBlock(r.requestType, r.paymentStatus, await this.repo.requirePaymentBeforeIssue(tx));
      if (block) throw new ConflictException(block);
      if (parsed.ok === false) throw new BadRequestException(parsed.error);
      if (!r.locationId) throw new ConflictException('No stock room is set for this request');
      const proof = checkEvidence(files, await this.repo.requireHandoverEvidence(tx), isAllowedEvidence);
      if (proof.ok === false) throw new BadRequestException(proof.error);

      // 3. the hand-over record first (the ledger recognises a request\'s own promise by it), then the stock, then the quantities
      const issueId = newId('h');
      await tx.$executeRaw`
        INSERT INTO "material_request_issues" ("id","request_id","location_id","lines","idempotency_key","note","issued_by_id","issued_by_name")
        VALUES (${issueId}, ${id}, ${r.locationId}, ${JSON.stringify(parsed.lines)}::jsonb, ${key.key}, ${note}, ${actor.userId}, ${actor.name || actor.userId})`;

      const byItem = new Map<string, LineRow>(lines.map((l) => [l.itemId, l]));
      for (const l of parsed.lines) {
        const line = byItem.get(l.materialId) as LineRow;
        const moved = await tx.$executeRaw`
          UPDATE "material_request_items" SET "issued_qty" = "issued_qty" + ${l.qty}
          WHERE "id" = ${line.id} AND "approved_qty" IS NOT NULL AND "issued_qty" + ${l.qty} <= "approved_qty"`;
        if (moved !== 1) throw new ConflictException(`${line.name}: more than was approved — reload the request`);
        const txn = await post({ itemId: l.materialId, locationId: r.locationId, type: 'issue', qty: l.qty, refType: 'mr_issue', refId: issueId, note: `Marketing requisition ${r.requestNo}` });
        // the hand-over joins the Distribution log, linked to the request — without taking the stock a second time
        const distId = newId('d');
        await tx.$executeRaw`
          INSERT INTO "stock_distributions" ("id","agency_id","project","item_id","location_id","qty","delivered_by","note","transaction_id","created_by_id","request_id","issue_id")
          VALUES (${distId}, ${r.agencyId}, ${r.projectName}, ${l.materialId}, ${r.locationId}, ${l.qty}, ${actor.name || actor.userId}, ${`Marketing requisition ${r.requestNo}`}, ${txn.id}, ${actor.userId}, ${id}, ${issueId})`;
        // the proof is attached to every row of this hand-over: whichever line of the log somebody opens, the paper is there
        for (const f of saved) {
          await tx.$executeRaw`
            INSERT INTO "stock_distribution_files" ("id","distribution_id","path","file_name","mime_type","size","uploaded_by_id")
            VALUES (${newId('e')}, ${distId}, ${f.path}, ${f.name}, ${f.mime}, ${f.size}, ${actor.userId})`;
        }
      }

      // 4. the stage follows what is now out
      const after = await this.repo.lines(id, tx);
      afterStage = stageAfterIssue(after.map((l) => ({ approvedQty: l.approvedQty ?? 0, issuedQty: l.issuedQty })));
      const done = await tx.$executeRaw`UPDATE "material_requests" SET "stage" = ${afterStage}, "updated_at" = now() WHERE "id" = ${id} AND "stage" = ${r.stage}`;
      if (done !== 1) throw new ConflictException('This request was changed a moment ago — reload it');
    }, { skipPermission: false });

    if (!replay) {
      recordAudit(this.audit, actor.userId, 'update', REQUISITION_ENTITY, id, { name: requestNo, note: `handed over → ${afterStage} (${saved.length} file${saved.length === 1 ? '' : 's'} of proof)` });
      void this.staff.notify({ requestNo, requesterUserId, nextStage: afterStage === 'issued' ? 'issued' : 'partially_issued', nextApprovers: [] }, { id });
    }
    return { replay, request: await this.staff.get(actor, id) };
  }
}

export { SHOW };
