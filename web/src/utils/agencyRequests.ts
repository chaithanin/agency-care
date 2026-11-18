/**
 * Agency Requests - the one page for everything asked for on an agency's behalf. Pure, so it can
 * be tested (asked for 2026-11-18: "so we can add up here all requests for agency for monitoring").
 *
 * Two kinds of request live behind two APIs with two sets of stage names. This file is where they
 * are made into one list, and where a URL is turned into a tab and back - the two places a page
 * like this goes quietly wrong: a row that opens the wrong record, or a link that lands on the
 * wrong tab.
 */

export type RequestTab = 'all' | 'advertising' | 'materials';
export type RequestKind = 'advertising' | 'materials';

export const REQUEST_TABS: { key: RequestTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'advertising', label: 'Advertising Support' },
  { key: 'materials', label: 'Marketing Materials' },
];

export const KIND_LABEL: Record<RequestKind, string> = {
  advertising: 'Advertising',
  materials: 'Materials',
};

/**
 * Which tab a URL means.
 *
 * `/advertising/:id` and `/material-requests/:id` are the links notifications carry, and each
 * opens one request: it must land on the tab that request is on. A bare `/advertising` is the
 * menu entry and shows everything.
 */
export function tabForPath(pathname: string, search = ''): RequestTab {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/material-requests' || path.startsWith('/material-requests/')) return 'materials';
  if (path.startsWith('/advertising/')) return 'advertising';
  const asked = new URLSearchParams(search).get('tab');
  if (asked === 'advertising' || asked === 'materials') return asked;
  return 'all';
}

/** Where a tab lives. The inverse of `tabForPath` for the three tab clicks. */
export function pathForTab(tab: RequestTab): string {
  if (tab === 'materials') return '/material-requests';
  if (tab === 'advertising') return '/advertising?tab=advertising';
  return '/advertising';
}

/** Where one request opens. */
export function pathForRequest(kind: RequestKind, id: string): string {
  return kind === 'materials' ? `/material-requests/${id}` : `/advertising/${id}`;
}

/** The shared status word for a material request's stage, so its chip is coloured like every other. */
export function materialStageTone(stage: string): string {
  if (stage === 'pending') return 'pending_approval';
  if (stage === 'delivered') return 'completed';
  return stage; // draft, approved, rejected, cancelled are already the shared words
}

const ADVERTISING_DONE = ['completed', 'rejected'];
const MATERIALS_DONE = ['delivered', 'rejected', 'cancelled'];

/** Is somebody still expected to do something about this request? */
export function isOpenRequest(kind: RequestKind, stage: string): boolean {
  return !(kind === 'materials' ? MATERIALS_DONE : ADVERTISING_DONE).includes(stage);
}

export interface AdvertisingListRow {
  id: string;
  requestNo: string;
  campaignName?: string | null;
  stage: string;
  stageLabel?: string | null;
  agency?: { name: string; code?: string | null } | null;
  fileCount?: number;
  createdAt: string;
}

export interface MaterialListRow {
  id: string;
  requestNo: string;
  summary?: string | null;
  purpose?: string | null;
  neededBy?: string | null;
  stage: string;
  stageLabel?: string | null;
  agency?: { name: string; code?: string | null } | null;
  fileCount?: number;
  createdAt: string;
}

export interface AnyRequestRow {
  /** Kind and id together: the two APIs issue ids independently, so an id alone is not a key. */
  key: string;
  kind: RequestKind;
  id: string;
  requestNo: string;
  agencyName: string;
  agencyCode: string;
  /** What is being asked for: the campaign, or the items. */
  what: string;
  stage: string;
  stageLabel: string;
  fileCount: number;
  createdAt: string;
  open: boolean;
}

