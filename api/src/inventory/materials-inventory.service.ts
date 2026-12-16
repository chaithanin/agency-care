import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-record';
import { describeAudit } from '../audit-logs/describe-audit.rules';
import { CustomerSightService, agencySightWhere } from '../common/customer-sight';
import type { RoleHolder } from '../common/role-access';
import type { EmployeeHolder } from '../common/work-visibility';
import { bangkokToday, businessInstants, dayRangeFilter, isDayString } from '../common/day-range';
// The spreadsheet readers and writers the app already has: one for reading an uploaded sheet
// (Mango commission import), one for writing a report (Events). Pure functions, reused as they are.
import { gridFromCsv, gridFromXlsx } from '../mango-commission/mango-commission.parse';
import { toCsv, toXlsx } from '../events/reports.service';
import { POSM_ITEM_ENTITY } from '../posm/posm.service';
import { InventoryActor } from './inventory.permissions';
import { InventoryService } from './inventory.service';
import {
  ASSET_CONDITION_LABEL, ASSET_ENTITY, ASSET_STATUS_LABEL, AssetFields, DAMAGE_REF_TYPE, MaterialsCaps,
  SUPPLIER_ENTITY, assetDamageInput, assetInput, disposeInput, itemDetailsInput, materialsCan, nextAssetTag,
  qrTarget, supplierInput, tagStem, writeOffInput,
} from './materials-inventory.rules';
import {
  ASSET_COLUMNS, Column, Grid, ITEM_COLUMNS, ImportKind, SUPPLIER_COLUMNS, isXlsxBuffer, planAssetImport, planItemImport, readSheet,
} from './materials-import.rules';
import { sellerMaterials, stockReport } from './materials-report.rules';

