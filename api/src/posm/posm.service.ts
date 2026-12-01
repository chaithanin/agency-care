import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { assertVisitAccess } from '../common/visit-ownership';
import { CreatePosmItemDto, CreatePosmTxnDto, UpdatePosmItemDto } from './dto/posm.dto';
import { InventoryService } from '../inventory/inventory.service';
import { businessInstants, dayRangeFilter } from '../common/day-range';
import {
  IssueLeg, ledgerIsAuthority, planAdjustment, planIssue,
} from '../inventory/issue-plan.rules';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-changes';

/** History (owner, 2026-12-01): the audit entities the POSM page (/posm) writes. */
export const POSM_ITEM_ENTITY = 'posm_item';
export const POSM_TRANSACTION_ENTITY = 'posm_transaction';
const POSM_ITEM_FIELDS = ['code', 'name', 'category', 'unit', 'stockQty', 'reorderPoint', 'isActive'];

@Injectable()
export class PosmService {
  constructor(private prisma: PrismaService, private ledger: InventoryService, @Optional() private readonly audit?: AuditService) {}

  /**
   * AC-02 - the two paths below used to change `PosmItem.stockQty` directly, which is
   * only a mirror of the ledger: the next ledger post recomputed it and the change
   * vanished. They now post through the ledger, so the Inventory page, the balances
   * and this column tell one story. Where no stock location exists there is nothing
   * to post against, and the old direct write is still the right answer.
   */
  private async stockContext(itemId: string) {
    const [locations, balances] = await Promise.all([
      this.prisma.stockLocation.findMany({ where: { isActive: true } }),
      this.prisma.stockBalance.findMany({ where: { itemId } }),
    ]);
    return { locations, balances, viaLedger: ledgerIsAuthority(locations.length) };
  }

  /**
   * Post the planned legs. `skipPermission` is deliberate: who may do this was already
   * decided by the caller - the controller's roles for a correction, visit access for a
   * handout - and a salesperson handing out a leaflet is not granted stock-keeping rights
   * by it.
   */
  private async postLegs(
    user: RequestUser,
    itemId: string,
    legs: IssueLeg[],
    type: 'issue' | 'receive' | 'adjustment',
    ref: { refType: string; refId?: string; note?: string },
  ) {
    const actor = await this.ledger.actorOf(user);
    // One transaction for every leg. A handout split across two locations used to be two
    // separate commits, so a refusal on the second (stock promised to an approved material
    // request, #359) left the first deducted against a handout that was then deleted.
    await this.ledger.postTogether(actor, async (_tx, post) => {
      for (const leg of legs) {
        await post({
          itemId,
          locationId: leg.locationId,
          type,
          // a correction is signed: the plan gives how much to take from each location
          qty: type === 'adjustment' ? -leg.qty : leg.qty,
          note: ref.note,
          refType: ref.refType,
          refId: ref.refId,
        });
      }
    }, { skipPermission: true });
  }

  // ---- master items ----
  listItems() {
    return this.prisma.posmItem.findMany({ orderBy: { code: 'asc' } });
  }

  async createItem(dto: CreatePosmItemDto, userId?: string) {
    const dup = await this.prisma.posmItem.findUnique({ where: { code: dto.code } });
    if (dup) throw new BadRequestException(`Code ${dto.code} is already in use`);
    const created = await this.prisma.posmItem.create({ data: dto });
    recordAudit(this.audit, userId, 'create', POSM_ITEM_ENTITY, created.id, { after: auditSnapshot(created, POSM_ITEM_FIELDS) });
    return created;
  }

  async updateItem(id: string, dto: UpdatePosmItemDto, userId?: string) {
    const item = await this.prisma.posmItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Media item not found');
    const updated = await this.prisma.posmItem.update({ where: { id }, data: dto });
    const meta = auditChanges(item, { ...dto }, [...POSM_ITEM_FIELDS, 'description'], { name: item.name, code: item.code });
    if (meta.changes.length) recordAudit(this.audit, userId, 'update', POSM_ITEM_ENTITY, id, meta);
    return updated;
  }

  /** One History row for a stock correction: the count before and after, never the ledger legs. */
  private auditAdjust(userId: string | undefined, item: { id: string; name: string; code: string; stockQty: number }, delta: number) {
    recordAudit(this.audit, userId, 'update', POSM_ITEM_ENTITY, item.id, {
      changes: ['stockQty'],
      before: { stockQty: item.stockQty },
      after: { name: item.name, code: item.code, stockQty: item.stockQty + delta },
      note: `stock ${delta > 0 ? 'added' : 'corrected'} (${delta > 0 ? '+' : ''}${delta})`,
    });
  }

