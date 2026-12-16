import { api } from './client';

/**
 * Materials inventory (#34, owner 2026-12-15): item kind / project / supplier / cost, suppliers, the
 * asset register (rooms, condition, damage), QR labels, history, import/export and reports. The
 * server decides who may do what and says so in `can`; the screens only hide what would be refused.
 */

export interface MaterialsCaps { editCatalogue: boolean; keepAssets: boolean; seeCosts: boolean }
export interface Named { id: string; name: string }
export interface SupplierOption extends Named { code: string | null; isActive: boolean }
export interface LocationOption extends Named { isActive: boolean }

export const ITEM_KINDS = [
  { key: 'consumable', label: 'Consumable' },
  { key: 'asset', label: 'Asset' },
] as const;

export const ASSET_STATUSES = [
  { key: 'in_store', label: 'In store' },
  { key: 'in_use', label: 'In use' },
  { key: 'under_repair', label: 'Under repair' },
  { key: 'lost', label: 'Lost' },
  { key: 'disposed', label: 'Disposed' },
] as const;

export const ASSET_CONDITIONS = [
  { key: 'new', label: 'New' },
  { key: 'good', label: 'Good' },
  { key: 'fair', label: 'Fair' },
  { key: 'damaged', label: 'Damaged' },
  { key: 'broken', label: 'Broken' },
] as const;

const labelIn = (list: readonly { key: string; label: string }[]) => (k?: string | null) => list.find((x) => x.key === k)?.label ?? k ?? '';
export const kindLabel = labelIn(ITEM_KINDS);
export const statusLabel = labelIn(ASSET_STATUSES);
export const conditionLabel = labelIn(ASSET_CONDITIONS);

export interface CatalogueItem {
  id: string; code: string; name: string; category: string; unit: string; description: string | null;
  isActive: boolean; reorderPoint: number; itemKind: string;
  projectId: string | null; project: string | null;
  supplierId: string | null; supplier: string | null; unitCost: number | null;
  onHand: number; stockValue: number | null; low: boolean; assets: number; photos: number;
}
export interface Catalogue {
  items: CatalogueItem[]; projects: Named[]; locations: LocationOption[]; suppliers: SupplierOption[]; can: MaterialsCaps;
}

export interface Qr { target: string; dataUrl: string | null }

export interface AssetRow {
  id: string; tag: string; itemId: string; itemCode: string | null; itemName: string | null; serialNo: string | null;
  projectId: string | null; project: string | null; locationId: string | null; location: string | null; room: string | null;
  status: string; condition: string; supplierId: string | null; supplier: string | null; purchaseCost: number | null;
  purchasedAt: string | null; warrantyUntil: string | null; damageNote: string | null; damagedAt: string | null;
  disposedAt: string | null; note: string | null; createdAt: string; updatedAt: string; photos: number;
}
export interface AssetList { assets: AssetRow[]; projects: Named[]; locations: LocationOption[]; suppliers: SupplierOption[]; can: MaterialsCaps }

export interface ItemDetail {
  item: CatalogueItem & { supplier: string | null; project: string | null };
  onHand: number;
  byLocation: { locationId: string; location: string; qty: number }[];
  assets: AssetRow[];
  qr: Qr;
  can: MaterialsCaps;
}

export interface Supplier {
  id: string; code: string | null; name: string; contactName: string | null; phone: string | null; email: string | null;
  address: string | null; taxId: string | null; note: string | null; isActive: boolean; items: number; assets: number;
}

export interface HistoryRow { id: string; at: string; by: string | null; kind: 'change' | 'move'; text: string }

export interface QrLabel { kind: 'item' | 'asset'; id: string; title: string; sub: string; target: string; dataUrl: string | null }

export interface ImportLine { line: number; key: string; action: 'create' | 'update' | 'skip'; problems: string[] }
export interface ImportResult {
  dryRun: boolean; create: number; update: number; skip: number; lines: ImportLine[];
  created?: number; updated?: number; failed?: { line: number; key: string; error: string }[];
}

