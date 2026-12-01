import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { InventoryService } from '../inventory/inventory.service';
import { InventoryActor, inventoryCan } from '../inventory/inventory.permissions';
import { checkDistribution, isAllowedEvidence } from './distribution.rules';
import { OutboxService } from '../notification-outbox/outbox.service';
import { recipients } from '../notification-outbox/emit.rules';

export interface UploadedEvidence {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

@Injectable()
export class DistributionService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private inventory: InventoryService,
    private outbox: OutboxService,
    // History drawer (owner, 2026-12-01). Optional so the specs that build this with fakes keep working.
    @Optional() private audit?: AuditService,
  ) {}

  async actorOf(user: { id: string; role?: string; employeeId?: string }): Promise<InventoryActor> {
    return this.inventory.actorOf(user);
  }

  async list(opts: { agencyId?: string; itemId?: string; limit?: number } = {}) {
    const rows = await this.prisma.stockDistribution.findMany({
      where: { ...(opts.agencyId ? { agencyId: opts.agencyId } : {}), ...(opts.itemId ? { itemId: opts.itemId } : {}) },
      orderBy: { distributedAt: 'desc' },
      take: Math.min(opts.limit ?? 200, 500),
      include: { files: { select: { id: true, fileName: true, mimeType: true } } },
    });
    const [agencies, items, users] = await Promise.all([
      this.prisma.agency.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.agencyId))] } }, select: { id: true, name: true, code: true } }),
      this.prisma.posmItem.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, name: true, code: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById).filter(Boolean) as string[])] } }, select: { id: true, name: true } }),
    ]);
    const aMap = new Map(agencies.map((a) => [a.id, a]));
    const iMap = new Map(items.map((i) => [i.id, i]));
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id,
      agencyName: aMap.get(r.agencyId)?.name ?? '', agencyCode: aMap.get(r.agencyId)?.code ?? '',
      project: r.project, itemName: iMap.get(r.itemId)?.name ?? '', itemCode: iMap.get(r.itemId)?.code ?? '',
      qty: r.qty, distributedAt: r.distributedAt, deliveredBy: r.deliveredBy, receivedBy: r.receivedBy,
      note: r.note, files: r.files, by: r.createdById ? uMap.get(r.createdById) ?? '' : '',
    }));
  }

  /**
   * Record a distribution. Evidence-gated and atomic:
   *  1. refuse without a valid agency/item/location/qty AND at least one file
   *  2. save every file to the PRIVATE bucket (never public)
   *  3. in one DB transaction: create the row, deduct stock via a `distribution`
   *     transaction through the module-3 ledger, link the files to it
   * If the stock deduction fails (e.g. not enough on hand) nothing is committed.
   */
  async create(
    actor: InventoryActor,
    dto: { agencyId: string; project?: string; itemId: string; locationId: string; qty: number; deliveredBy?: string; receivedBy?: string; note?: string; distributedAt?: string },
    files: UploadedEvidence[],
  ) {
    if (!inventoryCan.postTransaction(actor)) throw new ForbiddenException('Your role cannot record distributions');

    const qty = Number(dto.qty);
    const check = checkDistribution({ agencyId: dto.agencyId, itemId: dto.itemId, locationId: dto.locationId, qty, fileCount: files.length });
    if (!check.ok) throw new BadRequestException(check.error);

    for (const f of files) {
      if (!isAllowedEvidence(f.mimetype)) throw new BadRequestException(`Unsupported evidence type: ${f.mimetype}`);
    }
    const agency = await this.prisma.agency.findUnique({ where: { id: dto.agencyId }, select: { id: true } });
    if (!agency) throw new NotFoundException('Agency not found');
    const item = await this.prisma.posmItem.findUnique({ where: { id: dto.itemId }, select: { id: true } });
    if (!item) throw new NotFoundException('Item not found');

    // 1) save evidence to the private bucket first (orphaned harmlessly if the DB step fails)
    const saved: { path: string; name: string; mime: string; size: number }[] = [];
    for (const f of files) {
      const { path } = await this.storage.savePrivate(
        { buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype }, 'distribution-evidence');
      saved.push({ path, name: f.originalname, mime: f.mimetype, size: f.size });
    }

    // 2) create row + deduct stock + link files, all or nothing.
    //
    // It was not. The callback took no transaction client and wrote through `this.prisma`, and
    // `inventory.post` opened a transaction of its own - so the three writes were three separate
    // commits inside a wrapper that guarded nothing. A deduction the location could not cover
    // threw AFTER the distribution row was saved: the log gained a line for stock that never
    // left, with its evidence files attached and no ledger row behind it.
    //
    // `postTogether` hands over the transaction and a `post` bound to it, so the row, the
    // deduction and the link are one commit. The permission was decided above.
    const created = await this.inventory.postTogether(actor, async (tx, post) => {
      const dist = await tx.stockDistribution.create({
        data: {
          agencyId: dto.agencyId, project: dto.project?.trim() || null, itemId: dto.itemId,
          locationId: dto.locationId, qty,
          distributedAt: dto.distributedAt ? new Date(dto.distributedAt) : new Date(),
          deliveredBy: dto.deliveredBy?.trim() || null, receivedBy: dto.receivedBy?.trim() || null,
          note: dto.note?.trim() || null, createdById: actor.userId,
          files: { create: saved.map((s) => ({ path: s.path, fileName: s.name, mimeType: s.mime, size: s.size, uploadedById: actor.userId })) },
        },
      });
      // deduct via the ledger — throws (and rolls back) if the location can't cover it
      const txn = await post({
        itemId: dto.itemId, locationId: dto.locationId, type: 'distribution', qty,
        refType: 'distribution', refId: dist.id, note: `Distributed to agency`,
      });
      await tx.stockDistribution.update({ where: { id: dist.id }, data: { transactionId: txn.id } });
      return { id: dist.id };
    }, { skipPermission: true });

    // module 8 — after commit, so a refused deduction never announces a distribution
    const [agencyRow, itemRow] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: dto.agencyId }, select: { name: true } }).catch(() => null),
      this.prisma.posmItem.findUnique({ where: { id: dto.itemId }, select: { name: true, unit: true } }).catch(() => null),
    ]);
    await this.outbox.emit('stock_distributed', recipients(await this.outbox.managerUserIds(), actor.userId), {
      refId: created.id, link: '/inventory',
      title: `Brochures distributed: ${itemRow?.name ?? 'item'}`,
      body: `${qty} ${itemRow?.unit ?? ''} to ${agencyRow?.name ?? 'an agency'}${dto.project?.trim() ? ` (${dto.project.trim()})` : ''}.`,
    }).catch(() => 0);
    // History: against the item, like every other stock move (inventory.service.ts). Names and
    // counts only - the evidence files stay private and are not named by path.
    void this.audit?.log(actor.userId, 'update', 'posm_item', dto.itemId, {
      name: itemRow?.name ?? null, note: `distributed ${qty} ${itemRow?.unit ?? ''} to ${agencyRow?.name ?? 'an agency'}`.replace(/\s+/g, ' ').trim(),
      agencyId: dto.agencyId, distributionId: created.id, evidenceFiles: saved.length,
    })?.catch(() => {});
    return created;
  }

  /** Stream one evidence file from the private bucket (auth-gated; path verified to belong here). */
  async fileFor(distributionId: string, fileId: string): Promise<{ path: string; name: string }> {
    const f = await this.prisma.stockDistributionFile.findFirst({
      where: { id: fileId, distributionId },
      select: { path: true, fileName: true },
    });
    if (!f) throw new NotFoundException('File not found');
    return { path: f.path, name: f.fileName };
  }
}
