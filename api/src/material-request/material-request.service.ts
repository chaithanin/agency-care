import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { InventoryService } from '../inventory/inventory.service';
import { SUPPORT_POSITIONS } from '../inventory/inventory.permissions';
import { bangkokToday } from '../common/day-range';
import { effectiveRole } from '../common/role-access';
import {
  ASKING_STAGES, STOCK_PROMISE_LOCK, FreeStockLine, approvedAtOf, proofWhere, MATERIAL_REQUEST_ENTITY, MATERIAL_STAGE_LABEL, MaterialAction, MaterialActor, RequestItem,
  actionRefusal, allowedActions, canSeeMaterialRequest, cleanFields, cleanItems, freeStockLines, isMaterialStage,
  itemsSummary, materialRequestNo, promisedByItem, proofRefusal, reservationMessage, seesAllMaterialRequests,
  shortageMessage, shortages, storedItems, withTrail,
} from './material-request.rules';

/** The switch every notification from here is sent under (notification-gate/registry.ts). */
export const MATERIAL_NOTIFY_KEY = 'material_request_updates';

const MANAGER_ROLES = ['manager', 'super_admin', 'admin'];

/** The slice of the database client the free-stock reading needs - the client itself, or a transaction. */
type StockReader = Pick<PrismaService, 'stockBalance' | 'materialRequest' | 'stockLocation'>;

/**
 * Marketing Material Requests. The rules are in material-request.rules.ts; this is the reading
 * and the writing.
 *
 * Two things here are deliberately not done by this service itself:
 *
 *   stock    goes down through `InventoryService.postTogether` - the ledger's one write path.
 *            This file never touches a balance.
 *   files    are the shared attachments store, under `material_request`. There is no upload
 *            route here.
 */
@Injectable()
export class MaterialRequestService {
  private readonly logger = new Logger(MaterialRequestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotificationService,
    private readonly inventory: InventoryService,
    // Optional and last: tests build this service positionally without it.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * Every step of a request into the shared audit log, for the History drawer on Agency Requests
   * (owner, 2026-11-30). `approvals` stays the request's own trail. Fire-and-forget.
   */
  private audited(
    actor: MaterialActor, action: 'create' | 'update' | 'approve', id: string,
    requestNo: string | null | undefined, extra: Record<string, unknown> = {},
  ) {
    void this.audit?.log(actor.userId, action, 'material_request', id, { requestNo: requestNo ?? null, ...extra });
  }

  /** Role from `user.role`; position from the employee record, the way the inventory resolves it. */
  async actorOf(user: { id: string; role?: string; activeRole?: string; name?: string; employeeId?: string }): Promise<MaterialActor> {
    const inv = await this.inventory.actorOf(user);
    // The more privileged of the two roles (common/role-access.ts): either one grants a
    // permission. The permanent role alone under-granted somebody who holds manager as an
    // additional role, while the files on the same request went by either.
    return { userId: user.id, role: effectiveRole(user), position: inv.position ?? null, name: user.name ?? null };
  }

  // ─── reading ────────────────────────────────────────────────────────────────

  /** What the form needs, in one call: the media list, the locations, and what this person may do. */
  async options(actor: MaterialActor) {
    const [items, locations] = await Promise.all([
      this.prisma.posmItem.findMany({
        where: { isActive: true }, orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, unit: true, category: true, stockQty: true },
      }),
      this.prisma.stockLocation.findMany({
        where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
        select: { id: true, name: true, type: true, isDefault: true },
      }),
    ]);
    // What is already promised to approved requests, so the form shows what can still be asked
    // for rather than what is merely on the shelf.
    const promised = promisedByItem(await this.prisma.materialRequest.findMany({ where: { stage: 'approved' }, select: { items: true } }));
    return {
      items: items.map((i) => {
        const held = promised[i.id] ?? 0;
        return { ...i, promisedQty: held, freeQty: Math.max(0, i.stockQty - held) };
      }),
      locations,
      can: {
        seeAll: seesAllMaterialRequests(actor),
        approve: MANAGER_ROLES.includes(actor.role ?? ''),
        deliver: actionRefusal('deliver', actor, { stage: 'approved' }) === null,
      },
    };
  }

