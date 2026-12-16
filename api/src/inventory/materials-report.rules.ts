/**
 * Reports of the materials inventory, and the materials in the seller report (#34, owner 2026-12-15).
 *
 * Pure: the service reads the rows and these functions count them, so every total is tested
 * without a database. Money is rounded per line and then summed (common/money.ts).
 */
import { round2, sumMoney } from '../common/money';
import { ASSET_CONDITIONS, ASSET_STATUSES, DAMAGE_REF_TYPE } from './materials-inventory.rules';

// ─── stock, value, movement, assets ─────────────────────────────────────────

export interface ReportItem {
  id: string; code: string; name: string; unit: string; category: string; itemKind: string;
  projectId: string | null; supplierId: string | null; unitCost: number | null; reorderPoint: number; isActive: boolean;
}
export interface ReportAsset {
  id: string; itemId: string; status: string; condition: string; projectId: string | null; locationId: string | null;
  supplierId: string | null; purchaseCost: number | null;
}
export interface ReportMove { itemId: string; locationId: string; type: string; qtyDelta: number; refType: string | null }

export interface StockReportInput {
  items: ReportItem[];
  balances: { itemId: string; locationId: string; qty: number }[];
  locations: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
  assets: ReportAsset[];
  moves: ReportMove[];
  /** Narrow the report: one project's materials, or the stock and assets at one location. */
  projectId?: string | null;
  locationId?: string | null;
}

/** What a ledger row counts as in the report. Transfers move stock between places and add nothing. */
export function moveBucket(m: Pick<ReportMove, 'type' | 'refType'>): 'received' | 'returned' | 'issued' | 'distributed' | 'writtenOff' | 'adjusted' | null {
  switch (m.type) {
    case 'receive': return 'received';
    case 'return': return 'returned';
    case 'issue': return 'issued';
    case 'distribution': return 'distributed';
    case 'adjustment': return m.refType === DAMAGE_REF_TYPE ? 'writtenOff' : 'adjusted';
    default: return null;
  }
}

export const NO_PROJECT = 'No project';
export const NO_SUPPLIER = 'No supplier';

const valueOf = (qty: number, cost: number | null) => (cost == null ? 0 : round2(qty * cost));