const APP_URL = () => process.env.APP_URL ?? 'https://agency.chaithanin.com';
const cuid = () => `c${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const num = (d: unknown): number | null => (d == null ? null : Number(d));
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const isUniqueClash = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** The columns of an item this module reads; never the whole row (a later column must not break it). */
const ITEM_SELECT = {
  id: true, code: true, name: true, category: true, description: true, unit: true, reorderPoint: true, isActive: true,
  itemKind: true, projectId: true, supplierId: true, unitCost: true,
} as const;

const TXN_LABEL: Record<string, string> = {
  receive: 'Received', issue: 'Issued', transfer: 'Transferred', adjustment: 'Adjusted', distribution: 'Distributed', return: 'Returned',
};

/** Records read in one go by a list or a report: far beyond any real inventory, only a runaway guard. */
const READ_CAP = 20_000;

type Who = RoleHolder & EmployeeHolder & { id: string; role?: string | null; employeeId?: string | null };

/**
 * Materials inventory (#34, owner 2026-12-15): item kind / project / supplier / cost, suppliers,
 * the asset register with rooms, damage, QR labels, history, import/export, reports, and the
 * materials in the seller report. Stock still moves only through InventoryService (the ledger).
 */
@Injectable()
export class MaterialsInventoryService {
  private readonly logger = new Logger(MaterialsInventoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: InventoryService,
    private readonly sights: CustomerSightService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async actorOf(user: { id: string; role?: string; employeeId?: string }): Promise<InventoryActor> {
    return this.ledger.actorOf(user);
  }

  private need(can: MaterialsCaps, cap: keyof MaterialsCaps, what: string) {
    if (!can[cap]) throw new ForbiddenException(`Your role cannot ${what}`);
  }

  // ── lookups ────────────────────────────────────────────────────────────────

  private async item(id: string) {
    const it = await this.prisma.posmItem.findUnique({ where: { id }, select: ITEM_SELECT });
    if (!it) throw new NotFoundException('Item not found');
    return it;
  }

  private async asset(id: string) {
    const a = await this.prisma.invAsset.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Asset not found');
    return a;
  }

  /** The projects, locations and suppliers an input names must exist (and a location be in use). */
  private async checkRefs(f: { projectId?: string | null; locationId?: string | null; supplierId?: string | null }) {
    const [p, l, s] = await Promise.all([
      f.projectId ? this.prisma.project.findUnique({ where: { id: f.projectId }, select: { id: true } }) : true,
      f.locationId ? this.prisma.stockLocation.findUnique({ where: { id: f.locationId }, select: { isActive: true } }) : true,
      f.supplierId ? this.prisma.invSupplier.findUnique({ where: { id: f.supplierId }, select: { isActive: true } }) : true,
    ]);
    if (!p) throw new BadRequestException('That project does not exist');
    if (!l) throw new BadRequestException('That location does not exist');
    if (l !== true && !l.isActive) throw new BadRequestException('That location is archived');
    if (!s) throw new BadRequestException('That supplier does not exist');
    if (s !== true && !s.isActive) throw new BadRequestException('That supplier is no longer active');
  }

  private async names() {
    const [projects, locations, suppliers] = await Promise.all([
      this.prisma.project.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.stockLocation.findMany({ select: { id: true, name: true, isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.invSupplier.findMany({ select: { id: true, name: true, code: true, isActive: true }, orderBy: { name: 'asc' } }),
    ]);
    return {
      projects, locations, suppliers,
      project: new Map(projects.map((p) => [p.id, p.name])),
      location: new Map(locations.map((l) => [l.id, l.name])),
      supplier: new Map(suppliers.map((s) => [s.id, s.name])),
    };
  }

  private qr(kind: 'item' | 'asset', key: string) {
    const target = qrTarget(APP_URL(), kind, key);
    return QRCode.toDataURL(target, { margin: 1, width: 320, errorCorrectionLevel: 'M' })
      .then((dataUrl: string) => ({ target, dataUrl }))
      .catch(() => ({ target, dataUrl: null as string | null }));
  }

  // ── the catalogue (the items, with this module's fields) ─────────────────

  async catalogue(actor: InventoryActor, q: { q?: string; kind?: string; projectId?: string; all?: boolean } = {}) {
    const can = materialsCan(actor);
    const [items, balances, assets, photos, n] = await Promise.all([
      this.prisma.posmItem.findMany({ where: q.all ? {} : { isActive: true }, select: ITEM_SELECT, orderBy: { code: 'asc' } }),
      this.prisma.stockBalance.findMany({ select: { itemId: true, qty: true, locationId: true } }),
      this.prisma.invAsset.groupBy({ by: ['itemId'], where: { status: { not: 'disposed' } }, _count: { _all: true } }),
      this.prisma.attachment.groupBy({ by: ['entityId'], where: { entity: 'posm_item' }, _count: { _all: true } }),
      this.names(),
    ]);
    const active = new Set(n.locations.filter((l) => l.isActive).map((l) => l.id));
    const onHand = new Map<string, number>();
    for (const b of balances) if (active.has(b.locationId)) onHand.set(b.itemId, (onHand.get(b.itemId) ?? 0) + b.qty);
    const assetCount = new Map(assets.map((a) => [a.itemId, a._count._all]));
    const photoCount = new Map(photos.map((p) => [p.entityId, p._count._all]));
    const text = q.q?.trim().toLowerCase();
    const rows = items
      .filter((i) => !text || i.name.toLowerCase().includes(text) || i.code.toLowerCase().includes(text))
      .filter((i) => !q.kind || i.itemKind === q.kind)
      .filter((i) => !q.projectId || (q.projectId === 'none' ? !i.projectId : i.projectId === q.projectId))
      .map((i) => {
        const qty = onHand.get(i.id) ?? 0;
        const cost = num(i.unitCost);
        return {
          id: i.id, code: i.code, name: i.name, category: i.category, unit: i.unit, description: i.description,
          isActive: i.isActive, reorderPoint: i.reorderPoint, itemKind: i.itemKind,
          projectId: i.projectId, project: i.projectId ? n.project.get(i.projectId) ?? null : null,
          supplierId: can.seeCosts ? i.supplierId : null,
          supplier: can.seeCosts && i.supplierId ? n.supplier.get(i.supplierId) ?? null : null,
          unitCost: can.seeCosts ? cost : null,
          onHand: qty,
          stockValue: can.seeCosts && cost != null ? Math.round(qty * cost * 100) / 100 : null,
          low: i.reorderPoint > 0 && qty <= i.reorderPoint,
          assets: assetCount.get(i.id) ?? 0,
          photos: photoCount.get(i.id) ?? 0,
        };
      });
    return {
      items: rows,
      projects: n.projects,
      locations: n.locations.filter((l) => l.isActive),
      suppliers: can.seeCosts ? n.suppliers.filter((s) => s.isActive) : [],
      can,
    };
  }

  /** One item: its fields, where its stock is, its assets and its QR code. `key` is its id or its code. */
  async itemDetail(actor: InventoryActor, key: string) {
    const can = materialsCan(actor);
    const found = await this.prisma.posmItem.findFirst({ where: { OR: [{ id: key }, { code: key }] }, select: ITEM_SELECT });
    if (!found) throw new NotFoundException('Item not found');
    const [balances, assets, n, qr] = await Promise.all([
      this.prisma.stockBalance.findMany({ where: { itemId: found.id } }),
      this.prisma.invAsset.findMany({ where: { itemId: found.id }, orderBy: { tag: 'asc' }, take: 500 }),
      this.names(),
      this.qr('item', found.code),
    ]);
    const byLocation = balances
      .filter((b) => b.qty !== 0)
      .map((b) => ({ locationId: b.locationId, location: n.location.get(b.locationId) ?? '(archived)', qty: b.qty }))
      .sort((a, b) => b.qty - a.qty);
    const cost = num(found.unitCost);
    return {
      item: {
        ...found,
        unitCost: can.seeCosts ? cost : null,
        supplierId: can.seeCosts ? found.supplierId : null,
        supplier: can.seeCosts && found.supplierId ? n.supplier.get(found.supplierId) ?? null : null,
        project: found.projectId ? n.project.get(found.projectId) ?? null : null,
      },
      onHand: byLocation.reduce((s, b) => s + b.qty, 0),
      byLocation,
      assets: assets.map((a) => this.assetRow(a, n, can)),
      qr,
      can,
    };
  }

  async updateItemDetails(actor: InventoryActor, itemId: string, body: unknown) {
    const can = materialsCan(actor);
    this.need(can, 'editCatalogue', 'change the media list');
    const parsed = itemDetailsInput(body);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const d = parsed.value;
    const before = await this.item(itemId);
    await this.checkRefs({ projectId: d.projectId, supplierId: d.supplierId });
    if (d.itemKind === 'consumable' && before.itemKind === 'asset') {
      const live = await this.prisma.invAsset.count({ where: { itemId, status: { not: 'disposed' } } });
      if (live) throw new BadRequestException(`${live} asset${live === 1 ? ' is' : 's are'} registered under this item. Dispose of ${live === 1 ? 'it' : 'them'} first, or keep the item an asset.`);
    }
    const after = await this.prisma.posmItem.update({ where: { id: itemId }, data: d, select: ITEM_SELECT });
    const n = await this.names();
    const shown = (i: typeof before) => ({
      itemKind: i.itemKind, project: i.projectId ? n.project.get(i.projectId) ?? i.projectId : null,
      supplier: i.supplierId ? n.supplier.get(i.supplierId) ?? i.supplierId : null, unitCost: num(i.unitCost),
    });
    const meta = auditChanges(shown(before), shown(after), ['itemKind', 'project', 'supplier', 'unitCost'], { name: before.name, code: before.code });
    if (meta.changes.length) recordAudit(this.audit, actor.userId, 'update', POSM_ITEM_ENTITY, itemId, meta);
    return { ...after, unitCost: num(after.unitCost) };
  }

  // ── history ───────────────────────────────────────────────────────────────

  private async auditRows(entity: string, entityId: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entity, entityId }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, action: true, entity: true, metadata: true, createdAt: true, user: { select: { name: true } } },
    });
    return rows.map((r) => ({
      id: r.id, at: r.createdAt, by: r.user?.name ?? null, kind: 'change' as const,
      text: describeAudit(r.action, r.entity, r.metadata as Record<string, unknown> | null),
    }));
  }

  /** An item's history: every change to it (the audit log) and every stock movement (the ledger). */
  async itemHistory(actor: InventoryActor, itemId: string) {
    this.need(materialsCan(actor), 'seeCosts', 'see the history of the media list');
    await this.item(itemId);
    const [changes, moves] = await Promise.all([
      this.auditRows(POSM_ITEM_ENTITY, itemId),
      this.prisma.stockTransaction.findMany({ where: { itemId }, orderBy: { createdAt: 'desc' }, take: 200 }),
    ]);
    const [locations, users] = await Promise.all([
      this.prisma.stockLocation.findMany({ where: { id: { in: [...new Set(moves.map((m) => m.locationId))] } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(moves.map((m) => m.createdById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } }),
    ]);
    const loc = new Map(locations.map((l) => [l.id, l.name]));
    const who = new Map(users.map((u) => [u.id, u.name]));
    const moved = moves.map((m) => ({
      id: m.id, at: m.createdAt, by: m.createdById ? who.get(m.createdById) ?? null : null, kind: 'move' as const,
      text: `${m.refType === DAMAGE_REF_TYPE ? 'Written off as damaged' : TXN_LABEL[m.type] ?? m.type} ${m.qtyDelta > 0 ? '+' : ''}${m.qtyDelta} at ${loc.get(m.locationId) ?? '(archived)'}, balance ${m.balanceAfter}${m.note ? ` - ${m.note}` : ''}`,
    }));
    return [...changes, ...moved].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 300);
  }

  async assetHistory(actor: InventoryActor, assetId: string) {
    this.need(materialsCan(actor), 'seeCosts', 'see the history of an asset');
    await this.asset(assetId);
    return this.auditRows(ASSET_ENTITY, assetId);
  }

  // ── damage to consumables: a write-off through the ledger ─────────────────

  /**
   * Damaged stock leaves the count through the ledger, as an adjustment marked `inv_damage`: that
   * ledger row is the damage record (who, when, where, how many, why), and its photos are filed
   * under it (`inventory_damage`). `InventoryService.post` checks the right to change stock itself.
   */
  async writeOff(actor: InventoryActor, itemId: string, body: unknown) {
    this.need(materialsCan(actor), 'keepAssets', 'write off damaged stock');
    const parsed = writeOffInput(body);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const it = await this.item(itemId);
    await this.checkRefs({ locationId: parsed.value.locationId });
    const posted = await this.ledger.post(actor, {
      itemId, locationId: parsed.value.locationId, type: 'adjustment', qty: -parsed.value.qty,
      refType: DAMAGE_REF_TYPE, note: `Damaged: ${parsed.value.reason}`,
    });
    recordAudit(this.audit, actor.userId, 'update', POSM_ITEM_ENTITY, itemId, {
      after: { name: it.name, code: it.code }, note: `damaged stock written off (${parsed.value.qty} ${it.unit}): ${parsed.value.reason}`,
    });
    return { transactionId: posted.id, balanceAfter: posted.balanceAfter };
  }

  // ── suppliers ─────────────────────────────────────────────────────────────

  async suppliers(actor: InventoryActor) {
    this.need(materialsCan(actor), 'seeCosts', 'see suppliers');
    const [rows, items, assets] = await Promise.all([
      this.prisma.invSupplier.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
      this.prisma.posmItem.groupBy({ by: ['supplierId'], where: { supplierId: { not: null } }, _count: { _all: true } }),
      this.prisma.invAsset.groupBy({ by: ['supplierId'], where: { supplierId: { not: null } }, _count: { _all: true } }),
    ]);
    const i = new Map(items.map((x) => [x.supplierId, x._count._all]));
    const a = new Map(assets.map((x) => [x.supplierId, x._count._all]));
    return rows.map((s) => ({ ...s, items: i.get(s.id) ?? 0, assets: a.get(s.id) ?? 0 }));
  }

  private async assertSupplierNameFree(name: string, exceptId?: string) {
    const same = await this.prisma.invSupplier.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true },
    });
    if (same) throw new BadRequestException(`A supplier named "${name}" already exists`);
  }

  async createSupplier(actor: InventoryActor, body: unknown) {
    this.need(materialsCan(actor), 'editCatalogue', 'add suppliers');
    const parsed = supplierInput(body, false);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    await this.assertSupplierNameFree(parsed.value.name!);
    try {
      const row = await this.prisma.invSupplier.create({ data: { ...parsed.value, name: parsed.value.name!, createdById: actor.userId } });
      recordAudit(this.audit, actor.userId, 'create', SUPPLIER_ENTITY, row.id, { after: auditSnapshot(row, ['name', 'code', 'contactName']) });
      return row;
    } catch (e) {
      if (isUniqueClash(e)) throw new BadRequestException(`Supplier code ${parsed.value.code} is already in use`);
      throw e;
    }
  }

  async updateSupplier(actor: InventoryActor, id: string, body: unknown) {
    this.need(materialsCan(actor), 'editCatalogue', 'change suppliers');
    const parsed = supplierInput(body, true);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const before = await this.prisma.invSupplier.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Supplier not found');
    if (parsed.value.name) await this.assertSupplierNameFree(parsed.value.name, id);
    try {
      const after = await this.prisma.invSupplier.update({ where: { id }, data: parsed.value });
      const meta = auditChanges(before, after, ['name', 'code', 'contactName', 'phone', 'email', 'address', 'taxId', 'note', 'isActive'], { name: before.name });
      if (meta.changes.length) recordAudit(this.audit, actor.userId, 'update', SUPPLIER_ENTITY, id, meta);
      return after;
    } catch (e) {
      if (isUniqueClash(e)) throw new BadRequestException(`Supplier code ${parsed.value.code} is already in use`);
      throw e;
    }
  }

  // ── assets ────────────────────────────────────────────────────────────────

  private assetRow(
    a: Awaited<ReturnType<MaterialsInventoryService['asset']>>,
    n: Awaited<ReturnType<MaterialsInventoryService['names']>>,
    can: MaterialsCaps,
    extra: { item?: { code: string; name: string } | null; photos?: number } = {},
  ) {
    return {
      id: a.id, tag: a.tag, itemId: a.itemId, itemCode: extra.item?.code ?? null, itemName: extra.item?.name ?? null,
      serialNo: a.serialNo, projectId: a.projectId, project: a.projectId ? n.project.get(a.projectId) ?? null : null,
      locationId: a.locationId, location: a.locationId ? n.location.get(a.locationId) ?? null : null, room: a.room,
      status: a.status, condition: a.condition,
      supplierId: can.seeCosts ? a.supplierId : null,
      supplier: can.seeCosts && a.supplierId ? n.supplier.get(a.supplierId) ?? null : null,
      purchaseCost: can.seeCosts ? num(a.purchaseCost) : null,
      purchasedAt: day(a.purchasedAt), warrantyUntil: day(a.warrantyUntil),
      damageNote: a.damageNote, damagedAt: a.damagedAt, disposedAt: a.disposedAt, note: a.note,
      createdAt: a.createdAt, updatedAt: a.updatedAt, photos: extra.photos ?? 0,
    };
  }

  async assets(actor: InventoryActor, q: {
    q?: string; itemId?: string; projectId?: string; locationId?: string; status?: string; condition?: string; disposed?: boolean;
  } = {}) {
    const can = materialsCan(actor);
    const where: Prisma.InvAssetWhereInput = {
      ...(q.itemId ? { itemId: q.itemId } : {}),
      ...(q.projectId ? { projectId: q.projectId === 'none' ? null : q.projectId } : {}),
      ...(q.locationId ? { locationId: q.locationId === 'none' ? null : q.locationId } : {}),
      ...(q.condition ? { condition: q.condition } : {}),
      ...(q.status ? { status: q.status } : q.disposed ? {} : { status: { not: 'disposed' } }),
    };
    const [rows, n] = await Promise.all([
      this.prisma.invAsset.findMany({ where, orderBy: { tag: 'asc' }, take: READ_CAP }),
      this.names(),
    ]);
    const [items, photos] = await Promise.all([
      this.prisma.posmItem.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, code: true, name: true } }),
      this.prisma.attachment.groupBy({ by: ['entityId'], where: { entity: ASSET_ENTITY, entityId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }),
    ]);
    const item = new Map(items.map((i) => [i.id, i]));
    const photo = new Map(photos.map((p) => [p.entityId, p._count._all]));
    const text = q.q?.trim().toLowerCase();
    const out = rows
      .map((a) => this.assetRow(a, n, can, { item: item.get(a.itemId), photos: photo.get(a.id) }))
      .filter((a) => !text || [a.tag, a.serialNo, a.itemCode, a.itemName, a.room, a.location].some((v) => v?.toLowerCase().includes(text)));
    return {
      assets: out,
      projects: n.projects,
      locations: n.locations.filter((l) => l.isActive),
      suppliers: can.seeCosts ? n.suppliers.filter((s) => s.isActive) : [],
      can,
    };
  }

  /** One asset, by id or by its tag (what a scanned QR label carries). */
  async assetDetail(actor: InventoryActor, key: string) {
    const can = materialsCan(actor);
    const a = await this.prisma.invAsset.findFirst({ where: { OR: [{ id: key }, { tag: { equals: key, mode: 'insensitive' } }] } });
    if (!a) throw new NotFoundException('Asset not found');
    const [n, it, qr] = await Promise.all([
      this.names(),
      this.prisma.posmItem.findUnique({ where: { id: a.itemId }, select: { code: true, name: true } }),
      this.qr('asset', a.tag),
    ]);
    return { asset: this.assetRow(a, n, can, { item: it }), qr, can };
  }

  private async tagsLike(stem: string) {
    const rows = await this.prisma.invAsset.findMany({ where: { tag: { startsWith: `${stem}-`, mode: 'insensitive' } }, select: { tag: true } });
    return rows.map((r) => r.tag);
  }

  async createAsset(actor: InventoryActor, body: unknown) {
    this.need(materialsCan(actor), 'keepAssets', 'register assets');
    const parsed = assetInput(body, false);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    return this.registerAsset(actor, parsed.value);
  }

  private async registerAsset(actor: InventoryActor, f: AssetFields, taken?: string[]) {
    const it = await this.item(f.itemId!);
    if (it.itemKind !== 'asset') throw new BadRequestException(`${it.name} is a consumable. Set its Kind to asset on the Catalogue tab first.`);
    if (!it.isActive) throw new BadRequestException(`${it.name} is no longer in use`);
    const data = { ...f, projectId: f.projectId === undefined ? it.projectId : f.projectId };
    await this.checkRefs(data);
    if (data.tag) {
      const clash = await this.prisma.invAsset.findFirst({ where: { tag: { equals: data.tag, mode: 'insensitive' } }, select: { id: true } });
      if (clash) throw new BadRequestException(`Asset tag ${data.tag} is already in use`);
    }
    for (let attempt = 0; ; attempt++) {
      const tag = data.tag ?? nextAssetTag(it.code, taken ?? await this.tagsLike(tagStem(it.code)));
      try {
        const row = await this.prisma.invAsset.create({
          data: { ...data, id: cuid(), itemId: it.id, tag, createdById: actor.userId },
        });
        taken?.push(tag);
        const n = await this.names();
        recordAudit(this.audit, actor.userId, 'create', ASSET_ENTITY, row.id, {
          after: {
            name: `${it.name} ${tag}`, tag, location: row.locationId ? n.location.get(row.locationId) ?? null : null,
            room: row.room, status: ASSET_STATUS_LABEL[row.status as keyof typeof ASSET_STATUS_LABEL] ?? row.status,
          },
        });
        return row;
      } catch (e) {
        // two people registering the same item at once can draw the same next tag: draw again
        if (isUniqueClash(e) && !data.tag && attempt < 3) { if (taken) taken.push(tag); continue; }
        if (isUniqueClash(e)) throw new BadRequestException(`Asset tag ${tag} is already in use`);
        throw e;
      }
    }
  }

  /** The fields of an asset as History shows them: names, not ids. */
  private async shownAsset(a: Awaited<ReturnType<MaterialsInventoryService['asset']>>) {
    const n = await this.names();
    return {
      tag: a.tag, serialNo: a.serialNo, project: a.projectId ? n.project.get(a.projectId) ?? a.projectId : null,
      location: a.locationId ? n.location.get(a.locationId) ?? a.locationId : null, room: a.room,
      status: ASSET_STATUS_LABEL[a.status as keyof typeof ASSET_STATUS_LABEL] ?? a.status,
      condition: ASSET_CONDITION_LABEL[a.condition as keyof typeof ASSET_CONDITION_LABEL] ?? a.condition,
      supplier: a.supplierId ? n.supplier.get(a.supplierId) ?? a.supplierId : null, purchaseCost: num(a.purchaseCost),
      purchasedAt: day(a.purchasedAt), warrantyUntil: day(a.warrantyUntil), note: a.note,
    };
  }

  private async changeAsset(actor: InventoryActor, id: string, data: Prisma.InvAssetUpdateInput, note?: string) {
    const before = await this.asset(id);
    if (before.status === 'disposed') throw new BadRequestException('This asset was disposed of; it is kept as a record and cannot be changed');
    const after = await this.prisma.invAsset.update({ where: { id }, data });
    const [b, a] = await Promise.all([this.shownAsset(before), this.shownAsset(after)]);
    const meta = auditChanges(b, a, Object.keys(a), { name: before.tag });
    const moved = meta.changes.includes('location') || meta.changes.includes('room');
    if (meta.changes.length || note) {
      recordAudit(this.audit, actor.userId, 'update', ASSET_ENTITY, id, { ...meta, ...(note ? { note } : moved ? { note: 'moved' } : {}) });
    }
    return after;
  }

  async updateAsset(actor: InventoryActor, id: string, body: unknown) {
    this.need(materialsCan(actor), 'keepAssets', 'change assets');
    const parsed = assetInput(body, true);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    await this.checkRefs(parsed.value);
    if (parsed.value.tag) {
      const clash = await this.prisma.invAsset.findFirst({ where: { tag: { equals: parsed.value.tag, mode: 'insensitive' }, id: { not: id } }, select: { id: true } });
      if (clash) throw new BadRequestException(`Asset tag ${parsed.value.tag} is already in use`);
    }
    try {
      return await this.changeAsset(actor, id, parsed.value);
    } catch (e) {
      if (isUniqueClash(e)) throw new BadRequestException(`Asset tag ${parsed.value.tag} is already in use`);
      throw e;
    }
  }

  async damageAsset(actor: InventoryActor, id: string, body: unknown) {
    this.need(materialsCan(actor), 'keepAssets', 'report damage');
    const parsed = assetDamageInput(body);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const d = parsed.value;
    return this.changeAsset(actor, id, {
      condition: d.condition, damageNote: d.reason, damagedAt: new Date(), ...(d.status ? { status: d.status } : {}),
    }, `damage reported: ${d.reason}`);
  }

  async disposeAsset(actor: InventoryActor, id: string, body: unknown) {
    this.need(materialsCan(actor), 'keepAssets', 'dispose of assets');
    const parsed = disposeInput(body);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    return this.changeAsset(actor, id, { status: 'disposed', disposedAt: new Date() }, `disposed: ${parsed.value.reason}`);
  }

  // ── QR labels ─────────────────────────────────────────────────────────────

  /** QR labels to print, for items and assets. Everybody who reads stock may print them. */
  async labels(body: unknown) {
    const b = (body && typeof body === 'object' ? body : {}) as { itemIds?: unknown; assetIds?: unknown };
    const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))] : []);
    const itemIds = ids(b.itemIds);
    const assetIds = ids(b.assetIds);
    if (itemIds.length + assetIds.length > 300) throw new BadRequestException('At most 300 labels at a time');
    const [items, assets] = await Promise.all([
      itemIds.length ? this.prisma.posmItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }) : [],
      assetIds.length ? this.prisma.invAsset.findMany({ where: { id: { in: assetIds } }, orderBy: { tag: 'asc' } }) : [],
    ]);
    const names = assets.length
      ? new Map((await this.prisma.posmItem.findMany({ where: { id: { in: assets.map((a) => a.itemId) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]))
      : new Map<string, string>();
    const locs = assets.length ? (await this.names()).location : new Map<string, string>();
    const out: { kind: 'item' | 'asset'; id: string; title: string; sub: string; target: string; dataUrl: string | null }[] = [];
    for (const i of items) out.push({ kind: 'item' as const, id: i.id, title: i.code, sub: i.name, ...(await this.qr('item', i.code)) });
    for (const a of assets) {
      const where = [a.locationId ? locs.get(a.locationId) : null, a.room].filter(Boolean).join(' · ');
      out.push({ kind: 'asset' as const, id: a.id, title: a.tag, sub: [names.get(a.itemId), where].filter(Boolean).join(' - '), ...(await this.qr('asset', a.tag)) });
    }
    return out;
  }

  // ── export ────────────────────────────────────────────────────────────────

  async exportFile(actor: InventoryActor, what: string, format: string): Promise<{ body: Buffer | string; type: string; name: string }> {
    this.need(materialsCan(actor), 'seeCosts', 'export the inventory');
    if (format !== 'xlsx' && format !== 'csv') throw new BadRequestException('format must be xlsx or csv');
    let cols: Column[]; let rows: Record<string, unknown>[];
    if (what === 'items') {
      const c = await this.catalogue(actor, { all: true });
      cols = ITEM_COLUMNS;
      rows = c.items.map((i) => ({
        code: i.code, name: i.name, category: i.category, unit: i.unit, kind: i.itemKind, project: i.project ?? '',
        supplier: i.supplier ?? '', unitCost: i.unitCost ?? '', reorderPoint: i.reorderPoint, description: i.description ?? '',
        active: i.isActive ? 'yes' : 'no', onHand: i.onHand, stockValue: i.stockValue ?? '', assets: i.assets,
      }));
    } else if (what === 'assets') {
      const a = await this.assets(actor, { disposed: true });
      cols = ASSET_COLUMNS;
      rows = a.assets.map((x) => ({
        tag: x.tag, itemCode: x.itemCode ?? '', itemName: x.itemName ?? '', serialNo: x.serialNo ?? '', project: x.project ?? '',
        location: x.location ?? '', room: x.room ?? '', status: x.status, condition: x.condition, supplier: x.supplier ?? '',
        purchaseCost: x.purchaseCost ?? '', purchasedAt: x.purchasedAt ?? '', warrantyUntil: x.warrantyUntil ?? '', note: x.note ?? '',
        damageNote: x.damageNote ?? '',
      }));
    } else if (what === 'suppliers') {
      cols = SUPPLIER_COLUMNS;
      rows = (await this.suppliers(actor)).map((s) => ({
        code: s.code ?? '', name: s.name, contactName: s.contactName ?? '', phone: s.phone ?? '', email: s.email ?? '',
        address: s.address ?? '', taxId: s.taxId ?? '', note: s.note ?? '', active: s.isActive ? 'yes' : 'no',
      }));
    } else {
      throw new BadRequestException('what must be items, assets or suppliers');
    }
    const name = `inventory-${what}-${bangkokToday()}`;
    const plain = cols.map((c) => ({ key: c.key, header: c.header }));
    return format === 'xlsx'
      ? { body: await toXlsx(plain, rows), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${name}.xlsx` }
      : { body: toCsv(plain, rows), type: 'text/csv; charset=utf-8', name: `${name}.csv` };
  }

  // ── import ────────────────────────────────────────────────────────────────

  private async gridOf(buf: Buffer | undefined): Promise<Grid> {
    if (!buf?.length) throw new BadRequestException('Choose an .xlsx or .csv file');
    if (isXlsxBuffer(buf)) {
      try { return await gridFromXlsx(buf); } catch { throw new BadRequestException('The file could not be opened as an Excel workbook'); }
    }
    const text = buf.toString('utf8').replace(/^﻿/, '');
    if (/\u0000/.test(text) || /^\s*</.test(text)) throw new BadRequestException('Upload an .xlsx or a .csv file (start from an export)');
    return gridFromCsv(text);
  }

  /**
   * Read a sheet and either show what it would do (`dryRun`) or do it. Each line is written on its
   * own: a line the database refuses is reported and the others still go in. Stock never changes.
   */
  async importFile(actor: InventoryActor, what: string, buf: Buffer | undefined, dryRun: boolean) {
    const can = materialsCan(actor);
    if (what !== 'items' && what !== 'assets') throw new BadRequestException('what must be items or assets');
    const kind = what as ImportKind;
    if (kind === 'items') this.need(can, 'editCatalogue', 'import items');
    else this.need(can, 'keepAssets', 'import assets');
    const sheet = readSheet(await this.gridOf(buf), kind === 'items' ? ITEM_COLUMNS : ASSET_COLUMNS);
    if (sheet.problem) throw new BadRequestException(sheet.problem);
    const [projects, suppliers] = await Promise.all([
      this.prisma.project.findMany({ select: { id: true, name: true, nameTh: true } }),
      this.prisma.invSupplier.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true } }),
    ]);
    const failed: { line: number; key: string; error: string }[] = [];
    let created = 0; let updated = 0;

    if (kind === 'items') {
      const items = await this.prisma.posmItem.findMany({ select: { id: true, code: true } });
      const plan = planItemImport(sheet.rows, { items, projects, suppliers });
      if (dryRun) return { dryRun: true, ...plan, lines: plan.lines.slice(0, 500) };
      for (const l of plan.lines) {
        if (l.action === 'skip') continue;
        try {
          const { code, ...fields } = l.data;
          if (l.action === 'create') {
            // No stock: an imported item starts at 0 and stock comes in through Receive, so the
            // ledger explains every unit (the same reason POSM posts opening stock as a receipt).
            const row = await this.prisma.posmItem.create({ data: { code, name: fields.name!, ...fields, stockQty: 0 }, select: ITEM_SELECT });
            recordAudit(this.audit, actor.userId, 'create', POSM_ITEM_ENTITY, row.id, { after: auditSnapshot(row, ['code', 'name', 'category', 'unit', 'itemKind']), note: 'imported' });
            created++;
          } else {
            const before = await this.item(l.id!);
            const after = await this.prisma.posmItem.update({ where: { id: l.id }, data: fields, select: ITEM_SELECT });
            const meta = auditChanges(before, after, ['name', 'category', 'unit', 'description', 'reorderPoint', 'isActive', 'itemKind', 'projectId', 'supplierId', 'unitCost'], { name: before.name, code: before.code });
            if (meta.changes.length) recordAudit(this.audit, actor.userId, 'update', POSM_ITEM_ENTITY, l.id!, { ...meta, note: 'imported' });
            updated++;
          }
        } catch (e) {
          failed.push({ line: l.line, key: l.key, error: isUniqueClash(e) ? 'That code is already in use' : (e as Error).message.slice(0, 200) });
        }
      }
      return { dryRun: false, create: plan.create, update: plan.update, skip: plan.skip, created, updated, failed, lines: plan.lines.filter((x) => x.problems.length).slice(0, 500) };
    }

    const [items, assets, locations] = await Promise.all([
      this.prisma.posmItem.findMany({ where: { isActive: true }, select: { id: true, code: true, itemKind: true } }),
      this.prisma.invAsset.findMany({ select: { id: true, tag: true, itemId: true, status: true } }),
      this.prisma.stockLocation.findMany({ where: { isActive: true }, select: { id: true, name: true } }),
    ]);
    const plan = planAssetImport(sheet.rows, { items, assets, locations, projects, suppliers });
    if (dryRun) return { dryRun: true, ...plan, lines: plan.lines.slice(0, 500) };
    const taken = assets.map((a) => a.tag);
    for (const l of plan.lines) {
      if (l.action === 'skip') continue;
      try {
        if (l.action === 'create') await this.registerAsset(actor, l.data, taken);
        else await this.changeAsset(actor, l.id!, { ...l.data });
        if (l.action === 'create') created++; else updated++;
      } catch (e) {
        failed.push({ line: l.line, key: l.key, error: (e as Error).message.slice(0, 200) });
      }
    }
    return { dryRun: false, create: plan.create, update: plan.update, skip: plan.skip, created, updated, failed, lines: plan.lines.filter((x) => x.problems.length).slice(0, 500) };
  }

  // ── reports ───────────────────────────────────────────────────────────────

  private range(q: { from?: string; to?: string }) {
    const today = bangkokToday();
    const from = q.from?.trim() || `${today.slice(0, 7)}-01`;
    const to = q.to?.trim() || (from > today ? from : today);
    if (!isDayString(from) || !isDayString(to)) throw new BadRequestException('The dates must be real days, yyyy-mm-dd.');
    if (from > to) throw new BadRequestException('The first day is after the last day.');
    return { from, to, instants: businessInstants(dayRangeFilter(from, to, 'The report dates')) as { gte: Date; lt: Date } };
  }

  async report(actor: InventoryActor, q: { from?: string; to?: string; projectId?: string; locationId?: string }) {
    this.need(materialsCan(actor), 'seeCosts', 'see inventory reports');
    const { from, to, instants } = this.range(q);
    const [items, balances, assets, moves, n] = await Promise.all([
      this.prisma.posmItem.findMany({ where: { isActive: true }, select: ITEM_SELECT }),
      this.prisma.stockBalance.findMany({ select: { itemId: true, locationId: true, qty: true } }),
      this.prisma.invAsset.findMany({ take: READ_CAP }),
      // summed in the database: one row per item, place and kind of move, not one per move
      this.prisma.stockTransaction.groupBy({
        by: ['itemId', 'locationId', 'type', 'refType'], where: { createdAt: instants }, _sum: { qtyDelta: true },
      }),
      this.names(),
    ]);
    const report = stockReport({
      items: items.map((i) => ({ ...i, unitCost: num(i.unitCost) })),
      balances,
      locations: n.locations.filter((l) => l.isActive),
      projects: n.projects,
      suppliers: n.suppliers,
      assets: assets.map((a) => ({ ...a, purchaseCost: num(a.purchaseCost) })),
      moves: moves.map((m) => ({ itemId: m.itemId, locationId: m.locationId, type: m.type, refType: m.refType, qtyDelta: m._sum.qtyDelta ?? 0 })),
      projectId: q.projectId || null,
      locationId: q.locationId || null,
    });
    return { range: { from, to }, ...report, damage: await this.damage(instants, n, items, q) };
  }

  /** The damage of the period: consumables written off, and assets reported damaged. */
  private async damage(
    instants: { gte: Date; lt: Date },
    n: Awaited<ReturnType<MaterialsInventoryService['names']>>,
    items: { id: string; code: string; name: string; unit: string; unitCost: unknown; projectId: string | null }[],
    q: { projectId?: string; locationId?: string },
  ) {
    const [writeOffs, assets] = await Promise.all([
      this.prisma.stockTransaction.findMany({
        where: { refType: DAMAGE_REF_TYPE, createdAt: instants, ...(q.locationId ? { locationId: q.locationId } : {}) },
        orderBy: { createdAt: 'desc' }, take: 1000,
      }),
      this.prisma.invAsset.findMany({
        where: { damagedAt: instants, ...(q.locationId ? { locationId: q.locationId } : {}) }, orderBy: { damagedAt: 'desc' }, take: 1000,
      }),
    ]);
    const item = new Map(items.map((i) => [i.id, i]));
    const inProject = (projectId: string | null | undefined) => !q.projectId || (q.projectId === 'none' ? !projectId : projectId === q.projectId);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(writeOffs.map((w) => w.createdById).filter((x): x is string => !!x))] } }, select: { id: true, name: true },
    });
    const who = new Map(users.map((u) => [u.id, u.name]));
    const photos = await this.prisma.attachment.groupBy({
      by: ['entityId'], where: { entity: { in: ['inventory_damage', ASSET_ENTITY] }, entityId: { in: [...writeOffs.map((w) => w.id), ...assets.map((a) => a.id)] } }, _count: { _all: true },
    });
    const photo = new Map(photos.map((p) => [p.entityId, p._count._all]));
    const rows = [
      ...writeOffs.filter((w) => inProject(item.get(w.itemId)?.projectId)).map((w) => {
        const it = item.get(w.itemId);
        const qty = Math.abs(w.qtyDelta);
        const cost = num(it?.unitCost);
        return {
          kind: 'stock' as const, id: w.id, at: w.createdAt, itemCode: it?.code ?? '', itemName: it?.name ?? '(inactive item)',
          tag: null as string | null, location: n.location.get(w.locationId) ?? '(archived)', qty, unit: it?.unit ?? '',
          value: cost == null ? null : Math.round(qty * cost * 100) / 100,
          reason: (w.note ?? '').replace(/^Damaged: /, ''), by: w.createdById ? who.get(w.createdById) ?? null : null, photos: photo.get(w.id) ?? 0,
        };
      }),
      ...assets.filter((a) => inProject(a.projectId)).map((a) => {
        const it = item.get(a.itemId);
        return {
          kind: 'asset' as const, id: a.id, at: a.damagedAt!, itemCode: it?.code ?? '', itemName: it?.name ?? '(inactive item)',
          tag: a.tag as string | null, location: a.locationId ? n.location.get(a.locationId) ?? '(archived)' : '', qty: 1, unit: '',
          value: num(a.purchaseCost), reason: a.damageNote ?? '', by: null as string | null, photos: photo.get(a.id) ?? 0,
          condition: a.condition, status: a.status,
        };
      }),
    ];
    return rows.sort((x, y) => y.at.getTime() - x.at.getTime());
  }

  // ── the materials in the seller report ──────────────────────────────────

  /**
   * Seller Report Performance, materials section. Whose rows a person sees is customer-sight's
   * answer (common/customer-sight.ts), never wider: everyone for management, the team for the
   * leader set on a team, themselves for anybody else - and only agencies in their sight.
   */
  async sellerMaterials(user: Who, q: { from?: string; to?: string; employeeId?: string; teamId?: string }) {
    const { from, to, instants } = this.range(q);
    const sight = await this.sights.sightFor(user);
    const can = materialsCan(await this.actorOf({ id: user.id, role: user.role ?? undefined, employeeId: user.employeeId ?? undefined }));
    if (!sight.all && q.employeeId && !sight.employeeIds.includes(q.employeeId)) {
      throw new ForbiddenException('You can see your own materials, or your team\'s if you lead one.');
    }
    const and: Prisma.EmployeeWhereInput[] = [{ isActive: true }];
    if (!sight.all) and.push({ id: { in: sight.employeeIds } });
    if (q.employeeId) and.push({ id: q.employeeId });
    if (q.teamId) and.push({ teamId: q.teamId });
    const people = await this.prisma.employee.findMany({
      where: { AND: and }, select: { id: true, name: true, teamId: true, team: { select: { name: true } } }, orderBy: { name: 'asc' },
    });
    const ids = people.map((p) => p.id);
    const everyone = sight.all && !q.employeeId && !q.teamId;
    // agencies the reader may see: null = no limit
    const where = agencySightWhere(sight);
    const seen = where ? (await this.prisma.agency.findMany({ where, select: { id: true }, take: READ_CAP })).map((a) => a.id) : null;
    const assignments = await this.prisma.agencyAssignment.findMany({
      where: { isActive: true, ...(everyone ? {} : { employeeId: { in: ids } }) }, select: { agencyId: true, employeeId: true },
    });
    const theirs = everyone ? null : [...new Set(assignments.map((a) => a.agencyId))].filter((a) => !seen || seen.includes(a));
    const [handouts, distributions] = await Promise.all([
      this.prisma.posmTransaction.findMany({
        where: {
          createdAt: instants,
          visitPlan: { ...(everyone ? {} : { employeeId: { in: ids } }), ...(seen ? { agencyId: { in: seen } } : {}) },
        },
        select: { posmItemId: true, quantity: true, visitPlan: { select: { employeeId: true, agencyId: true } } },
        take: READ_CAP * 5,
      }),
      this.prisma.stockDistribution.findMany({
        where: { distributedAt: instants, ...(theirs ? { agencyId: { in: theirs } } : {}) },
        select: { agencyId: true, itemId: true, qty: true },
        take: READ_CAP * 5,
      }),
    ]);
    const itemIds = [...new Set([...handouts.map((h) => h.posmItemId), ...distributions.map((d) => d.itemId)])];
    const items = await this.prisma.posmItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true, unit: true, unitCost: true } });
    const result = sellerMaterials({
      people: people.map((p) => ({ id: p.id, name: p.name, teamId: p.teamId, team: p.team?.name ?? null })),
      handouts: handouts.map((h) => ({ employeeId: h.visitPlan.employeeId, agencyId: h.visitPlan.agencyId, itemId: h.posmItemId, qty: h.quantity })),
      distributions,
      assignments,
      items: items.map((i) => ({ ...i, unitCost: num(i.unitCost) })),
      seeCosts: can.seeCosts,
      withRest: everyone,
    });
    // only sellers with something, unless a single seller was asked for
    const sellers = q.employeeId ? result.sellers : result.sellers.filter((s) => s.total > 0);
    return { range: { from, to }, ...result, sellers };
  }
}
