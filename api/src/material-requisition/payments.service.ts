import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../audit/audit-record';
import { fromSatang, paymentStatusOf, toSatang } from './requisition.pricing';
import { RequisitionRepo, newId } from './requisition.repo';
import { REQUISITION_ENTITY, checkIdempotencyKey, checkPaymentInput, paymentProblem } from './requisition.rules';
import { StaffActor, StaffRequisitionService } from './staff.service';

/**
 * Recording what an agency has paid, and giving money back (phase P6). Finance does it; nothing else may.
 *
 * It tracks money and nothing more — no tax invoice, no receipt (owner, 2026-12-10). Each payment is a row that is
 * never changed or deleted (the database refuses it): a refund is a new row with a negative amount, a mistake is
 * put right by another row. The request's payment status is DERIVED from those rows in the same transaction,
 * never typed in.
 *
 * Why it cannot be done twice or wrongly: the Idempotency-Key (same key + same payment returns the first one,
 * a different payment is a 409), the request row lock under which the total paid is read and the new amount
 * judged, and the cap (never more than is owed, a refund never more than was received).
 */
@Injectable()
export class PaymentsService {
  constructor(private readonly repo: RequisitionRepo, private readonly staff: StaffRequisitionService, @Optional() private readonly audit?: AuditService) {}

  async record(actor: StaffActor, id: string, body: unknown, rawKey: unknown): Promise<{ replay: boolean; request: Awaited<ReturnType<StaffRequisitionService['get']>> }> {
    const key = checkIdempotencyKey(rawKey);
    if (key.ok === false) throw new BadRequestException(key.error);
    const input = checkPaymentInput(body);
    if (input.ok === false) throw new BadRequestException(input.error);
    const p = input.value;

    let replay = false; let requestNo = '';
    await this.repo.prisma.$transaction(async (tx) => {
      const r = await this.repo.requestById(id, tx, true);
      if (!r) throw new NotFoundException('Request not found');
      requestNo = r.requestNo;

      // who: a finance assignment that covers this request
      if (!(await this.staff.financeOf(r, tx)).includes(actor.userId)) throw new ForbiddenException('You have not been given the right to record payments for this request');
      if (await this.repo.separateDuties(tx)) {
        const l2 = await tx.$queryRaw<{ by: string }[]>`SELECT "by_user_id" AS "by" FROM "material_request_approvals" WHERE "request_id" = ${id} AND "round" = ${r.submitRound} AND "level" = 2 AND "action" = 'approve' ORDER BY "created_at" DESC LIMIT 1`;
        if (l2[0]?.by === actor.userId) throw new ForbiddenException('The person who gave the level-2 approval cannot also record its payment (an administrator can switch this rule off)');
      }

      // the same key again: the first payment, or a refusal if it was not the same payment
      const prior = await tx.$queryRaw<{ kind: string; amount: string; method: string | null; reference: string | null }[]>`
        SELECT "kind", "amount"::text AS "amount", "method", "reference" FROM "material_request_payments" WHERE "request_id" = ${id} AND "idempotency_key" = ${key.key}`;
      if (prior.length) {
        const same = prior[0].kind === p.kind && Math.abs(toSatang(prior[0].amount.replace('-', '')) ?? -1) === p.amountSatang && prior[0].method === p.method && prior[0].reference === p.reference;
        if (!same) throw new ConflictException('This Idempotency-Key was already used for a different payment');
        replay = true;
        return;
      }

      const sums = (await tx.$queryRaw<{ net: string; n: bigint }[]>`SELECT COALESCE(SUM("amount"), 0)::text AS net, count(*)::bigint AS n FROM "material_request_payments" WHERE "request_id" = ${id}`)[0];
      const neg = sums.net.startsWith('-');
      const abs = toSatang(neg ? sums.net.slice(1) : sums.net) ?? 0;
      const paidNet = neg ? -abs : abs;
      const grand = toSatang(r.grandTotal) ?? 0;
      const problem = paymentProblem(p, { requestType: r.requestType, stage: r.stage, grandTotal: grand, paidNet });
      if (problem) throw new ConflictException(problem);

      const signed = p.kind === 'payment' ? p.amountSatang : -p.amountSatang;
      await tx.$executeRaw`
        INSERT INTO "material_request_payments" ("id","request_id","kind","amount","method","reference","paid_at","evidence_attachment_id","note","idempotency_key","recorded_by_id","recorded_by_name")
        VALUES (${newId('p')}, ${id}, ${p.kind}, ${fromSatang(signed)}::numeric, ${p.method}, ${p.reference}, ${p.paidAt}, ${p.evidenceAttachmentId}, ${p.note}, ${key.key}, ${actor.userId}, ${actor.name || actor.userId})`;
      const status = paymentStatusOf('PAID', grand, paidNet + signed, true);
      await tx.$executeRaw`UPDATE "material_requests" SET "payment_status" = ${status}, "updated_at" = now() WHERE "id" = ${id}`;
    });

    if (!replay) recordAudit(this.audit, actor.userId, 'create', 'material_requisition_payment', id, { name: requestNo, note: `${p.kind} ${fromSatang(p.amountSatang)}` });
    return { replay, request: await this.staff.get(actor, id) };
  }
}
