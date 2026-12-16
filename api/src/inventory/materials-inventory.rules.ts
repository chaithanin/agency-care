/**
 * Materials inventory (#34, owner's feedback 2026-12-15) - the rules, as pure functions.
 *
 * The owner asked for photos, per project, rooms / locations, a QR code per item, history,
 * consumable or asset, damage, supplier and cost, import/export, reports, and the materials inside
 * the seller reports. This file decides what each request body may say and who may do what; the
 * service only reads and writes. No Prisma, no I/O, so every rule here is tested without a database.
 */
import { roleGrants } from '../auth/guards';
import { InventoryActor, inventoryCan } from './inventory.permissions';

// ─── vocabularies ────────────────────────────────────────────────────────────

/** A consumable is counted by the stock ledger; an asset is also registered one by one. */
export const ITEM_KINDS = ['consumable', 'asset'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ASSET_STATUSES = ['in_store', 'in_use', 'under_repair', 'lost', 'disposed'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  in_store: 'In store', in_use: 'In use', under_repair: 'Under repair', lost: 'Lost', disposed: 'Disposed',
};

export const ASSET_CONDITIONS = ['new', 'good', 'fair', 'damaged', 'broken'] as const;
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];
export const ASSET_CONDITION_LABEL: Record<AssetCondition, string> = {
  new: 'New', good: 'Good', fair: 'Fair', damaged: 'Damaged', broken: 'Broken',
};

/** The conditions a damage report may set. */
export const DAMAGE_CONDITIONS = ['damaged', 'broken'] as const;

/** The ledger's `ref_type` of a write-off for damage: the ledger row IS the damage record of a consumable. */
export const DAMAGE_REF_TYPE = 'inv_damage';

/** History (audit log) entity names written by this module. */
export const SUPPLIER_ENTITY = 'inventory_supplier';
export const ASSET_ENTITY = 'inventory_asset';

/** The kinds of record this module files photos under, in the shared attachments table. */
export const MATERIALS_FILE_KINDS = ['posm_item', 'inventory_asset', 'inventory_damage'] as const;
export type MaterialsFileKind = (typeof MATERIALS_FILE_KINDS)[number];

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);
export const isItemKind = (v: unknown): v is ItemKind => isOneOf(ITEM_KINDS, v);
export const isAssetStatus = (v: unknown): v is AssetStatus => isOneOf(ASSET_STATUSES, v);
export const isAssetCondition = (v: unknown): v is AssetCondition => isOneOf(ASSET_CONDITIONS, v);

// ─── who may do what ─────────────────────────────────────────────────────────

/**
 * The roles the POSM item master is written with - `@Roles('admin', 'closer')` on POSM's create and
 * edit (posm.controller.ts). The new item fields, the suppliers and the item photos are part of that
 * master, so they take exactly the same roles: super_admin, admin, manager (who holds closer) and
 * closer.
 */
export const CATALOGUE_ROLES = ['admin', 'closer'] as const;

export interface MaterialsCaps {
  /** item kind / project / supplier / cost, item photos, suppliers, item import */
  editCatalogue: boolean;
  /** register, move, repair and dispose of assets; damage write-offs; asset import */
  keepAssets: boolean;
  /** costs, suppliers, reports and exports */
  seeCosts: boolean;
}

export function materialsCan(a: InventoryActor): MaterialsCaps {
  const editCatalogue = a.role === 'super_admin'
    || roleGrants(a.role ?? undefined).some((r) => (CATALOGUE_ROLES as readonly string[]).includes(r));
  // Keeping assets is keeping stock: the Inventory page's own `postTransaction` (managers and the
  // Agency Support positions), never a new list.
  const keepAssets = inventoryCan.postTransaction(a);
  return { editCatalogue, keepAssets, seeCosts: editCatalogue || keepAssets };
}

/**
 * Who may read or change the photos on a materials record (attachments.service.ts asks this).
 * Everybody signed in reads stock (inventoryCan.view), so everybody sees the photos; changing them
 * follows the record: the item master for an item, stock keeping for an asset or a damage write-off.
 */