/** Both lists as one, newest first. */
export function mergeRequests(ads: AdvertisingListRow[], materials: MaterialListRow[]): AnyRequestRow[] {
  const rows: AnyRequestRow[] = [
    ...ads.map((r): AnyRequestRow => ({
      key: `advertising:${r.id}`, kind: 'advertising', id: r.id, requestNo: r.requestNo,
      agencyName: r.agency?.name ?? '', agencyCode: r.agency?.code ?? '',
      what: r.campaignName ?? '', stage: r.stage, stageLabel: r.stageLabel ?? r.stage,
      fileCount: r.fileCount ?? 0, createdAt: r.createdAt, open: isOpenRequest('advertising', r.stage),
    })),
    ...materials.map((r): AnyRequestRow => ({
      key: `materials:${r.id}`, kind: 'materials', id: r.id, requestNo: r.requestNo,
      agencyName: r.agency?.name ?? '', agencyCode: r.agency?.code ?? '',
      what: r.summary || r.purpose || '', stage: r.stage, stageLabel: r.stageLabel ?? r.stage,
      fileCount: r.fileCount ?? 0, createdAt: r.createdAt, open: isOpenRequest('materials', r.stage),
    })),
  ];
  // ISO timestamps sort as text. Ties broken by key so the order does not shuffle between loads.
  return rows.sort((a, b) => (a.createdAt === b.createdAt ? a.key.localeCompare(b.key) : a.createdAt < b.createdAt ? 1 : -1));
}

/** Each API returns at most this many. A list that reaches it may be missing older requests. */
export const LIST_CAP = 500;

/**
 * The line above the combined list. It counts what was LOADED, and says so when a list came back
 * full - a total quietly computed from a capped list reads as a fact about the business.
 */
export function monitorLine(rows: AnyRequestRow[], adsLoaded: number, materialsLoaded: number): string {
  const open = rows.filter((r) => r.open).length;
  const capped = adsLoaded >= LIST_CAP || materialsLoaded >= LIST_CAP;
  const base = `${rows.length} ${rows.length === 1 ? 'request' : 'requests'} · ${open} still open`;
  return capped ? `${base} · showing the newest ${LIST_CAP} of each kind` : base;
}

// ─── the material request form ────────────────────────────────────────────────

export interface FormLine { itemId: string; qty: string }

/** Why the form cannot be saved yet - or '' when it can. The server checks all of this again. */
export function materialFormProblem(f: { agencyId?: string | null; lines: FormLine[] }): string {
  if (!f.agencyId) return 'Choose the agency this request is for.';
  const lines = f.lines.filter((l) => l.itemId || l.qty);
  if (!lines.length) return 'Add at least one item.';
  for (const l of lines) {
    if (!l.itemId) return 'Choose an item on every line, or remove the empty line.';
    const n = Number(l.qty);
    if (!l.qty || !Number.isInteger(n) || n < 1) return 'Every quantity must be a whole number, 1 or more.';
  }
  return '';
}

/** The lines as the API takes them: empty rows dropped, quantities as numbers. */
export function linesToItems(lines: FormLine[]): { itemId: string; qty: number }[] {
  return lines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, qty: Number(l.qty) }));
}

/** "Brochure A (BRO-A) · 50 pcs free, 250 promised" - what the item picker shows. */
export function itemOptionLabel(it: { name: string; code?: string | null; unit?: string | null; stockQty: number; promisedQty?: number; freeQty?: number }): string {
  const free = it.freeQty ?? it.stockQty;
  const unit = it.unit ? ` ${it.unit}` : '';
  const promised = it.promisedQty ? `, ${it.promisedQty} promised` : '';
  return `${it.name}${it.code ? ` (${it.code})` : ''} · ${free}${unit} free${promised}`;
}

/**
 * Why Approve cannot be pressed yet - or '' when it can. The server refuses the same thing; this
 * says it before the click, and says what would change it.
 */
export function approvalProblem(availability: { short: boolean }[] | null | undefined): string {
  const short = (availability ?? []).filter((l) => l.short).length;
  if (!short) return '';
  return `Not enough free stock for ${short} ${short === 1 ? 'item' : 'items'}. Receive stock, lower the quantity, or deliver or cancel another approved request first.`;
}

/** Why Deliver cannot be pressed yet - or '' when it can. Mirrors the server's three checks. */
export function deliverProblem(s: { locationId: string; fileCount: number; short: number; checking: boolean }): string {
  if (s.fileCount < 1) return 'Attach the delivery proof first - a signed note or a photo, attached after the request was approved.';
  if (!s.locationId) return 'Choose the location the stock is leaving from.';
  if (s.checking) return 'Checking stock...';
  if (s.short > 0) return 'This location does not have enough stock for every item.';
  return '';
}
