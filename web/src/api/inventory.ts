import { api } from './client';

export interface StockLocation {
  id: string;
  name: string;
  type: string;
  project: string | null;
  isActive: boolean;
  isDefault: boolean;
  note: string | null;
}

export interface InventoryCaps {
  view: boolean;
  manageLocations: boolean;
  postTransaction: boolean;
}

export interface OverviewItem {
  id: string;
  code: string;
  name: string;
  unit: string;
  category: string;
  reorderPoint: number;
  total: number;
  atLocation: number | null;
  low: boolean;
}

export interface Overview {
  locations: StockLocation[];
  items: OverviewItem[];
  can: InventoryCaps;
}

export interface ItemStock {
  item: { id: string; code: string; name: string; unit: string; stockQty: number };
  total: number;
  byLocation: { locationId: string; locationName: string; type: string; qty: number }[];
}

export interface StockTxnRow {
  id: string;
  type: string;
  qtyDelta: number;
  balanceAfter: number;
  itemName: string;
  itemCode: string;
  locationName: string;
  refType: string | null;
  refId: string | null;
  note: string | null;
  by: string;
  at: string;
}

export const LOCATION_TYPES = [
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'showroom', label: 'Showroom' },
  { key: 'sales_office', label: 'Sales Office' },
];

export const TXN_TYPES = [
  { key: 'receive', label: 'Receive', dir: 'in' },
  { key: 'issue', label: 'Issue', dir: 'out' },
  { key: 'return', label: 'Return', dir: 'in' },
  { key: 'adjustment', label: 'Adjustment', dir: 'signed' },
];

export const inventory = {
  locations: (all = false) => api.get<StockLocation[]>('/inventory/locations', { params: all ? { all: 1 } : {} }).then((r) => r.data),
  createLocation: (b: { name: string; type: string; project?: string; note?: string }) => api.post<StockLocation>('/inventory/locations', b).then((r) => r.data),
  updateLocation: (id: string, b: Partial<{ name: string; type: string; project: string; note: string; isActive: boolean }>) => api.patch<StockLocation>(`/inventory/locations/${id}`, b).then((r) => r.data),
  overview: (params: { locationId?: string; q?: string } = {}) => api.get<Overview>('/inventory/overview', { params }).then((r) => r.data),
  itemStock: (itemId: string) => api.get<ItemStock>(`/inventory/items/${itemId}`).then((r) => r.data),
  transactions: (params: { itemId?: string; locationId?: string; type?: string } = {}) => api.get<StockTxnRow[]>('/inventory/transactions', { params }).then((r) => r.data),
  post: (b: { itemId: string; locationId: string; type: string; qty: number; note?: string }) => api.post('/inventory/transactions', b).then((r) => r.data),
  transfer: (b: { itemId: string; sourceLocationId: string; destLocationId: string; qty: number; note?: string }) => api.post('/inventory/transfer', b).then((r) => r.data),
};
