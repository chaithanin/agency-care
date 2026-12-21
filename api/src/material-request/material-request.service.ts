import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { flow2HeldByItem } from '../material-requisition/reservation';
import { flow2Ids, isFlow2 } from '../material-requisition/flow2.shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { InventoryService } from '../inventory/inventory.service';
import { SUPPORT_POSITIONS } from '../inventory/inventory.permissions';
import { bangkokToday, businessInstants, dayRangeFilter } from '../common/day-range';
import { effectiveRole } from '../common/role-access';
import { isClosing } from '../task-link/task-link.rules';
import { LinkedTaskActor, LinkedTaskRow, LinkedTaskService, TaskSourceView } from '../task-link/linked-task.service';
import { AgencyRequestRow, AgencyRequestTaskLinkService } from '../agency-request-task/agency-request-task.service';
import { MATERIAL_TASK_SOURCE, agencyRequestPath, stepOf, taskEndFor } from '../agency-request-task/agency-request-task.rules';
import {
  ASKING_STAGES, STOCK_PROMISE_LOCK, FreeStockLine, approvedAtOf, proofWhere, MATERIAL_REQUEST_ENTITY, MATERIAL_STAGE_LABEL, MaterialAction, MaterialActor, RequestItem,
  actionRefusal, allowedActions, canSeeMaterialRequest, cleanFields, cleanItems, freeStockLines, isMaterialStage,
  itemsSummary, materialRequestNo, promisedByItem, proofRefusal, reservationMessage, seesAllMaterialRequests,
  shortageMessage, shortages, storedItems, withTrail,
} from './material-request.rules';

/** The switch every notification from here is sent under (notification-gate/registry.ts). */
export const MATERIAL_NOTIFY_KEY = 'material_request_updates';

const MANAGER_ROLES = ['manager', 'super_admin', 'admin'];

/** The fields of a request its Management task is made from. */
interface MrTaskSource {
  id: string; requestNo: string; agencyId: string; stage: string; createdById?: string | null;
  neededBy?: Date | null; purpose?: string | null; items: unknown;
}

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
export class MaterialRequestService implements OnModuleInit {
  private readonly logger = new Logger(MaterialRequestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotificationService,
    private readonly inventory: InventoryService,
    // Optional and last: tests build this service positionally without it.
    @Optional() private readonly audit?: AuditService,
    // The Management task a submitted request opens (owner, 2026-11-30) - agency-request-task/.
    // Optional and after `audit` for the same reason.
    @Optional() private readonly link?: AgencyRequestTaskLinkService,
    @Optional() private readonly linked?: LinkedTaskService,
  ) {}

  /** The task side asks this service before it closes a material request's task. */
  onModuleInit() {
    this.linked?.register(MATERIAL_TASK_SOURCE, {
      beforeTaskStatus: (task, next, actor, opts) => this.beforeTaskStatus(task, next, actor, opts.note),
      describe: (task, viewer) => this.describe(task, viewer),
      closableBy: (tasks, viewer) => this.closableBy(tasks, viewer),
    });
  }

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
    for (const [id, qty] of Object.entries(await flow2HeldByItem(this.prisma))) promised[id] = (promised[id] ?? 0) + qty;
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

  async list(actor: MaterialActor, q: { stage?: string; scope?: string; agencyId?: string; from?: string; to?: string } = {}) {
    const where: Record<string, unknown> = {};
    // The day a request was made, From–To (#40): asked of the database, since the list reads the
    // newest 500. Bangkok days on a timestamp; a day that is not real, or backwards, is a 400.
    const made = businessInstants(dayRangeFilter(q.from, q.to, 'The request dates'));
    if (made) where.createdAt = made;
    if (q.stage) {
      if (!isMaterialStage(q.stage)) throw new BadRequestException('Unknown stage');
      where.stage = q.stage;
    }
    if (q.agencyId) where.agencyId = q.agencyId;
    if (!seesAllMaterialRequests(actor) || q.scope === 'mine') where.createdById = actor.userId;
    // Flow-2 requests (the agencies' Marketing Materials requisitions) have their own screens and their own rules.
    const flow2 = await flow2Ids(this.prisma);
    if (flow2.length) where.id = { notIn: flow2 };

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
    // A flow-2 request is not decided here: the old Approve/Deliver would skip its second level, its payment check and its partial hand-overs.
    if (await isFlow2(this.prisma, id)) throw new NotFoundException('Request not found');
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
      // its Management task, and whether this person may open one for a request made before tasks were
      linkedTask: (await this.link?.taskOf(MATERIAL_TASK_SOURCE, r.id)) ?? null,
      canCreateTask: !!this.link && this.mayOpenTask(actor, r),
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
    const promised = promisedByItem(approved);
    // what the agencies' marketing requisitions (flow 2) hold counts too
    for (const [id, qty] of Object.entries(await flow2HeldByItem(db as never))) promised[id] = (promised[id] ?? 0) + qty;
    return freeStockLines(items, inStock, promised);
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
    // The Management task opens now - submitting is when somebody is asked to act (owner, 2026-11-30).
    // Sent again after a rejection, it gets its own task back, reopened.
    await this.link?.onSubmitted(MATERIAL_TASK_SOURCE, this.taskRow({ ...r, stage: 'pending' }), { id: actor.userId, name: actor.name })
      .catch((e) => this.logger.warn(`material request ${id}: task not opened - ${(e as Error).message}`));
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
    await this.taskFollows({ ...r, stage: 'approved' }, r.stage, actor, note);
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
    await this.taskFollows({ ...r, stage: 'rejected' }, r.stage, actor, why);
    return this.get(actor, id);
  }