export interface GroupRow { key: string | null; name: string; items: number; onHand: number; stockValue: number; assets: number; assetValue: number }
export interface ReportItemRow {
  id: string; code: string; name: string; unit: string; kind: string; project: string; supplier: string; unitCost: number | null;
  onHand: number; stockValue: number; received: number; returned: number; issued: number; distributed: number;
  writtenOff: number; adjusted: number; writtenOffValue: number; assets: number; low: boolean; uncosted: boolean;
}
export interface DamageRow {
  kind: 'stock' | 'asset'; id: string; at: string; itemCode: string; itemName: string; tag: string | null; location: string;
  qty: number; unit: string; value: number | null; reason: string; by: string | null; photos: number; condition?: string;
}
export interface InventoryReport {
  range: { from: string; to: string };
  totals: {
    items: number; consumables: number; assetItems: number; onHand: number; stockValue: number; uncosted: number; low: number;
    assets: number; assetValue: number; damagedAssets: number; received: number; returned: number; issued: number;
    distributed: number; writtenOff: number; writtenOffValue: number;
  };
  items: ReportItemRow[];
  byProject: GroupRow[];
  bySupplier: GroupRow[];
  byLocation: { locationId: string | null; location: string; onHand: number; stockValue: number; assets: number }[];
  assetsByStatus: Record<string, number>;
  assetsByCondition: Record<string, number>;
  damage: DamageRow[];
}

export interface SellerMaterialsItem { itemId: string; code: string; name: string; unit: string; qty: number; value: number | null }
export interface SellerMaterialsSums { handedOut: number; delivered: number; total: number; value: number | null; agencies: number; items: SellerMaterialsItem[] }
export interface SellerMaterials {
  range: { from: string; to: string };
  sellers: (SellerMaterialsSums & { employeeId: string; name: string; team: string | null; teamId: string | null })[];
  totals: SellerMaterialsSums;
  rest: SellerMaterialsSums | null;
  costsShown: boolean;
}

const data = <T,>(p: Promise<{ data: T }>) => p.then((r) => r.data);

export const materials = {
  can: () => data(api.get<MaterialsCaps>('/inventory/materials-can')),
  catalogue: (params: { q?: string; kind?: string; projectId?: string; all?: 1 } = {}) => data(api.get<Catalogue>('/inventory/catalogue', { params })),
  item: (key: string) => data(api.get<ItemDetail>(`/inventory/catalogue/${encodeURIComponent(key)}`)),
  updateItem: (id: string, b: { itemKind?: string; projectId?: string | null; supplierId?: string | null; unitCost?: number | string | null }) =>
    data(api.patch(`/inventory/catalogue/${id}`, b)),
  itemHistory: (id: string) => data(api.get<HistoryRow[]>(`/inventory/catalogue/${id}/history`)),
  writeOff: (id: string, b: { locationId: string; qty: number; reason: string }) =>
    data(api.post<{ transactionId: string; balanceAfter: number }>(`/inventory/catalogue/${id}/write-off`, b)),

  suppliers: () => data(api.get<Supplier[]>('/inventory/suppliers')),
  createSupplier: (b: Partial<Supplier>) => data(api.post<Supplier>('/inventory/suppliers', b)),
  updateSupplier: (id: string, b: Partial<Supplier>) => data(api.patch<Supplier>(`/inventory/suppliers/${id}`, b)),

  assets: (params: { q?: string; itemId?: string; projectId?: string; locationId?: string; status?: string; condition?: string; disposed?: 1 } = {}) =>
    data(api.get<AssetList>('/inventory/assets', { params })),
  asset: (key: string) => data(api.get<{ asset: AssetRow; qr: Qr; can: MaterialsCaps }>(`/inventory/assets/${encodeURIComponent(key)}`)),
  createAsset: (b: Record<string, unknown>) => data(api.post<AssetRow>('/inventory/assets', b)),
  updateAsset: (id: string, b: Record<string, unknown>) => data(api.patch(`/inventory/assets/${id}`, b)),
  damageAsset: (id: string, b: { condition: string; reason: string; sendForRepair?: boolean }) => data(api.post(`/inventory/assets/${id}/damage`, b)),
  disposeAsset: (id: string, b: { reason: string }) => data(api.post(`/inventory/assets/${id}/dispose`, b)),
  assetHistory: (id: string) => data(api.get<HistoryRow[]>(`/inventory/assets/${id}/history`)),

  labels: (b: { itemIds?: string[]; assetIds?: string[] }) => data(api.post<QrLabel[]>('/inventory/qr-labels', b)),

  importFile: (what: 'items' | 'assets', file: File, dryRun: boolean) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return data(api.post<ImportResult>('/inventory/import', form, { params: { what, dryRun: dryRun ? 1 : 0 } }));
  },

  report: (params: { from?: string; to?: string; projectId?: string; locationId?: string }) =>
    data(api.get<InventoryReport>('/inventory/reports', { params })),
  sellerMaterials: (params: { from?: string; to?: string; employeeId?: string; teamId?: string }) =>
    data(api.get<SellerMaterials>('/inventory/seller-materials', { params })),
};

/** The export endpoint path and the file name it is saved under (`saveAuthedFile`). */
export const exportPath = '/inventory/export';
export const exportName = (what: string, format: 'xlsx' | 'csv') => `inventory-${what}.${format}`;