export function stockReport(input: StockReportInput) {
  const projectName = new Map(input.projects.map((p) => [p.id, p.name]));
  const supplierName = new Map(input.suppliers.map((s) => [s.id, s.name]));
  const locationName = new Map(input.locations.map((l) => [l.id, l.name]));
  const activeLocations = new Set(input.locations.map((l) => l.id));

  const items = input.items.filter((i) => !input.projectId || (input.projectId === 'none' ? !i.projectId : i.projectId === input.projectId));
  const itemIds = new Set(items.map((i) => i.id));
  const balances = input.balances.filter((b) => itemIds.has(b.itemId) && activeLocations.has(b.locationId)
    && (!input.locationId || b.locationId === input.locationId));
  const assets = input.assets.filter((a) => a.status !== 'disposed'
    && (!input.projectId || (input.projectId === 'none' ? !a.projectId : a.projectId === input.projectId))
    && (!input.locationId || a.locationId === input.locationId));
  const moves = input.moves.filter((m) => itemIds.has(m.itemId) && (!input.locationId || m.locationId === input.locationId));

  const onHand = new Map<string, number>();
  for (const b of balances) onHand.set(b.itemId, (onHand.get(b.itemId) ?? 0) + b.qty);
  type Flow = Record<'received' | 'returned' | 'issued' | 'distributed' | 'writtenOff' | 'adjusted', number>;
  const zero = (): Flow => ({ received: 0, returned: 0, issued: 0, distributed: 0, writtenOff: 0, adjusted: 0 });
  const flow = new Map<string, Flow>();
  for (const m of moves) {
    const k = moveBucket(m);
    if (!k) continue;
    const f = flow.get(m.itemId) ?? zero();
    // out-moves are stored negative; the report shows how many went, as a positive number
    f[k] += k === 'adjusted' ? m.qtyDelta : Math.abs(m.qtyDelta);
    flow.set(m.itemId, f);
  }
  const assetsOf = new Map<string, number>();
  for (const a of assets) assetsOf.set(a.itemId, (assetsOf.get(a.itemId) ?? 0) + 1);

  const itemRows = items.map((i) => {
    const qty = onHand.get(i.id) ?? 0;
    const f = flow.get(i.id) ?? zero();
    return {
      id: i.id, code: i.code, name: i.name, unit: i.unit, category: i.category, kind: i.itemKind,
      projectId: i.projectId, project: i.projectId ? projectName.get(i.projectId) ?? NO_PROJECT : NO_PROJECT,
      supplierId: i.supplierId, supplier: i.supplierId ? supplierName.get(i.supplierId) ?? NO_SUPPLIER : NO_SUPPLIER,
      unitCost: i.unitCost, onHand: qty, stockValue: valueOf(qty, i.unitCost),
      ...f, writtenOffValue: valueOf(f.writtenOff, i.unitCost),
      assets: assetsOf.get(i.id) ?? 0,
      low: i.reorderPoint > 0 && qty <= i.reorderPoint,
      uncosted: qty > 0 && i.unitCost == null,
    };
  });

  // per project: the item's project for stock, the asset's own project for assets
  const group = <K extends string>(keyOf: (k: K | null) => string) => {
    const m = new Map<string, { key: string | null; name: string; items: number; onHand: number; stockValue: number; assets: number; assetValue: number }>();
    return {
      at(id: K | null) {
        const name = keyOf(id);
        const k = id ?? '';
        if (!m.has(k)) m.set(k, { key: id, name, items: 0, onHand: 0, stockValue: 0, assets: 0, assetValue: 0 });
        return m.get(k)!;
      },
      rows() { return [...m.values()].map((r) => ({ ...r, stockValue: round2(r.stockValue), assetValue: round2(r.assetValue) })).sort((a, b) => b.stockValue + b.assetValue - (a.stockValue + a.assetValue) || a.name.localeCompare(b.name)); },
    };
  };
  const byProject = group<string>((id) => (id ? projectName.get(id) ?? NO_PROJECT : NO_PROJECT));
  const bySupplier = group<string>((id) => (id ? supplierName.get(id) ?? NO_SUPPLIER : NO_SUPPLIER));
  for (const r of itemRows) {
    for (const g of [byProject.at(r.projectId), bySupplier.at(r.supplierId)]) {
      g.items += 1; g.onHand += r.onHand; g.stockValue += r.stockValue;
    }
  }
  for (const a of assets) {
    for (const g of [byProject.at(a.projectId), bySupplier.at(a.supplierId)]) {
      g.assets += 1; g.assetValue += a.purchaseCost ?? 0;
    }
  }
  const cost = new Map(items.map((i) => [i.id, i.unitCost]));
  const byLoc = new Map<string, { locationId: string | null; location: string; onHand: number; stockValue: number; assets: number }>();
  const locAt = (id: string | null) => {
    const k = id ?? '';
    if (!byLoc.has(k)) byLoc.set(k, { locationId: id, location: id ? locationName.get(id) ?? '(archived)' : 'No location', onHand: 0, stockValue: 0, assets: 0 });
    return byLoc.get(k)!;
  };
  for (const b of balances) { const l = locAt(b.locationId); l.onHand += b.qty; l.stockValue += valueOf(b.qty, cost.get(b.itemId) ?? null); }
  for (const a of assets) locAt(a.locationId).assets += 1;

  const count = <T extends string>(keys: readonly T[], of: (a: ReportAsset) => string) =>
    Object.fromEntries(keys.map((k) => [k, assets.filter((a) => of(a) === k).length])) as Record<T, number>;
  const sum = (k: keyof Flow) => itemRows.reduce((n, r) => n + r[k], 0);
  return {
    totals: {
      items: itemRows.length,
      consumables: itemRows.filter((r) => r.kind !== 'asset').length,
      assetItems: itemRows.filter((r) => r.kind === 'asset').length,
      onHand: itemRows.reduce((n, r) => n + r.onHand, 0),
      stockValue: sumMoney(itemRows.map((r) => r.stockValue)),
      uncosted: itemRows.filter((r) => r.uncosted).length,
      low: itemRows.filter((r) => r.low).length,
      assets: assets.length,
      assetValue: sumMoney(assets.map((a) => a.purchaseCost ?? 0)),
      damagedAssets: assets.filter((a) => a.condition === 'damaged' || a.condition === 'broken').length,
      received: sum('received'), returned: sum('returned'), issued: sum('issued'), distributed: sum('distributed'),
      writtenOff: sum('writtenOff'), writtenOffValue: sumMoney(itemRows.map((r) => r.writtenOffValue)),
    },
    items: itemRows,
    byProject: byProject.rows(),
    bySupplier: bySupplier.rows(),
    byLocation: [...byLoc.values()].map((l) => ({ ...l, stockValue: round2(l.stockValue) })).sort((a, b) => b.stockValue - a.stockValue || a.location.localeCompare(b.location)),
    assetsByStatus: count(ASSET_STATUSES, (a) => a.status),
    assetsByCondition: count(ASSET_CONDITIONS, (a) => a.condition),
  };
}