  async cancel(actor: MaterialActor, id: string, reason?: string) {
    const r = await this.load(actor, id);
    this.refuse('cancel', actor, r);
    await this.move(id, r.stage, { stage: 'cancelled', approvals: withTrail(r.approvals, this.stamp(actor, 'cancel', reason)) });
    this.audited(actor, 'update', id, r.requestNo, { note: 'cancelled', ...(String(reason ?? '').trim() ? { reason: String(reason).trim().slice(0, 500) } : {}) });
    if (r.stage !== 'draft') await this.tell([r.createdById], actor, `Material request ${r.requestNo} was cancelled`, String(reason ?? '').trim(), id);
    await this.taskFollows({ ...r, stage: 'cancelled' }, r.stage, actor, reason);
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
    // the task completes - after the stock went out, never instead of it
    await this.taskFollows({ ...r, stage: 'delivered' }, r.stage, actor);
    return this.get(actor, id);
  }

  // ─── the Management task (owner, 2026-11-30) - agency-request-task/ ──────────

  /** What the task side needs of a request. */
  private taskRow(r: MrTaskSource): AgencyRequestRow {
    const items = itemsSummary(storedItems(r.items));
    const summary = [r.purpose?.trim(), items].filter(Boolean).join('\n');
    return {
      id: r.id, requestNo: r.requestNo, agencyId: r.agencyId, stage: r.stage, createdById: r.createdById ?? null,
      neededBy: r.neededBy ?? null, summary: summary || null,
    };
  }

  /** The request moved a stage: its task follows - handed on, or closed at the end. Never fails the move. */
  private async taskFollows(r: MrTaskSource, from: string, actor: MaterialActor, note?: string | null) {
    await this.link?.onStageChanged(MATERIAL_TASK_SOURCE, this.taskRow(r), from, { id: actor.userId, name: actor.name }, note)
      .catch((e) => this.logger.warn(`material request ${r.id}: task not moved - ${(e as Error).message}`));
  }

  /** May this person act on the request's current stage: a manager while it waits for approval, whoever hands stock out once approved. */
  private mayActNow(actor: MaterialActor, r: { stage: string; createdById?: string | null }): boolean {
    if (r.stage === 'pending') return actionRefusal('approve', actor, r) === null;
    if (r.stage === 'approved') return actionRefusal('deliver', actor, r) === null;
    return false;
  }

  /** The requester or whoever acts now, while the request is waiting on somebody. */
  private mayOpenTask(actor: MaterialActor, r: { stage: string; createdById?: string | null }): boolean {
    if (!stepOf(MATERIAL_TASK_SOURCE, r.stage)) return false;
    return r.createdById === actor.userId || this.mayActNow(actor, r);
  }

  /**
   * Somebody is closing the request's task. While it waits for approval that is the approval:
   * Done approves and Cancelled rejects, through approve() / reject() and their own rule (a manager).
   * Once approved, nothing closes it from the task: delivery takes stock out of a location chosen on
   * the request, with proof attached first, so it happens there - and stock goes down once, in
   * deliver(). Anything short of closing (start, waiting) is the task's own business.
   */
  async beforeTaskStatus(task: LinkedTaskRow, next: string, user: LinkedTaskActor, note?: string | null): Promise<LinkedTaskRow | null> {
    if (!isClosing(next) || !task.sourceId) return null;
    const r = await this.prisma.materialRequest.findUnique({ where: { id: task.sourceId } });
    if (!r) return null; // the request is gone; the task is just a task now
    const actor = await this.actorOf(user as never);
    const end = taskEndFor(MATERIAL_TASK_SOURCE, r.stage);
    if (end) {
      // Finished already. Closing the task the same way only brings it into line; the other way is refused.
      if (end === next) return (await this.link?.onStageChanged(MATERIAL_TASK_SOURCE, this.taskRow(r), '', { id: actor.userId, name: actor.name }, r.rejectReason)) ?? null;
      throw new BadRequestException(`This material request is already ${MATERIAL_STAGE_LABEL[r.stage] ?? r.stage}, so its task cannot be ${next === 'done' ? 'completed' : 'cancelled'}`);
    }
    const step = stepOf(MATERIAL_TASK_SOURCE, r.stage);
    if (!step) throw new BadRequestException('This material request has not been submitted yet');
    const action = next === 'done' ? step.done : step.cancel;
    if (!action) throw new BadRequestException(step.refusal ?? 'Do this on the material request itself');
    // the module's own rule, before anything is written - the same words the request page gives
    this.refuse(action === 'approve' ? 'approve' : 'reject', actor, r);
    if (action === 'approve') await this.approve(actor, r.id, note ?? undefined);
    else await this.reject(actor, r.id, note ?? undefined);
    return this.prisma.task.findUnique({ where: { id: task.id } }) as Promise<LinkedTaskRow | null>;
  }

