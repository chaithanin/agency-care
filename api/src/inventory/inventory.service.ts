import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { assertFlow2PromisesKept } from '../material-requisition/reservation';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  InventoryActor, assertInventory, inventoryCapabilities,
} from './inventory.permissions';
import {
  STOCK_LOCATION_TYPES, StockLocationType, StockTxnType,
  isStockLocationType, resolveMove, resolveTransfer,
} from './inventory.rules';

import { OutboxService } from '../notification-outbox/outbox.service';
// Stock promised to approved marketing material requests. Pure rules only - no service import,
// so the material request module can depend on this one without a cycle.
import { SPENDING_MOVES, STOCK_PROMISE_LOCK, promiseBreach, storedItems } from '../material-request/material-request.rules';
import { crossedLow, recipients, refKey } from '../notification-outbox/emit.rules';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-record';

/** History (owner, 2026-12-01): the audit entities the Inventory page (/inventory) writes. */
export const STOCK_LOCATION_ENTITY = 'stock_location';
export const STOCK_TRANSACTION_ENTITY = 'stock_transaction';
const LOCATION_FIELDS = ['name', 'type', 'project', 'note', 'isActive'];

const cuid = () => `c${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

/** One stock move, as `post` and `postTogether` take it. */
export interface PostMove {
  itemId: string;
  locationId: string;
  type: StockTxnType;
  qty: number;
  note?: string;
  refType?: string;
  refId?: string;
}

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService, private outbox: OutboxService, @Optional() private readonly audit?: AuditService) {}

  async actorOf(user: { id: string; role?: string; employeeId?: string }): Promise<InventoryActor> {
    const emp = user.employeeId
      ? await this.prisma.employee.findUnique({ where: { id: user.employeeId }, select: { position: true } }).catch(() => null)
      : null;
    return { userId: user.id, role: user.role, position: emp?.position };
  }

  // ── locations ────────────────────────────────────────────────
  async listLocations(includeInactive = false) {
    return this.prisma.stockLocation.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async createLocation(actor: InventoryActor, dto: { name: string; type: string; project?: string; note?: string }) {
    assertInventory(actor, 'manageLocations', 'create stock locations');
    if (!dto.name?.trim()) throw new BadRequestException('Location name is required');
    if (!isStockLocationType(dto.type)) {
      throw new BadRequestException(`type must be one of ${STOCK_LOCATION_TYPES.join(', ')}`);
    }
    const created = await this.prisma.stockLocation.create({
      data: {
        name: dto.name.trim(), type: dto.type as StockLocationType,
        project: dto.project?.trim() || null, note: dto.note?.trim() || null,
        createdById: actor.userId,
      },
    });
    recordAudit(this.audit, actor.userId, 'create', STOCK_LOCATION_ENTITY, created.id, {
      after: auditSnapshot(created, ['name', 'type', 'project']),
    });
    return created;
  }

  async updateLocation(actor: InventoryActor, id: string, dto: { name?: string; type?: string; project?: string; note?: string; isActive?: boolean }) {
    assertInventory(actor, 'manageLocations', 'edit stock locations');
    const loc = await this.prisma.stockLocation.findUnique({ where: { id } });
    if (!loc) throw new NotFoundException('Location not found');
    if (dto.type !== undefined && !isStockLocationType(dto.type)) {
      throw new BadRequestException(`type must be one of ${STOCK_LOCATION_TYPES.join(', ')}`);
    }
    const data: Prisma.StockLocationUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.type !== undefined) data.type = dto.type;
    if (dto.project !== undefined) data.project = dto.project.trim() || null;
    if (dto.note !== undefined) data.note = dto.note.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    const updated = await this.prisma.stockLocation.update({ where: { id }, data });
    const meta = auditChanges(loc, data as Record<string, unknown>, LOCATION_FIELDS, { name: loc.name });
    if (meta.changes.length) recordAudit(this.audit, actor.userId, 'update', STOCK_LOCATION_ENTITY, id, meta);
    return updated;
  }

  // ── balances / reads ─────────────────────────────────────────
  /** One item's stock, broken down by location, with the total. */
  async itemStock(itemId: string) {
    const [item, balances, locations] = await Promise.all([
      this.prisma.posmItem.findUnique({ where: { id: itemId }, select: { id: true, code: true, name: true, unit: true, stockQty: true } }),
      this.prisma.stockBalance.findMany({ where: { itemId } }),
      this.prisma.stockLocation.findMany({ where: { isActive: true } }),
    ]);
    if (!item) throw new NotFoundException('Item not found');
    const locMap = new Map(locations.map((l) => [l.id, l]));
    const rows = balances
      .map((b) => ({ locationId: b.locationId, locationName: locMap.get(b.locationId)?.name ?? '(archived)', type: locMap.get(b.locationId)?.type ?? '', qty: b.qty }))
      .sort((a, b) => b.qty - a.qty);
    return { item, total: rows.reduce((s, r) => s + r.qty, 0), byLocation: rows };
  }

  /** All items with their total-on-hand and per-location split — the overview grid. */
  async overview(actor: InventoryActor, opts: { locationId?: string; q?: string } = {}) {
    const [items, balances, locations] = await Promise.all([
      this.prisma.posmItem.findMany({ where: { isActive: true }, select: { id: true, code: true, name: true, unit: true, category: true, reorderPoint: true } }),
      this.prisma.stockBalance.findMany(),
      this.prisma.stockLocation.findMany({ where: { isActive: true } }),
    ]);
    const byItem = new Map<string, { locationId: string; qty: number }[]>();
    for (const b of balances) byItem.set(b.itemId, [...(byItem.get(b.itemId) ?? []), b]);

    let rows = items.map((it) => {
      const bal = byItem.get(it.id) ?? [];
      const total = bal.reduce((s, b) => s + b.qty, 0);
      const atLocation = opts.locationId ? (bal.find((b) => b.locationId === opts.locationId)?.qty ?? 0) : null;
      return { ...it, total, atLocation, low: it.reorderPoint > 0 && total <= it.reorderPoint };
    });
    if (opts.q) {
      const q = opts.q.toLowerCase();
      rows = rows.filter((r) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q));
    }
    return { locations, items: rows, can: inventoryCapabilities(actor) };
  }

  async transactions(opts: { itemId?: string; locationId?: string; type?: string; limit?: number } = {}) {
    const rows = await this.prisma.stockTransaction.findMany({
      where: {
        ...(opts.itemId ? { itemId: opts.itemId } : {}),
        ...(opts.locationId ? { locationId: opts.locationId } : {}),
        ...(opts.type ? { type: opts.type } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(opts.limit ?? 200, 1000),
    });
    const [items, locations, users] = await Promise.all([
      this.prisma.posmItem.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, name: true, code: true } }),
      this.prisma.stockLocation.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.locationId))] } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById).filter(Boolean) as string[])] } }, select: { id: true, name: true } }),
    ]);
    const iMap = new Map(items.map((i) => [i.id, i]));
    const lMap = new Map(locations.map((l) => [l.id, l.name]));
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id, type: r.type, qtyDelta: r.qtyDelta, balanceAfter: r.balanceAfter,
      itemName: iMap.get(r.itemId)?.name ?? '', itemCode: iMap.get(r.itemId)?.code ?? '',
      locationName: lMap.get(r.locationId) ?? '(archived)',
      refType: r.refType, refId: r.refId, note: r.note,
      by: r.createdById ? uMap.get(r.createdById) ?? '' : '', at: r.createdAt,
    }));
  }

  // ── the one write path: post a ledger row + move the balance atomically ──
  /**
   * The single place a balance ever changes. Reads the current balance under a row
   * lock, applies the rule, then inserts the ledger row and updates the balance in
   * one DB transaction. A bare UPDATE of a balance never happens anywhere else.
   *
   * Returns the ledger row id. `refType`/`refId` let PR-receipt and distribution
   * (modules 2 and 4) post through here without duplicating the logic.
   */
  async post(
    actor: InventoryActor,
    dto: PostMove,
    opts: { skipPermission?: boolean } = {},
  ): Promise<{ id: string; balanceAfter: number }> {
    if (!opts.skipPermission) assertInventory(actor, 'postTransaction', 'change stock');
    const posted = await this.prisma.$transaction((tx) => this.postWithin(tx, actor, dto));
    // History: a move typed on the Inventory page. A caller that skips the permission check is
    // another module posting on its own behalf (a PR receipt), and that module keeps its own history.
    if (!opts.skipPermission) {
      this.auditMove(actor.userId, posted.id, dto.itemId, {
        type: dto.type, qty: posted.delta, balanceAfter: posted.balanceAfter, locationId: dto.locationId,
      }, dto.type);
    }
    await this.notifyIfLow(dto.itemId, posted.delta, posted.id, actor.userId);
    return { id: posted.id, balanceAfter: posted.balanceAfter };
  }

  /**
   * Several moves, and whatever else belongs with them, in ONE transaction.
   *
   * `post` opens a transaction of its own, so a caller with three items to hand out could only
   * call it three times - and a shortage on the third left the first two deducted. The caller is
   * given the transaction and a `post` bound to it instead: it writes its own rows through `tx`,
   * deducts through `post`, and if anything throws, none of it happened.
   *
   * Still the one write path: every balance change goes through `postWithin`, here as in `post`.
   * The low-stock notices go out after the commit, so a move that was rolled back never
   * announces itself.
   */
  async postTogether<T>(
    actor: InventoryActor,
    fn: (
      tx: Prisma.TransactionClient,
      post: (dto: PostMove) => Promise<{ id: string; balanceAfter: number }>,
    ) => Promise<T>,
    opts: { skipPermission?: boolean } = {},
  ): Promise<T> {
    if (!opts.skipPermission) assertInventory(actor, 'postTransaction', 'change stock');
    const moved: { itemId: string; delta: number; id: string }[] = [];
    const result = await this.prisma.$transaction(
      (tx) => fn(tx, async (dto) => {
        const p = await this.postWithin(tx, actor, dto);
        moved.push({ itemId: dto.itemId, delta: p.delta, id: p.id });
        return { id: p.id, balanceAfter: p.balanceAfter };
      }),
      // A request may carry thirty items, each a lock, two reads and three writes. The default
      // five seconds is for one move.
      { maxWait: 5000, timeout: 20000 },
    );
    for (const m of moved) await this.notifyIfLow(m.itemId, m.delta, m.id, actor.userId);
    return result;
  }

  /** One ledger row and its balance, inside a transaction the caller owns. */
  private async postWithin(
    tx: Prisma.TransactionClient, actor: InventoryActor, dto: PostMove,
  ): Promise<{ id: string; balanceAfter: number; delta: number }> {
    if (dto.type === 'transfer') throw new BadRequestException('Use the transfer endpoint for transfers');
    if (SPENDING_MOVES.includes(dto.type)) await this.assertPromisesKept(tx, dto);
    const balId = await this.lockOrCreateBalance(tx, dto.itemId, dto.locationId);
    const cur = await tx.stockBalance.findUnique({ where: { id: balId }, select: { qty: true } });
    const move = resolveMove({ type: dto.type, qty: dto.qty, currentBalance: cur?.qty ?? 0 });
    if (!move.ok) throw new BadRequestException(move.error);

    const txnId = cuid();
    await tx.stockTransaction.create({
      data: {
        id: txnId, itemId: dto.itemId, locationId: dto.locationId, type: dto.type,
        qtyDelta: move.delta, balanceAfter: move.balanceAfter,
        refType: dto.refType ?? 'manual', refId: dto.refId ?? null,
        note: dto.note ?? null, createdById: actor.userId,
      },
    });
    await tx.stockBalance.update({ where: { id: balId }, data: { qty: move.balanceAfter } });
    await this.mirrorPosmStock(tx, dto.itemId);
    return { id: txnId, balanceAfter: move.balanceAfter, delta: move.delta };
  }

  /**
   * Module 8 `stock_low`: raised once, at the move that takes the item's total across its
   * reorder point — not on every later move while it stays low. Transfers never change
   * the total, so only post() checks. Managers are told; a failure here never fails the move.
   */
  private async notifyIfLow(itemId: string, delta: number, txnId: string, actorUserId: string) {
    if (delta >= 0) return;
    try {
      const [item, agg] = await Promise.all([
        this.prisma.posmItem.findUnique({ where: { id: itemId }, select: { code: true, name: true, unit: true, reorderPoint: true } }),
        this.prisma.stockBalance.aggregate({ where: { itemId }, _sum: { qty: true } }),
      ]);
      const total = agg._sum.qty ?? 0;
      if (!item || !crossedLow(total - delta, total, item.reorderPoint)) return;
      await this.outbox.emit('stock_low', recipients(await this.outbox.managerUserIds(), actorUserId), {
        refId: refKey(itemId, 'low', txnId), link: '/inventory',
        title: `Low stock: ${item.name}`,
        body: `${item.code} is down to ${total} ${item.unit} (reorder point ${item.reorderPoint}).`,
      });
    } catch { /* never fail a stock move over a notification */ }
  }

  /** Transfer: two ledger rows sharing one transfer_group_id, both or neither. */
  async transfer(
    actor: InventoryActor,
    dto: { itemId: string; sourceLocationId: string; destLocationId: string; qty: number; note?: string },
  ) {
    assertInventory(actor, 'postTransaction', 'transfer stock');
    return this.prisma.$transaction(async (tx) => {
      const srcBalId = await this.lockOrCreateBalance(tx, dto.itemId, dto.sourceLocationId);
      const dstBalId = await this.lockOrCreateBalance(tx, dto.itemId, dto.destLocationId);
      const src = await tx.stockBalance.findUnique({ where: { id: srcBalId }, select: { qty: true } });
      const dst = await tx.stockBalance.findUnique({ where: { id: dstBalId }, select: { qty: true } });

      const result = resolveTransfer(
        { qty: dto.qty, sourceBalance: src?.qty ?? 0, sourceLocationId: dto.sourceLocationId, destLocationId: dto.destLocationId },
        dst?.qty ?? 0,
      );
      if (!result.ok || !result.legs) throw new BadRequestException(result.error);
      const [outLeg, inLeg] = result.legs;
      const group = cuid();

      await tx.stockTransaction.create({
        data: {
          id: cuid(), itemId: dto.itemId, locationId: outLeg.locationId, type: 'transfer',
          qtyDelta: outLeg.delta, balanceAfter: outLeg.balanceAfter, transferGroupId: group,
          refType: 'transfer', note: dto.note ?? null, createdById: actor.userId,
        },
      });
      await tx.stockTransaction.create({
        data: {
          id: cuid(), itemId: dto.itemId, locationId: inLeg.locationId, type: 'transfer',
          qtyDelta: inLeg.delta, balanceAfter: inLeg.balanceAfter, transferGroupId: group,
          refType: 'transfer', note: dto.note ?? null, createdById: actor.userId,
        },
      });
      await tx.stockBalance.update({ where: { id: srcBalId }, data: { qty: outLeg.balanceAfter } });
      await tx.stockBalance.update({ where: { id: dstBalId }, data: { qty: inLeg.balanceAfter } });
      await this.mirrorPosmStock(tx, dto.itemId);
      return { transferGroupId: group, sourceBalance: outLeg.balanceAfter, destBalance: inLeg.balanceAfter };
    }).then((done) => {
      this.auditMove(actor.userId, done.transferGroupId, dto.itemId, {
        type: 'transfer', qty: Number(dto.qty), sourceLocationId: dto.sourceLocationId, destLocationId: dto.destLocationId,
      }, 'transfer');
      return done;
    });
  }

  /**
   * One History row for a stock move, named by the item. The name is looked up after the move
   * and the row is written without being awaited: a slow or failing lookup never holds the move.
   */
  private auditMove(userId: string, id: string, itemId: string, facts: Record<string, unknown>, verb: string) {
    if (!this.audit) return;
    void (async () => {
      const item = await this.prisma.posmItem.findUnique({ where: { id: itemId }, select: { name: true, code: true } }).catch(() => null);
      recordAudit(this.audit, userId, 'create', STOCK_TRANSACTION_ENTITY, id, {
        after: { name: item?.name ?? null, code: item?.code ?? null, itemId, ...facts },
        note: `stock ${verb}`,
      });
    })().catch(() => {});
  }

  /**
   * Stock taken out for good must not be stock an approved material request was promised.
   *
   * Approving a request reserves what it asks for (#356), but only material requests respected
   * that: an issue on the Marketing Materials page or a distribution recorded straight into the
   * log could take the promised box, and the request then failed at delivery. Every spending move
   * now asks the same question, under the same lock the approval takes, so a promise and a spend
   * cannot both read "one free" and both go ahead.
   *
   * Counted across every location, as the promise is. Receipts, returns, adjustments and
   * transfers do not spend stock and are not asked.
   */
  private async assertPromisesKept(tx: Prisma.TransactionClient, dto: PostMove): Promise<void> {
    await this.assertLegacyPromisesKept(tx, dto);
    // And the marketing requisitions of the agencies (flow 2), which hold stock per warehouse: same lock, taken above.
    await assertFlow2PromisesKept(tx, { itemId: dto.itemId, locationId: dto.locationId, type: dto.type, qty: dto.qty, refType: dto.refType, refId: dto.refId });
  }

  private async assertLegacyPromisesKept(tx: Prisma.TransactionClient, dto: PostMove): Promise<void> {
    await tx.$executeRawUnsafe(STOCK_PROMISE_LOCK);
    // A material request's own delivery is not refused for its own promise: it closes the
    // request (stage -> delivered) in this same transaction before any stock moves, so by the
    // time this reads, that request holds nothing.
    const approved = await tx.materialRequest.findMany({
      where: { stage: 'approved' },
      select: { requestNo: true, items: true },
    });
    const held = approved
      .map((r) => ({ requestNo: r.requestNo, qty: storedItems(r.items).filter((i) => i.itemId === dto.itemId).reduce((n, i) => n + i.qty, 0) }))
      .filter((h) => h.qty > 0);
    if (!held.length) return;
    // Promises are made against stock at ACTIVE locations (an archived one cannot be delivered
    // from). So stock taken out of an archived location takes nothing promised, and is not
    // asked; and the free figure is counted over active locations only.
    const active = (await tx.stockLocation.findMany({ where: { isActive: true }, select: { id: true } })).map((l) => l.id);
    if (!active.includes(dto.locationId)) return;
    const [agg, item] = await Promise.all([
      tx.stockBalance.aggregate({ where: { itemId: dto.itemId, locationId: { in: active } }, _sum: { qty: true } }),
      tx.posmItem.findUnique({ where: { id: dto.itemId }, select: { name: true } }),
    ]);
    const breach = promiseBreach(item?.name ?? 'of this item', Math.abs(dto.qty), agg._sum.qty ?? 0, held);
    if (breach) throw new BadRequestException(breach);
  }

  // ── helpers ──────────────────────────────────────────────────
  /** Ensure a (item,location) balance row exists and lock it for this transaction. */
  private async lockOrCreateBalance(tx: Prisma.TransactionClient, itemId: string, locationId: string): Promise<string> {
    const existing = await tx.stockBalance.findUnique({ where: { itemId_locationId: { itemId, locationId } }, select: { id: true } });
    const id = existing?.id ?? (await tx.stockBalance.create({ data: { itemId, locationId, qty: 0 } })).id;
    // row lock so two concurrent posts to the same (item,location) serialise
    await tx.$executeRawUnsafe(`SELECT 1 FROM "stock_balances" WHERE "id" = $1 FOR UPDATE`, id);
    return id;
  }

  /**
   * Keep PosmItem.stockQty equal to the sum of this item's balances, so the old
   * POSM screens that read the column stay correct. It is a mirror, not the source
   * of truth — the ledger is.
   */
  private async mirrorPosmStock(tx: Prisma.TransactionClient, itemId: string) {
    const agg = await tx.stockBalance.aggregate({ where: { itemId }, _sum: { qty: true } });
    await tx.posmItem.update({ where: { id: itemId }, data: { stockQty: agg._sum.qty ?? 0 } }).catch(() => {});
  }
}