export function materialsFileRefusal(kind: MaterialsFileKind, mode: 'read' | 'write', a: InventoryActor): string | null {
  if (mode === 'read') return null;
  const can = materialsCan(a);
  if (kind === 'posm_item') return can.editCatalogue ? null : 'Only the people who keep the media list can change item photos';
  return can.keepAssets ? null : 'Only managers and Agency Support can change these photos';
}

// ─── reading a request body ──────────────────────────────────────────────────

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const no = <T>(error: string): Parsed<T> => ({ ok: false, error });

const has = (b: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;
const bodyOf = (body: unknown) => (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

/** Optional text: trimmed, `null` when blank, refused when not text or too long. */
function optText(v: unknown, what: string, max: number): Parsed<string | null> {
  if (v === null || v === '') return ok(null);
  if (typeof v !== 'string' && typeof v !== 'number') return no(`${what} must be text`);
  const t = String(v).trim();
  if (!t) return ok(null);
  if (t.length > max) return no(`${what} is too long (at most ${max} characters)`);
  return ok(t);
}

/** Largest amount a DECIMAL(14,2) holds. */
export const MAX_MONEY = 999_999_999_999.99;

/** Money: a number or numeric text, 0 or more, rounded to satang; blank is `null`. */
export function moneyOf(v: unknown, what: string): Parsed<number | null> {
  if (v === null || v === undefined || v === '') return ok(null);
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[,\s]/g, '').replace(/^THB/i, '')) : NaN;
  if (!Number.isFinite(n)) return no(`${what} must be a number`);
  if (n < 0) return no(`${what} cannot be negative`);
  if (n > MAX_MONEY) return no(`${what} is too large`);
  return ok(Math.round((n + Number.EPSILON) * 100) / 100);
}

/** A calendar day, `yyyy-mm-dd`, as midnight UTC (the columns are DATE); blank is `null`. */
export function dayOf(v: unknown, what: string): Parsed<Date | null> {
  if (v === null || v === undefined || v === '') return ok(null);
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return no(`${what} must be a date, yyyy-mm-dd`);
  const d = new Date(`${v.trim()}T00:00:00.000Z`);
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v.trim()) return no(`${what} is not a real date`);
  return ok(d);
}

/** An id chosen from a list: text, or `null` to clear it. */
function idOf(v: unknown, what: string): Parsed<string | null> {
  if (v === null || v === '') return ok(null);
  if (typeof v !== 'string' || !v.trim() || v.length > 64) return no(`${what} is not valid`);
  return ok(v.trim());
}

/** The four item fields this module adds (POSM keeps code, name, category, unit and stock). */
export interface ItemDetails { itemKind?: ItemKind; projectId?: string | null; supplierId?: string | null; unitCost?: number | null }

export function itemDetailsInput(body: unknown): Parsed<ItemDetails> {
  const b = bodyOf(body);
  const out: ItemDetails = {};
  if (has(b, 'itemKind')) {
    if (!isItemKind(b.itemKind)) return no(`Kind must be one of ${ITEM_KINDS.join(', ')}`);
    out.itemKind = b.itemKind;
  }
  for (const [k, what] of [['projectId', 'Project'], ['supplierId', 'Supplier']] as const) {
    if (!has(b, k)) continue;
    const r = idOf(b[k], what);
    if (!r.ok) return r;
    out[k] = r.value;
  }
  if (has(b, 'unitCost')) {
    const r = moneyOf(b.unitCost, 'Unit cost');
    if (!r.ok) return r;
    out.unitCost = r.value;
  }
  if (!Object.keys(out).length) return no('Nothing to change');
  return ok(out);
}

export interface SupplierFields {
  code?: string | null; name?: string; contactName?: string | null; phone?: string | null; email?: string | null;
  address?: string | null; taxId?: string | null; note?: string | null; isActive?: boolean;
}