  /** Of these tasks, the ones whose request this person may approve or reject from the task now. */
  async closableBy(tasks: LinkedTaskRow[], viewer: LinkedTaskActor): Promise<Set<string>> {
    const ids = tasks.map((t) => t.sourceId).filter(Boolean) as string[];
    if (!ids.length) return new Set();
    const actor = await this.actorOf(viewer as never);
    const rows = await this.prisma.materialRequest.findMany({ where: { id: { in: ids } }, select: { id: true, stage: true, createdById: true } });
    const open = new Set(rows.filter((r) => stepOf(MATERIAL_TASK_SOURCE, r.stage)?.done && actionRefusal('approve', actor, r) === null).map((r) => r.id));
    return new Set(tasks.filter((t) => t.sourceId && open.has(t.sourceId)).map((t) => t.id));
  }

  /** What the task page shows about its request. */
  async describe(task: LinkedTaskRow, viewer: LinkedTaskActor): Promise<TaskSourceView | null> {
    if (!task.sourceId) return null;
    const r = await this.prisma.materialRequest.findUnique({ where: { id: task.sourceId } });
    if (!r) return null;
    const actor = await this.actorOf(viewer as never);
    const step = stepOf(MATERIAL_TASK_SOURCE, r.stage);
    const canDecide = !!step?.done && actionRefusal('approve', actor, r) === null;
    const agency = await this.prisma.agency.findUnique({ where: { id: r.agencyId }, select: { name: true } }).catch(() => null);
    return {
      type: MATERIAL_TASK_SOURCE, id: r.id, label: 'Material request',
      title: `${r.requestNo}${agency?.name ? ` - ${agency.name}` : ''}`,
      // 'pending' while the request waits on somebody; otherwise its own stage
      status: step ? 'pending' : r.stage,
      stageLabel: MATERIAL_STAGE_LABEL[r.stage] ?? r.stage,
      path: agencyRequestPath(MATERIAL_TASK_SOURCE, r.id),
      canDecide,
      decider: step ? (step.holders === 'fulfilment' ? 'Agency Support' : 'a manager') : null,
      decisionNote: r.rejectReason ?? null,
      filesEntity: canSeeMaterialRequest(actor, r) ? MATERIAL_REQUEST_ENTITY : null,
      afterApprove: r.stage === 'pending' ? 'The stock is promised to it, and this task passes to Agency Support to deliver it.' : null,
      hint: r.stage === 'pending' && !canDecide ? 'Waiting for a manager to approve or reject it.'
        : r.stage === 'approved' ? `Approved - waiting for Agency Support to deliver it. ${step?.refusal ?? ''}`.trim()
        : r.stage === 'delivered' ? 'Delivered. This task is completed.'
        : r.stage === 'cancelled' ? `Cancelled. This task is cancelled.`
        : r.stage === 'draft' ? 'The request has not been submitted yet.' : null,
    };
  }

  /** Open the task for a request submitted before tasks were (nothing is backfilled). */
  async createTaskFor(actor: MaterialActor, id: string) {
    const r = await this.load(actor, id);
    if (!this.link) throw new BadRequestException('Management tasks are not available');
    if (!stepOf(MATERIAL_TASK_SOURCE, r.stage)) throw new BadRequestException(`This request is ${MATERIAL_STAGE_LABEL[r.stage] ?? r.stage}; it is not waiting on anybody`);
    if (!this.mayOpenTask(actor, r)) throw new ForbiddenException('Only the requester or the people who act on it now can open its task');
    const task = await this.link.onSubmitted(MATERIAL_TASK_SOURCE, this.taskRow(r), { id: actor.userId, name: actor.name });
    if (!task) throw new BadRequestException('Nobody who acts on this request has a staff record, so nobody can hold a task for it');
    // History (owner, 2026-12-01): opening the request's task by hand is a staff action too.
    this.audited(actor, 'update', id, r.requestNo, { note: 'opened a task', taskId: task.id });
    return { id: task.id, title: task.title, status: task.status };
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