  async list(actor: MaterialActor, q: { stage?: string; scope?: string; agencyId?: string } = {}) {
    const where: Record<string, unknown> = {};
    if (q.stage) {
      if (!isMaterialStage(q.stage)) throw new BadRequestException('Unknown stage');
      where.stage = q.stage;
    }
    if (q.agencyId) where.agencyId = q.agencyId;
    if (!seesAllMaterialRequests(actor) || q.scope === 'mine') where.createdById = actor.userId;

    const rows = await this.prisma.materialRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [agencies, users, counts] = await Promise.all([
      this.prisma.agency.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.agencyId))] } }, select: { id: true, name: true, code: true },
      }),
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.createdById).filter(Boolean) as string[])] } },
        select: { id: true, name: true },
      }),
      // One grouped query for the page; a failure costs the Documents column, not the list.
      this.prisma.attachment.groupBy({
        by: ['entityId'], where: { entity: MATERIAL_REQUEST_ENTITY, entityId: { in: ids } }, _count: { _all: true },
      }).catch(() => [] as { entityId: string; _count: { _all: number } }[]),
    ]);
    const agencyOf = new Map(agencies.map((a) => [a.id, a]));
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    const filesOf = new Map(counts.map((c) => [c.entityId, c._count._all]));
    return rows.map((r) => {
      const items = storedItems(r.items);
      return {
        id: r.id, requestNo: r.requestNo, agencyId: r.agencyId, agency: agencyOf.get(r.agencyId) ?? null,
        purpose: r.purpose, neededBy: r.neededBy, stage: r.stage, stageLabel: MATERIAL_STAGE_LABEL[r.stage] ?? r.stage,
        itemCount: items.length, totalQty: items.reduce((n, i) => n + i.qty, 0), summary: itemsSummary(items),
        fileCount: filesOf.get(r.id) ?? 0,
        createdById: r.createdById, createdByName: r.createdById ? nameOf.get(r.createdById) ?? null : null,
        createdAt: r.createdAt, deliveredAt: r.deliveredAt,
      };
    });
  }

  /** The row, for somebody allowed to see it. 404 before 403 would tell a stranger which ids exist. */
  private async load(actor: MaterialActor, id: string) {
    const r = await this.prisma.materialRequest.findUnique({ where: { id } });
    if (!r || !canSeeMaterialRequest(actor, r)) throw new NotFoundException('Request not found');
    return r;
  }

  async get(actor: MaterialActor, id: string) {
    const r = await this.load(actor, id);
    const [agency, people, location, fileCount, proofCount] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: r.agencyId }, select: { id: true, name: true, code: true, phone: true } }).catch(() => null),
      this.prisma.user.findMany({
        where: { id: { in: [r.createdById, r.deliveredById].filter(Boolean) as string[] } }, select: { id: true, name: true },
      }).catch(() => []),
      r.locationId
        ? this.prisma.stockLocation.findUnique({ where: { id: r.locationId }, select: { id: true, name: true } }).catch(() => null)
        : null,
      this.prisma.attachment.count({ where: { entity: MATERIAL_REQUEST_ENTITY, entityId: id } }).catch(() => 0),
      // The files that count as delivery proof - attached since the approval.
      r.stage === 'approved'
        ? this.prisma.attachment.count({ where: proofWhere(id, approvedAtOf(r.approvals)) }).catch(() => 0)
        : 0,
    ]);
    const nameOf = new Map(people.map((u) => [u.id, u.name]));
    return {
      ...r, items: storedItems(r.items), agency,
      // While it is still asking: what each line could be given today. Not shown once approved -
      // by then its own promise is part of "promised", and the figure would read as a shortage.
      availability: ASKING_STAGES.includes(r.stage) ? await this.freeStock(storedItems(r.items), id).catch(() => null) : null,
      stageLabel: MATERIAL_STAGE_LABEL[r.stage] ?? r.stage,
      createdByName: r.createdById ? nameOf.get(r.createdById) ?? null : null,
      deliveredByName: r.deliveredById ? nameOf.get(r.deliveredById) ?? null : null,
      location, fileCount, proofCount,
      // Decided here, by the same function that refuses on the server, so the page shows exactly
      // the buttons that will work.
      can: allowedActions(actor, r),
    };
  }

  /** What the chosen location holds against what the request needs - shown before Deliver is pressed. */
  async stockCheck(actor: MaterialActor, id: string, locationId: string) {
    const r = await this.load(actor, id);
    if (!locationId) throw new BadRequestException('Choose a location');
    const items = storedItems(r.items);
    const onHand = await this.onHand(items, locationId);
    const short = shortages(items, onHand);
    return {
      locationId,
      lines: items.map((i) => ({ itemId: i.itemId, name: i.name, unit: i.unit, needed: i.qty, onHand: Math.max(0, onHand[i.itemId] ?? 0) })),
      short,
      ok: short.length === 0,
    };
  }

  /**
   * What each line of a request could be given: in stock everywhere, less what approved requests
   * OTHER than this one have been promised. See `promisedByItem` for why nothing is stored.
   */
  private async freeStock(items: RequestItem[], requestId: string, db: StockReader = this.prisma): Promise<FreeStockLine[]> {
    if (!items.length) return [];
    // Only stock at a location in use: an archived location cannot be delivered from, so what
    // it holds cannot be promised.
    const active = (await db.stockLocation.findMany({ where: { isActive: true }, select: { id: true } })).map((l) => l.id);
    const [balances, approved] = await Promise.all([
      db.stockBalance.findMany({ where: { itemId: { in: items.map((i) => i.itemId) }, locationId: { in: active } }, select: { itemId: true, qty: true } }),
      db.materialRequest.findMany({ where: { stage: 'approved', id: { not: requestId } }, select: { items: true } }),
    ]);
    const inStock: Record<string, number> = {};
    for (const b of balances) inStock[b.itemId] = (inStock[b.itemId] ?? 0) + b.qty;
    return freeStockLines(items, inStock, promisedByItem(approved));
  }

  private async onHand(items: RequestItem[], locationId: string): Promise<Record<string, number>> {
    const rows = await this.prisma.stockBalance.findMany({
      where: { locationId, itemId: { in: items.map((i) => i.itemId) } }, select: { itemId: true, qty: true },
    });
    return Object.fromEntries(rows.map((b) => [b.itemId, b.qty]));
  }

  // ─── writing ────────────────────────────────────────────────────────────────

  private async itemsFor(raw: unknown): Promise<RequestItem[]> {
    const catalogue = await this.prisma.posmItem.findMany({ select: { id: true, code: true, name: true, unit: true, isActive: true } });
    const { items, error } = cleanItems(raw, catalogue);
    if (error) throw new BadRequestException(error);
    return items;
  }

  async create(actor: MaterialActor, dto: Record<string, unknown>) {
    const { data, error } = cleanFields(dto);
    if (error) throw new BadRequestException(error);
    if (!data.agencyId) throw new BadRequestException('Please choose an agency');
    const agency = await this.prisma.agency.findUnique({ where: { id: data.agencyId }, select: { id: true } });
    if (!agency) throw new BadRequestException('That agency could not be found');
    const items = await this.itemsFor(dto?.items);

    // The number is "how many today, plus one". Two people saving in the same moment read the
    // same count; the unique index refuses the second, and it simply asks again.
    const day = bangkokToday();
    const prefix = materialRequestNo(day, 0).slice(0, -2);
    for (let attempt = 0; attempt < 4; attempt++) {
      const existing = await this.prisma.materialRequest.count({ where: { requestNo: { startsWith: prefix } } });
      try {
        const created = await this.prisma.materialRequest.create({
          data: {
            ...data, agencyId: data.agencyId, items: items as never, stage: 'draft', approvals: [] as never,
            requestNo: materialRequestNo(day, existing), createdById: actor.userId,
          },
        });
        if (created?.id) this.audited(actor, 'create', created.id, created.requestNo);
        return created;
      } catch (e) {
        if ((e as { code?: string })?.code !== 'P2002') throw e;
      }
    }
    throw new ConflictException('Could not number this request - please save again');
  }

  private refuse(action: MaterialAction, actor: MaterialActor, r: { stage: string; createdById?: string | null }) {
    const why = actionRefusal(action, actor, r);
    if (why) throw new ForbiddenException(why);
  }

  /**
   * Move a request from one stage to another, only if it is still at the stage that was read.
   * Two people pressing two buttons on one request must not both succeed.
   */
  private async move(id: string, from: string, data: Record<string, unknown>) {
    const took = await this.prisma.materialRequest.updateMany({ where: { id, stage: from }, data: data as never });
    if (took.count !== 1) throw new ConflictException('This request was changed a moment ago - reload it');
  }

  async update(actor: MaterialActor, id: string, dto: Record<string, unknown>) {
    const r = await this.load(actor, id);
    this.refuse('edit', actor, r);
    const { data, error } = cleanFields(dto);
    if (error) throw new BadRequestException(error);
    if (data.agencyId && data.agencyId !== r.agencyId) {
      const agency = await this.prisma.agency.findUnique({ where: { id: data.agencyId }, select: { id: true } });
      if (!agency) throw new BadRequestException('That agency could not be found');
    }
    const patch: Record<string, unknown> = { ...data };
    if (dto && 'items' in dto) patch.items = await this.itemsFor(dto.items);
    await this.move(id, r.stage, patch);
    this.audited(actor, 'update', id, r.requestNo, { changes: Object.keys(patch) });
    return this.get(actor, id);
  }

  private stamp(actor: MaterialActor, action: 'submit' | 'approve' | 'reject' | 'deliver' | 'cancel', note?: string | null) {
    return { action, byId: actor.userId, byName: actor.name ?? null, at: new Date().toISOString(), note: note?.trim() || null };
  }

  async submit(actor: MaterialActor, id: string) {
    const r = await this.load(actor, id);
    this.refuse('submit', actor, r);
    if (!storedItems(r.items).length) throw new BadRequestException('Add at least one item');
    await this.move(id, r.stage, {
      stage: 'pending', rejectReason: null, approvals: withTrail(r.approvals, this.stamp(actor, 'submit')),
    });
    this.audited(actor, 'update', id, r.requestNo, { note: 'submitted' });
    await this.tell(await this.managerIds(), actor, `Material request ${r.requestNo} needs approval`, itemsSummary(storedItems(r.items)), id);
    return this.get(actor, id);
  }

  async approve(actor: MaterialActor, id: string, note?: string) {
    const r = await this.load(actor, id);
    this.refuse('approve', actor, r);
    const items = storedItems(r.items);
    // An approval promises stock, so it is refused when the stock is already promised - and two
    // approvals must not each read "one box free" and both say yes. They take turns: the lock is
    // held for this transaction only and released when it ends, whichever way it ends.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(STOCK_PROMISE_LOCK);
      const lines = await this.freeStock(items, id, tx as unknown as StockReader);
      if (lines.some((l) => l.short)) throw new BadRequestException(reservationMessage(lines));
      const took = await tx.materialRequest.updateMany({
        where: { id, stage: 'pending' },
        data: { stage: 'approved', approvals: withTrail(r.approvals, this.stamp(actor, 'approve', note)) as never },
      });
      if (took.count !== 1) throw new ConflictException('This request was changed a moment ago - reload it');
    });
    this.audited(actor, 'approve', id, r.requestNo, note?.trim() ? { note: note.trim() } : {});
    // The requester hears that it was approved; whoever hands stock out hears that it is theirs to prepare.
    await this.tell([r.createdById, ...(await this.fulfilmentIds())], actor, `Material request ${r.requestNo} approved`, itemsSummary(storedItems(r.items)), id);
    return this.get(actor, id);
  }

  async reject(actor: MaterialActor, id: string, reason?: string) {
    const r = await this.load(actor, id);
    this.refuse('reject', actor, r);
    const why = String(reason ?? '').trim();
    if (!why) throw new BadRequestException('Please give a reason');
    await this.move(id, 'pending', {
      stage: 'rejected', rejectReason: why.slice(0, 500), approvals: withTrail(r.approvals, this.stamp(actor, 'reject', why)),
    });
    this.audited(actor, 'update', id, r.requestNo, { note: 'rejected', reason: why.slice(0, 500) });
    await this.tell([r.createdById], actor, `Material request ${r.requestNo} was not approved`, why, id);
    return this.get(actor, id);
  }

  async cancel(actor: MaterialActor, id: string, reason?: string) {
    const r = await this.load(actor, id);
    this.refuse('cancel', actor, r);
    await this.move(id, r.stage, { stage: 'cancelled', approvals: withTrail(r.approvals, this.stamp(actor, 'cancel', reason)) });
    this.audited(actor, 'update', id, r.requestNo, { note: 'cancelled', ...(String(reason ?? '').trim() ? { reason: String(reason).trim().slice(0, 500) } : {}) });
    if (r.stage !== 'draft') await this.tell([r.createdById], actor, `Material request ${r.requestNo} was cancelled`, String(reason ?? '').trim(), id);
    return this.get(actor, id);
  }

  /**
   * Hand it over: stock down, a line in the distribution log per item, and the request closed -
   * all of it or none of it.
   *
   * The order inside the transaction is the Distribution log's own: the distribution row first,
   * so the ledger row can point at it; then the ledger; then the row is told which ledger row is
   * its. Every screen that joins the two therefore reads a request's delivery like any other.
   */
  async deliver(actor: MaterialActor, id: string, dto: { locationId?: string; receivedBy?: string; deliveredBy?: string; note?: string }) {
    const r = await this.load(actor, id);
    this.refuse('deliver', actor, r);
    const locationId = String(dto?.locationId ?? '').trim();
    if (!locationId) throw new BadRequestException('Choose the location the stock is leaving from');
    const location = await this.prisma.stockLocation.findUnique({ where: { id: locationId }, select: { id: true, name: true, isActive: true } });
    if (!location || !location.isActive) throw new BadRequestException('That location could not be found');

    // Only files attached since the approval are proof of the handover - see `approvedAtOf`.
    const files = await this.prisma.attachment.count({ where: proofWhere(id, approvedAtOf(r.approvals)) });
    const noProof = proofRefusal(files);
    if (noProof) throw new BadRequestException(noProof);

    const items = storedItems(r.items);
    if (!items.length) throw new BadRequestException('This request has no items');
    // Everything that is short, said at once. The ledger would refuse the first one it met.
    const short = shortages(items, await this.onHand(items, locationId));
    if (short.length) throw new BadRequestException(shortageMessage(short, location.name));

    const now = new Date();
    const receivedBy = String(dto?.receivedBy ?? '').trim().slice(0, 200) || null;
    const deliveredBy = String(dto?.deliveredBy ?? '').trim().slice(0, 200) || actor.name || null;
    const note = `Material request ${r.requestNo}`;
    // One order for the row locks, whatever order the lines were typed in: two requests sharing
    // two items would otherwise be able to wait on each other.
    const ordered = [...items].sort((a, b) => a.itemId.localeCompare(b.itemId));

    await this.inventory.postTogether(
      { userId: actor.userId, role: actor.role ?? undefined, position: actor.position },
      async (tx, post) => {
        const took = await tx.materialRequest.updateMany({
          where: { id, stage: 'approved' },
          data: {
            stage: 'delivered', deliveredAt: now, deliveredById: actor.userId, locationId, receivedBy,
            approvals: withTrail(r.approvals, this.stamp(actor, 'deliver', dto?.note)) as never,
          },
        });
        if (took.count !== 1) throw new ConflictException('This request was delivered or changed a moment ago - reload it');
        for (const item of ordered) {
          const dist = await tx.stockDistribution.create({
            data: {
              agencyId: r.agencyId, itemId: item.itemId, locationId, qty: item.qty, distributedAt: now,
              deliveredBy, receivedBy, note, createdById: actor.userId,
            },
          });
          const txn = await post({
            itemId: item.itemId, locationId, type: 'distribution', qty: item.qty,
            refType: 'distribution', refId: dist.id, note,
          });
          await tx.stockDistribution.update({ where: { id: dist.id }, data: { transactionId: txn.id } });
        }
      },
    );

    this.audited(actor, 'update', id, r.requestNo, { note: `delivered from ${location.name}` });
    await this.tell([r.createdById], actor, `Material request ${r.requestNo} delivered`, `${itemsSummary(items)} from ${location.name}`, id);
    return this.get(actor, id);
  }

  // ─── telling people ─────────────────────────────────────────────────────────

  private async managerIds(): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: { role: { in: MANAGER_ROLES as never }, isActive: true }, select: { id: true },
    }).catch(() => []);
    return rows.map((u) => u.id);
  }

  /** The people who hand stock out and are not managers: the Agency Support positions. */
  private async fulfilmentIds(): Promise<string[]> {
    const rows = await this.prisma.employee.findMany({
      where: { position: { in: SUPPORT_POSITIONS as never }, userId: { not: null } }, select: { userId: true },
    }).catch(() => []);
    return rows.map((e) => e.userId).filter(Boolean) as string[];
  }

  /**
   * In-app, under one switch, never to the person who did the thing, and never fatal: by the time
   * this runs the request has been written.
   */
  private async tell(to: (string | null | undefined)[], actor: MaterialActor, title: string, body: string, id: string) {
    const ids = [...new Set(to.filter((u): u is string => !!u && u !== actor.userId))];
    for (const userId of ids) {
      await this.notify
        .createInAppFor(MATERIAL_NOTIFY_KEY, userId, title, body, 'material_request', `/material-requests/${id}`)
        .catch((e) => this.logger.warn(`material request notification to ${userId} failed: ${(e as Error).message}`));
    }
  }
}