const SUPPLIER_TEXT: [keyof SupplierFields, string, number][] = [
  ['code', 'Code', 40], ['contactName', 'Contact name', 120], ['phone', 'Phone', 60], ['email', 'Email', 160],
  ['address', 'Address', 500], ['taxId', 'Tax ID', 40], ['note', 'Note', 1000],
];

/** A supplier to create (`partial: false`, a name is required) or the fields of one to change. */
export function supplierInput(body: unknown, partial: boolean): Parsed<SupplierFields> {
  const b = bodyOf(body);
  const out: SupplierFields = {};
  if (!partial || has(b, 'name')) {
    const name = optText(b.name, 'Name', 160);
    if (!name.ok) return name;
    if (!name.value) return no('Supplier name is required');
    out.name = name.value;
  }
  for (const [k, what, max] of SUPPLIER_TEXT) {
    if (!has(b, k)) continue;
    const r = optText(b[k], what, max);
    if (!r.ok) return r;
    (out as Record<string, unknown>)[k] = r.value;
  }
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) return no('Email is not an email address');
  if (has(b, 'isActive')) {
    if (typeof b.isActive !== 'boolean') return no('Active must be true or false');
    out.isActive = b.isActive;
  }
  if (partial && !Object.keys(out).length) return no('Nothing to change');
  return ok(out);
}

/** Letters, digits, dot, dash and underscore: safe on a label, in a QR code and in a link. */
export const TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export interface AssetFields {
  itemId?: string; tag?: string; serialNo?: string | null; projectId?: string | null; locationId?: string | null;
  room?: string | null; status?: AssetStatus; condition?: AssetCondition; supplierId?: string | null;
  purchaseCost?: number | null; purchasedAt?: Date | null; warrantyUntil?: Date | null; note?: string | null;
}

/**
 * An asset to register (`partial: false`: the item is required, the tag may be left for the system
 * to give) or the fields of one to change. Disposing is its own action, with a reason: an edit
 * cannot set `disposed`, and an edit of a disposed asset is refused by the service.
 */
export function assetInput(body: unknown, partial: boolean): Parsed<AssetFields> {
  const b = bodyOf(body);
  const out: AssetFields = {};
  if (!partial) {
    const item = idOf(b.itemId, 'Item');
    if (!item.ok) return item;
    if (!item.value) return no('Choose the item this asset is');
    out.itemId = item.value;
  } else if (has(b, 'itemId')) {
    return no('The item of an asset cannot be changed; register a new asset instead');
  }
  if (has(b, 'tag')) {
    const t = typeof b.tag === 'string' ? b.tag.trim() : '';
    if (t) {
      if (!TAG_PATTERN.test(t)) return no('Asset tag: letters, digits, dot, dash or underscore, at most 40');
      out.tag = t;
    } else if (partial) {
      return no('An asset tag cannot be removed');
    }
  }
  for (const [k, what, max] of [['serialNo', 'Serial number', 80], ['room', 'Room / area', 120], ['note', 'Note', 1000]] as const) {
    if (!has(b, k)) continue;
    const r = optText(b[k], what, max);
    if (!r.ok) return r;
    out[k] = r.value;
  }
  for (const [k, what] of [['projectId', 'Project'], ['locationId', 'Location'], ['supplierId', 'Supplier']] as const) {
    if (!has(b, k)) continue;
    const r = idOf(b[k], what);
    if (!r.ok) return r;
    out[k] = r.value;
  }
  if (has(b, 'status')) {
    if (!isAssetStatus(b.status)) return no(`Status must be one of ${ASSET_STATUSES.join(', ')}`);
    if (b.status === 'disposed') return no('Use Dispose to dispose of an asset; it asks for the reason');
    out.status = b.status;
  }
  if (has(b, 'condition')) {
    if (!isAssetCondition(b.condition)) return no(`Condition must be one of ${ASSET_CONDITIONS.join(', ')}`);
    out.condition = b.condition;
  }
  if (has(b, 'purchaseCost')) {
    const r = moneyOf(b.purchaseCost, 'Purchase cost');
    if (!r.ok) return r;
    out.purchaseCost = r.value;
  }
  for (const [k, what] of [['purchasedAt', 'Purchase date'], ['warrantyUntil', 'Warranty end']] as const) {
    if (!has(b, k)) continue;
    const r = dayOf(b[k], what);
    if (!r.ok) return r;
    out[k] = r.value;
  }
  if (partial && !Object.keys(out).length) return no('Nothing to change');
  return ok(out);
}

