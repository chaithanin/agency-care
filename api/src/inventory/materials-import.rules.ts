/**
 * Import and export of the materials inventory (#34, owner 2026-12-15: "import/export").
 *
 * One set of columns for both directions: what the export writes is what the import reads, so a
 * person can export, fix in Excel and import again. Pure functions - the file is read into a grid by
 * the existing spreadsheet readers (mango-commission.parse.ts) and the service writes the plan.
 *
 * Two rules the import keeps on purpose:
 *   - it never changes stock. Quantities move only through the ledger (receive, issue, transfer,
 *     adjustment), so "On hand" is written by the export and ignored by the import;
 *   - a blank cell leaves a value as it is. Clearing a value is done on the screen, where it is seen.
 */
import {
  ASSET_CONDITIONS, ASSET_CONDITION_LABEL, ASSET_STATUSES, ASSET_STATUS_LABEL, AssetCondition, AssetStatus,
  ITEM_KINDS, ItemKind, TAG_PATTERN, dayOf, moneyOf,
} from './materials-inventory.rules';

export type Grid = string[][];
export const IMPORT_KINDS = ['items', 'assets'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const isImportKind = (v: unknown): v is ImportKind => typeof v === 'string' && (IMPORT_KINDS as readonly string[]).includes(v);

/** More rows than this is a mistake (a whole database pasted in), not an inventory. */
export const MAX_IMPORT_ROWS = 2000;

export interface Column { key: string; header: string; exportOnly?: boolean; required?: boolean }

export const ITEM_COLUMNS: Column[] = [
  { key: 'code', header: 'Code', required: true },
  { key: 'name', header: 'Name' },
  { key: 'category', header: 'Category' },
  { key: 'unit', header: 'Unit' },
  { key: 'kind', header: 'Kind' },
  { key: 'project', header: 'Project' },
  { key: 'supplier', header: 'Supplier' },
  { key: 'unitCost', header: 'Unit cost' },
  { key: 'reorderPoint', header: 'Reorder point' },
  { key: 'description', header: 'Description' },
  { key: 'active', header: 'Active' },
  { key: 'onHand', header: 'On hand', exportOnly: true },
  { key: 'stockValue', header: 'Stock value', exportOnly: true },
  { key: 'assets', header: 'Registered assets', exportOnly: true },
];

export const ASSET_COLUMNS: Column[] = [
  { key: 'tag', header: 'Asset tag' },
  { key: 'itemCode', header: 'Item code' },
  { key: 'itemName', header: 'Item name', exportOnly: true },
  { key: 'serialNo', header: 'Serial number' },
  { key: 'project', header: 'Project' },
  { key: 'location', header: 'Location' },
  { key: 'room', header: 'Room / area' },
  { key: 'status', header: 'Status' },
  { key: 'condition', header: 'Condition' },
  { key: 'supplier', header: 'Supplier' },
  { key: 'purchaseCost', header: 'Purchase cost' },
  { key: 'purchasedAt', header: 'Purchase date' },
  { key: 'warrantyUntil', header: 'Warranty until' },
  { key: 'note', header: 'Note' },
  { key: 'damageNote', header: 'Last damage', exportOnly: true },
];

export const SUPPLIER_COLUMNS: Column[] = [
  { key: 'code', header: 'Code' }, { key: 'name', header: 'Name' }, { key: 'contactName', header: 'Contact name' },
  { key: 'phone', header: 'Phone' }, { key: 'email', header: 'Email' }, { key: 'address', header: 'Address' },
  { key: 'taxId', header: 'Tax ID' }, { key: 'note', header: 'Note' }, { key: 'active', header: 'Active' },
];

export const columnsOf = (kind: ImportKind) => (kind === 'items' ? ITEM_COLUMNS : ASSET_COLUMNS);

/** The POSM categories (PosmPage.tsx CATEGORIES). */
export const ITEM_CATEGORIES = ['display', 'printed', 'gift', 'general'] as const;

/** A heading or a word reduced for matching: "Unit cost (THB)" -> "unitcostthb". */
export const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

export interface SheetRow { line: number; cells: Record<string, string> }

/**
 * The rows of a sheet under its heading row. The heading row is the first of the top ten that
 * names every required column; a column is matched by its heading or its key, case and spacing
 * aside. Columns the sheet does not have are simply absent from each row (= leave as is).
 */
export function readSheet(grid: Grid, columns: Column[]): { rows: SheetRow[]; problem: string | null } {
  const wanted = columns.filter((c) => !c.exportOnly);
  const names = new Map<string, string>();
  for (const c of wanted) { names.set(norm(c.header), c.key); names.set(norm(c.key), c.key); }
  const required = wanted.filter((c) => c.required).map((c) => c.key);
  let at = -1;
  let map: (string | null)[] = [];
  for (let i = 0; i < Math.min(grid.length, 10); i++) {
    const m = (grid[i] ?? []).map((h) => names.get(norm(h)) ?? null);
    const found = new Set(m.filter(Boolean));
    if (found.size && required.every((k) => found.has(k))) { at = i; map = m; break; }
  }
  if (at < 0) {
    const need = wanted.filter((c) => c.required).map((c) => `"${c.header}"`).join(', ');
    return { rows: [], problem: `No heading row found. The first rows must hold the column names${need ? `, including ${need}` : ''}. Start from an export.` };
  }
  const rows: SheetRow[] = [];
  for (let i = at + 1; i < grid.length; i++) {
    const cells: Record<string, string> = {};
    let any = false;
    (grid[i] ?? []).forEach((v, c) => {
      const key = map[c];
      if (!key || cells[key]) return; // the first column of a name wins
      const t = String(v ?? '').trim();
      if (t) { cells[key] = t; any = true; }
    });
    if (any) rows.push({ line: i + 1, cells });
  }
  if (rows.length > MAX_IMPORT_ROWS) return { rows: [], problem: `At most ${MAX_IMPORT_ROWS} rows at a time; this sheet has ${rows.length}.` };
  return { rows, problem: null };
}

const YES = ['yes', 'y', 'true', '1', 'active'];
const NO = ['no', 'n', 'false', '0', 'inactive'];
function flagOf(v: string): boolean | null {
  const k = norm(v);
  if (YES.includes(k)) return true;
  if (NO.includes(k)) return false;
  return null;
}

/** A value matched to a vocabulary by its key or its label, case aside. */
function pick<T extends string>(v: string, keys: readonly T[], labels: Record<string, string> = {}): T | null {
  const k = norm(v);
  return keys.find((x) => norm(x) === k || norm(labels[x]) === k) ?? null;
}

interface Named { id: string; name: string }
/** Name lookups, case and spacing aside. Two records with one name are ambiguous, never guessed. */
function finder(list: (Named & { alt?: (string | null)[] })[]) {
  const by = new Map<string, string[]>();
  for (const r of list) {
    for (const n of [r.name, ...(r.alt ?? [])]) {
      const k = norm(n);
      if (!k) continue;
      by.set(k, [...new Set([...(by.get(k) ?? []), r.id])]);
    }
  }
  return (v: string): { id?: string; problem?: string } => {
    const hit = by.get(norm(v)) ?? [];
    if (hit.length === 1) return { id: hit[0] };
    return { problem: hit.length ? `"${v}" matches more than one record` : `"${v}" is not known` };
  };
}

export type Action = 'create' | 'update' | 'skip';
export interface PlannedLine<T> { line: number; key: string; action: Action; problems: string[]; data: T; id?: string }
export interface ImportPlan<T> { lines: PlannedLine<T>[]; create: number; update: number; skip: number }

function planOf<T>(lines: PlannedLine<T>[]): ImportPlan<T> {
  for (const l of lines) if (l.problems.length) l.action = 'skip';
  return {
    lines,
    create: lines.filter((l) => l.action === 'create').length,
    update: lines.filter((l) => l.action === 'update').length,
    skip: lines.filter((l) => l.action === 'skip').length,
  };
}

export interface ItemImportData {
  code: string; name?: string; category?: string; unit?: string; itemKind?: ItemKind; projectId?: string;
  supplierId?: string; unitCost?: number | null; reorderPoint?: number; description?: string; isActive?: boolean;
}

export interface ImportContext {
  projects: { id: string; name: string; nameTh?: string | null }[];
  suppliers: { id: string; name: string; code?: string | null }[];
}

export function planItemImport(
  rows: SheetRow[],
  ctx: ImportContext & { items: { id: string; code: string }[] },
): ImportPlan<ItemImportData> {
  const byCode = new Map(ctx.items.map((i) => [i.code, i.id]));
  const byCodeCi = new Map(ctx.items.map((i) => [i.code.toUpperCase(), i.id]));
  const project = finder(ctx.projects.map((p) => ({ id: p.id, name: p.name, alt: [p.nameTh ?? null] })));
  const supplier = finder(ctx.suppliers.map((s) => ({ id: s.id, name: s.name, alt: [s.code ?? null] })));
  const seen = new Set<string>();
  const lines = rows.map(({ line, cells }): PlannedLine<ItemImportData> => {
    const problems: string[] = [];
    const code = (cells.code ?? '').trim();
    const data: ItemImportData = { code };
    if (!code) problems.push('Code is empty');
    else if (code.length > 40) problems.push('Code is longer than 40 characters');
    if (code && seen.has(code.toUpperCase())) problems.push('This code is on an earlier line too');
    seen.add(code.toUpperCase());
    const id = byCode.get(code) ?? byCodeCi.get(code.toUpperCase());

    if (cells.name) { if (cells.name.length > 160) problems.push('Name is too long'); else data.name = cells.name; }
    if (!id && !data.name) problems.push('A new item needs a name');
    if (cells.category) {
      const c = pick(cells.category, ITEM_CATEGORIES);
      if (c) data.category = c; else problems.push(`Category must be one of ${ITEM_CATEGORIES.join(', ')}`);
    }
    if (cells.unit) { if (cells.unit.length > 20) problems.push('Unit is too long'); else data.unit = cells.unit; }
    if (cells.kind) {
      const k = pick(cells.kind, ITEM_KINDS);
      if (k) data.itemKind = k; else problems.push(`Kind must be one of ${ITEM_KINDS.join(', ')}`);
    }
    if (cells.project) { const p = project(cells.project); if (p.id) data.projectId = p.id; else problems.push(`Project ${p.problem}`); }
    if (cells.supplier) { const s = supplier(cells.supplier); if (s.id) data.supplierId = s.id; else problems.push(`Supplier ${s.problem} - add it on the Suppliers tab first`); }
    if (cells.unitCost) { const m = moneyOf(cells.unitCost, 'Unit cost'); if (m.ok) data.unitCost = m.value; else problems.push(m.error); }
    if (cells.reorderPoint) {
      const n = Number(cells.reorderPoint.replace(/,/g, ''));
      if (Number.isInteger(n) && n >= 0) data.reorderPoint = n; else problems.push('Reorder point must be a whole number, 0 or more');
    }
    if (cells.description) { if (cells.description.length > 500) problems.push('Description is too long'); else data.description = cells.description; }
    if (cells.active) { const f = flagOf(cells.active); if (f === null) problems.push('Active must be yes or no'); else data.isActive = f; }
    const changes = Object.keys(data).length > 1;
    return { line, key: code, action: id ? (changes ? 'update' : 'skip') : 'create', problems, data, id };
  });
  return planOf(lines);
}

export interface AssetImportData {
  tag?: string; itemId?: string; serialNo?: string; projectId?: string; locationId?: string; room?: string;
  status?: AssetStatus; condition?: AssetCondition; supplierId?: string; purchaseCost?: number | null;
  purchasedAt?: Date | null; warrantyUntil?: Date | null; note?: string;
}

export function planAssetImport(
  rows: SheetRow[],
  ctx: ImportContext & {
    items: { id: string; code: string; itemKind: string }[];
    assets: { id: string; tag: string; itemId: string; status: string }[];
    locations: { id: string; name: string }[];
  },
): ImportPlan<AssetImportData> {
  const itemByCode = new Map(ctx.items.map((i) => [i.code.toUpperCase(), i]));
  const assetByTag = new Map(ctx.assets.map((a) => [a.tag.toUpperCase(), a]));
  const project = finder(ctx.projects.map((p) => ({ id: p.id, name: p.name, alt: [p.nameTh ?? null] })));
  const supplier = finder(ctx.suppliers.map((s) => ({ id: s.id, name: s.name, alt: [s.code ?? null] })));
  const location = finder(ctx.locations);
  const seen = new Set<string>();
  const lines = rows.map(({ line, cells }): PlannedLine<AssetImportData> => {
    const problems: string[] = [];
    const data: AssetImportData = {};
    const tag = (cells.tag ?? '').trim();
    const existing = tag ? assetByTag.get(tag.toUpperCase()) : undefined;
    if (tag) {
      if (!TAG_PATTERN.test(tag)) problems.push('Asset tag: letters, digits, dot, dash or underscore, at most 40');
      if (seen.has(tag.toUpperCase())) problems.push('This asset tag is on an earlier line too');
      seen.add(tag.toUpperCase());
      data.tag = tag;
    }
    const item = cells.itemCode ? itemByCode.get(cells.itemCode.trim().toUpperCase()) : undefined;
    if (cells.itemCode && !item) problems.push(`Item code "${cells.itemCode}" is not in the media list`);
    if (existing) {
      if (existing.status === 'disposed') problems.push('This asset was disposed of; it is kept as a record and not changed');
      if (item && item.id !== existing.itemId) problems.push('The item of an asset cannot be changed');
    } else {
      if (!cells.itemCode) problems.push('A new asset needs its item code');
      if (item && item.itemKind !== 'asset') problems.push(`Item ${cells.itemCode} is a consumable; set its Kind to asset first`);
      if (item) data.itemId = item.id;
    }
    if (cells.serialNo) data.serialNo = cells.serialNo.slice(0, 80);
    if (cells.room) data.room = cells.room.slice(0, 120);
    if (cells.note) data.note = cells.note.slice(0, 1000);
    if (cells.project) { const p = project(cells.project); if (p.id) data.projectId = p.id; else problems.push(`Project ${p.problem}`); }
    if (cells.location) { const l = location(cells.location); if (l.id) data.locationId = l.id; else problems.push(`Location ${l.problem}`); }
    if (cells.supplier) { const s = supplier(cells.supplier); if (s.id) data.supplierId = s.id; else problems.push(`Supplier ${s.problem} - add it on the Suppliers tab first`); }
    if (cells.status) {
      const s = pick(cells.status, ASSET_STATUSES, ASSET_STATUS_LABEL);
      if (!s) problems.push(`Status must be one of ${ASSET_STATUSES.join(', ')}`);
      else if (s === 'disposed') problems.push('Dispose of an asset on the screen, where the reason is asked');
      else data.status = s;
    }
    if (cells.condition) {
      const c = pick(cells.condition, ASSET_CONDITIONS, ASSET_CONDITION_LABEL);
      if (c) data.condition = c; else problems.push(`Condition must be one of ${ASSET_CONDITIONS.join(', ')}`);
    }
    if (cells.purchaseCost) { const m = moneyOf(cells.purchaseCost, 'Purchase cost'); if (m.ok) data.purchaseCost = m.value; else problems.push(m.error); }
    for (const [k, what] of [['purchasedAt', 'Purchase date'], ['warrantyUntil', 'Warranty until']] as const) {
      if (!cells[k]) continue;
      const d = dayOf(cells[k], what);
      if (d.ok) data[k] = d.value; else problems.push(d.error);
    }
    const changes = Object.keys(data).filter((k) => k !== 'tag').length > 0;
    return {
      line, key: tag || cells.itemCode || '', problems, data,
      action: existing ? (changes ? 'update' : 'skip') : 'create',
      id: existing?.id,
    };
  });
  return planOf(lines);
}

/** Is this buffer an .xlsx (a zip)? Anything else is read as CSV text. */
export const isXlsxBuffer = (buf: Buffer) => buf.length > 3 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