// ─── the materials in the seller report ─────────────────────────────────────

export interface SellerPerson { id: string; name: string; teamId: string | null; team: string | null }
export interface SellerMaterialsInput {
  /** The sellers in view (customer-sight: themselves, the team they lead, or everyone). */
  people: SellerPerson[];
  /** Handed out on a visit: counted for the visit's seller. */
  handouts: { employeeId: string; agencyId: string; itemId: string; qty: number }[];
  /** Delivered to an agency (distribution log, delivered material requests): counted for each seller the agency is assigned to. */
  distributions: { agencyId: string; itemId: string; qty: number }[];
  assignments: { agencyId: string; employeeId: string }[];
  items: { id: string; code: string; name: string; unit: string; unitCost: number | null }[];
  /** Costs are shown only to the people who may see them (materialsCan().seeCosts). */
  seeCosts: boolean;
  /** Count what no seller in view is behind (only for a reader who sees everybody). */
  withRest: boolean;
}

/**
 * Each seller's materials in the period: what they handed out on their visits, and what was
 * delivered to the agencies assigned to them. An agency with two sellers counts in both rows and
 * once in the totals, as Seller Report Performance counts shared work.
 */
export function sellerMaterials(input: SellerMaterialsInput) {
  const item = new Map(input.items.map((i) => [i.id, i]));
  const inView = new Set(input.people.map((p) => p.id));
  const sellersOf = new Map<string, string[]>();
  for (const a of input.assignments) {
    if (!inView.has(a.employeeId)) continue;
    sellersOf.set(a.agencyId, [...new Set([...(sellersOf.get(a.agencyId) ?? []), a.employeeId])]);
  }
  type Acc = { handedOut: number; delivered: number; value: number; agencies: Set<string>; byItem: Map<string, number> };
  const acc = (): Acc => ({ handedOut: 0, delivered: 0, value: 0, agencies: new Set(), byItem: new Map() });
  const per = new Map<string, Acc>(input.people.map((p) => [p.id, acc()]));
  const total = acc();
  const rest = acc();
  const add = (a: Acc, kind: 'handedOut' | 'delivered', agencyId: string, itemId: string, qty: number) => {
    a[kind] += qty;
    a.agencies.add(agencyId);
    a.byItem.set(itemId, (a.byItem.get(itemId) ?? 0) + qty);
    a.value += round2(qty * (item.get(itemId)?.unitCost ?? 0));
  };
  for (const h of input.handouts) {
    const mine = per.get(h.employeeId);
    if (mine) add(mine, 'handedOut', h.agencyId, h.itemId, h.qty);
    else if (input.withRest) add(rest, 'handedOut', h.agencyId, h.itemId, h.qty);
    else continue;
    add(total, 'handedOut', h.agencyId, h.itemId, h.qty);
  }
  for (const d of input.distributions) {
    const sellers = sellersOf.get(d.agencyId) ?? [];
    if (sellers.length) for (const s of sellers) add(per.get(s)!, 'delivered', d.agencyId, d.itemId, d.qty);
    else if (input.withRest) add(rest, 'delivered', d.agencyId, d.itemId, d.qty);
    else continue;
    add(total, 'delivered', d.agencyId, d.itemId, d.qty);
  }
  const itemsOf = (a: Acc) => [...a.byItem.entries()]
    .map(([id, qty]) => {
      const i = item.get(id);
      return { itemId: id, code: i?.code ?? '', name: i?.name ?? '(removed item)', unit: i?.unit ?? '', qty, value: input.seeCosts ? round2(qty * (i?.unitCost ?? 0)) : null };
    })
    .sort((x, y) => y.qty - x.qty || x.name.localeCompare(y.name));
  const shape = (a: Acc) => ({
    handedOut: a.handedOut, delivered: a.delivered, total: a.handedOut + a.delivered,
    value: input.seeCosts ? round2(a.value) : null, agencies: a.agencies.size, items: itemsOf(a),
  });
  return {
    sellers: input.people.map((p) => ({ employeeId: p.id, name: p.name, team: p.team, teamId: p.teamId, ...shape(per.get(p.id)!) }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    totals: shape(total),
    rest: input.withRest ? shape(rest) : null,
    costsShown: input.seeCosts,
  };
}