  // รับของเข้า/ปรับสต็อก (delta บวก=เติม) — atomic, กันติดลบ
  async adjustStock(user: RequestUser, id: string, delta: number) {
    const item = await this.prisma.posmItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Media item not found');

    const { locations, balances, viaLedger } = await this.stockContext(id);
    if (viaLedger) {
      const plan = planAdjustment(locations, balances, delta, { itemLabel: item.name, unit: item.unit });
      if (!plan.ok) throw new BadRequestException(plan.error);
      // A write-down is a CORRECTION of the count, not stock leaving: it is posted as an
      // adjustment, which promised stock does not block. It was posted as an issue, which since
      // #359 refused a count correction whenever an approved request held the item.
      await this.postLegs(user, id, plan.legs, delta > 0 ? 'receive' : 'adjustment', {
        refType: 'posm_adjust',
        note: 'Stock correction from the media list',
      });
      this.auditAdjust(user?.id, item, delta);
      return this.prisma.posmItem.findUnique({ where: { id } });
    }

    const done = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.posmItem.findUnique({ where: { id } });
      if (!fresh) throw new NotFoundException('Media item not found');
      const next = fresh.stockQty + delta;
      if (next < 0) throw new BadRequestException(`Not enough stock (remaining ${fresh.stockQty})`);
      return tx.posmItem.update({ where: { id }, data: { stockQty: next } });
    });
    this.auditAdjust(user?.id, item, delta);
    return done;
  }

  // Phase 7: คลังสื่อ — สต็อก + จุดสั่งซื้อ + การใช้ 30 วัน + แจ้งเตือนสต็อกต่ำ
  async inventory() {
    const since = new Date(Date.now() - 30 * 86400000);
    const [items, used] = await Promise.all([
      this.prisma.posmItem.findMany({ where: { isActive: true }, orderBy: [{ category: 'asc' }, { code: 'asc' }] }),
      this.prisma.posmTransaction.groupBy({
        by: ['posmItemId'],
        where: { createdAt: { gte: since } },
        _sum: { quantity: true },
      }),
    ]);
    const usedMap = new Map(used.map((u) => [u.posmItemId, u._sum.quantity ?? 0]));
    const rows = items.map((it) => ({
      id: it.id, code: it.code, name: it.name,
      category: it.category, description: it.description,
      unit: it.unit,
      stockQty: it.stockQty, reorderPoint: it.reorderPoint,
      used30: usedMap.get(it.id) ?? 0,
      low: it.reorderPoint > 0 && it.stockQty <= it.reorderPoint,
      urgent: it.reorderPoint > 0 && it.stockQty <= Math.floor(it.reorderPoint * 0.5),
    }));
    return {
      lowStockCount: rows.filter((r) => r.low).length,
      urgentCount: rows.filter((r) => r.urgent).length,
      items: rows,
    };
  }

  // ── Distribution Log — รายการแจกสื่อทั้งหมด ──────────────────────────────
  async distributionLog(params: { from?: string; to?: string; agencyId?: string; itemId?: string; page?: number; limit?: number }) {
    const page = params.page ?? 1;
    const limit = params.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: any = {};
    // `createdAt` is a timestamp: the asked days are Bangkok days, half-open, and a bad or backwards
    // range is a 400 (owner, 2026-11-19). The old end was 23:59:59 server time, a second short.
    const created = businessInstants(dayRangeFilter(params.from, params.to));
    if (created) where.createdAt = created;
    if (params.itemId) where.posmItemId = params.itemId;
    if (params.agencyId) where.visitPlan = { agencyId: params.agencyId };

    const include = {
      posmItem: { select: { code: true, name: true, unit: true, category: true } },
      visitPlan: {
        include: {
          agency: { select: { id: true, code: true, name: true } },
          employee: { select: { name: true, code: true } },
        },
      },
    };

    const [total, txns] = await Promise.all([
      this.prisma.posmTransaction.count({ where }),
      this.prisma.posmTransaction.findMany({
        where,
        include,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    const data = txns.map((t) => ({
      id: t.id,
      date: t.createdAt,
      quantity: t.quantity,
      item: t.posmItem,
      agency: t.visitPlan.agency,
      employee: t.visitPlan.employee,
      visitPlanId: t.visitPlanId,
    }));

    return { data, total, page, limit };
  }

  // ── Agency Distribution Summary — สรุปต่อ Agency ──────────────────────────
  async agencySummary(params: { from?: string; to?: string; agencyId?: string }) {
    const where: any = {};
    // `createdAt` is a timestamp: the asked days are Bangkok days, half-open, and a bad or backwards
    // range is a 400 (owner, 2026-11-19). The old end was 23:59:59 server time, a second short.
    const created = businessInstants(dayRangeFilter(params.from, params.to));
    if (created) where.createdAt = created;
    if (params.agencyId) where.visitPlan = { agencyId: params.agencyId };

    const txns = await this.prisma.posmTransaction.findMany({
      where,
      include: {
        posmItem: { select: { id: true, code: true, name: true, unit: true, category: true } },
        visitPlan: {
          include: {
            agency: { select: { id: true, code: true, name: true, zone: true } },
            employee: { select: { name: true } },
          },
        },
      },
    });

    type AgRow = {
      id: string; code: string; name: string; zone?: string | null;
      materials: Record<string, { qty: number; unit: string; category: string }>;
      total: number; lastGiven: string | null;
    };

    const agMap = new Map<string, AgRow>();
    for (const t of txns) {
      const a = t.visitPlan.agency;
      if (!agMap.has(a.id)) {
        agMap.set(a.id, { id: a.id, code: a.code, name: a.name, zone: a.zone, materials: {}, total: 0, lastGiven: null });
      }
      const row = agMap.get(a.id)!;
      const key = t.posmItem.name;
      if (!row.materials[key]) row.materials[key] = { qty: 0, unit: t.posmItem.unit, category: t.posmItem.category };
      row.materials[key].qty += t.quantity;
      row.total += t.quantity;
      const d = t.createdAt.toISOString().slice(0, 10);
      if (!row.lastGiven || d > row.lastGiven) row.lastGiven = d;
    }

    return [...agMap.values()].sort((a, b) => b.total - a.total);
  }

  // ---- แจกสื่อในงานเยี่ยม (ตัดสต็อกแบบ atomic) ----
  async giveOut(user: RequestUser, dto: CreatePosmTxnDto) {
    await assertVisitAccess(this.prisma, user, dto.visitPlanId);

    const item = await this.prisma.posmItem.findUnique({ where: { id: dto.posmItemId } });
    if (!item) throw new NotFoundException('Media item not found');

    const { locations, balances, viaLedger } = await this.stockContext(dto.posmItemId);
    if (viaLedger) {
      // The handout is recorded first so a ledger failure cannot leave stock issued
      // against a visit that holds no record of it; the ledger post is what moves stock.
      const plan = planIssue(locations, balances, dto.quantity, { itemLabel: item.name, unit: item.unit });
      if (!plan.ok) throw new BadRequestException(plan.error);
      const txn = await this.prisma.posmTransaction.create({
        data: { visitPlanId: dto.visitPlanId, posmItemId: dto.posmItemId, quantity: dto.quantity },
        include: { posmItem: { select: { code: true, name: true, unit: true } } },
      });
      try {
        await this.postLegs(user, dto.posmItemId, plan.legs, 'issue', {
          refType: 'posm_handout', refId: txn.id, note: 'Handed out on a visit',
        });
      } catch (e) {
        await this.prisma.posmTransaction.delete({ where: { id: txn.id } }).catch(() => {});
        throw e;
      }
      this.auditHandout(user?.id, txn.id, item, dto);
      return txn;
    }

    const handed = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.posmItem.findUnique({ where: { id: dto.posmItemId } });
      if (!fresh) throw new NotFoundException('Media item not found');
      if (fresh.stockQty < dto.quantity) {
        throw new BadRequestException(
          `Not enough stock of ${fresh.name}: ${fresh.stockQty} ${fresh.unit} left (requested ${dto.quantity})`,
        );
      }
      await tx.posmItem.update({
        where: { id: fresh.id },
        data: { stockQty: { decrement: dto.quantity } },
      });
      return tx.posmTransaction.create({
        data: { visitPlanId: dto.visitPlanId, posmItemId: dto.posmItemId, quantity: dto.quantity },
        include: { posmItem: { select: { code: true, name: true, unit: true } } },
      });
    });
    this.auditHandout(user?.id, handed.id, item, dto);
    return handed;
  }

  /** One History row for a handout on a visit. */
  private auditHandout(userId: string | undefined, txnId: string, item: { name: string; code: string; unit: string }, dto: CreatePosmTxnDto) {
    recordAudit(this.audit, userId, 'create', POSM_TRANSACTION_ENTITY, txnId, {
      after: { name: item.name, code: item.code, quantity: dto.quantity, unit: item.unit, visitPlanId: dto.visitPlanId },
      note: 'handed out on a visit',
    });
  }

  listByVisit(visitPlanId: string) {
    return this.prisma.posmTransaction.findMany({
      where: { visitPlanId },
      orderBy: { createdAt: 'asc' },
      include: { posmItem: { select: { code: true, name: true, unit: true } } },
    });
  }
}