export const MAX_REASON = 300;

function reasonOf(v: unknown): Parsed<string> {
  const r = optText(v, 'Reason', MAX_REASON);
  if (!r.ok) return r;
  if (!r.value) return no('Say what happened');
  return ok(r.value);
}

/** Damaged stock of a consumable, written off at one location. */
export interface WriteOff { locationId: string; qty: number; reason: string }

export function writeOffInput(body: unknown): Parsed<WriteOff> {
  const b = bodyOf(body);
  const loc = idOf(b.locationId, 'Location');
  if (!loc.ok) return loc;
  if (!loc.value) return no('Choose the location the damaged stock is at');
  const qty = typeof b.qty === 'string' && b.qty.trim() ? Number(b.qty) : b.qty;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty <= 0) return no('Quantity must be a whole number greater than zero');
  const reason = reasonOf(b.reason);
  if (!reason.ok) return reason;
  return ok({ locationId: loc.value, qty, reason: reason.value });
}

/** Damage to one asset: how bad, what happened, and whether it goes for repair. */
export interface AssetDamage { condition: AssetCondition; reason: string; status?: AssetStatus }

export function assetDamageInput(body: unknown): Parsed<AssetDamage> {
  const b = bodyOf(body);
  const condition = b.condition ?? 'damaged';
  if (!isOneOf(DAMAGE_CONDITIONS, condition)) return no('Damage is either damaged or broken');
  const reason = reasonOf(b.reason);
  if (!reason.ok) return reason;
  const out: AssetDamage = { condition, reason: reason.value };
  if (b.sendForRepair === true) out.status = 'under_repair';
  return ok(out);
}

export function disposeInput(body: unknown): Parsed<{ reason: string }> {
  const reason = reasonOf(bodyOf(body).reason);
  return reason.ok ? ok({ reason: reason.value }) : reason;
}

// ─── tags and QR codes ───────────────────────────────────────────────────────

/** An item code as the stem of an asset tag: upper case, anything outside the tag alphabet a dash. */
export function tagStem(itemCode: string): string {
  const s = String(itemCode ?? '').toUpperCase().replace(/[^A-Z0-9._-]+/g, '-').replace(/^[^A-Z0-9]+/, '').slice(0, 32);
  return s || 'ASSET';
}

/** The next free tag for an item: `<CODE>-001`, `<CODE>-002`, ... after the highest in use. */
export function nextAssetTag(itemCode: string, taken: readonly string[]): string {
  const stem = tagStem(itemCode);
  const re = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`, 'i');
  const used = new Set(taken.map((t) => t.toUpperCase()));
  let n = taken.reduce((max, t) => { const m = re.exec(t); return m ? Math.max(max, Number(m[1])) : max; }, 0) + 1;
  let tag = `${stem}-${String(n).padStart(3, '0')}`;
  while (used.has(tag.toUpperCase())) tag = `${stem}-${String(++n).padStart(3, '0')}`;
  return tag;
}

/**
 * What a QR label opens: the Inventory page on that item or asset. A person who scans it signs in
 * as usual and sees what their role sees; the code carries no access of its own.
 */
export function qrTarget(appUrl: string, kind: 'item' | 'asset', key: string): string {
  const base = String(appUrl || '').replace(/\/+$/, '');
  return `${base}/inventory?${kind}=${encodeURIComponent(key)}`;
}
