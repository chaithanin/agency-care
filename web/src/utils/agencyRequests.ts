import type { AgeLevel, RequestType, StatusFilter, UnifiedKind, UnifiedRequest, Urgency } from '../api/agencyRequests';
import type { ChipColor } from './status';
import { statusColor } from './status';

/**
 * Agency Requests - the one page for everything asked for on an agency's behalf, and since
 * 2026-12-10 for the agencies waiting for approval too. Pure, so it can be tested (asked for
 * 2026-11-18: "so we can add up here all requests for agency for monitoring").
 *
 * The kinds live behind their own APIs with their own stage names. The server makes them one list
 * (api/src/agency-requests); this file is where a URL is turned into a tab and back - the place a
 * page like this goes quietly wrong: a row that opens the wrong record, or a link that lands on the
 * wrong tab - and where the list's words and colours are decided.
 */

export type RequestTab = 'all' | 'approvals' | 'team' | 'advertising' | 'materials' | 'support';
export type RequestKind = 'team' | 'advertising' | 'materials' | 'support';

/**
 * General Request Support (owner, 2026-12-05: "Add another topic data here as General request
 * support") - anything else asked for on an agency's behalf. Underneath it is a help request of
 * category `general_support`: the handlers, SLA and the page it is worked on are the help
 * requests' own, so a row opens there.
 */
export const SUPPORT_CATEGORY = 'general_support';

export const REQUEST_TABS: { key: RequestTab; label: string }[] = [
  { key: 'all', label: 'All' },
  // Agency Approvals joined this page on 2026-12-10 ("it is the same concept: put together the
  // activities, records and options"); /agency-approvals is this tab
  { key: 'approvals', label: 'Agency Approvals' },
  // "New request" on Agency Approvals (owner, 2026-12-08): asked of staff, done when each has finished theirs
  { key: 'team', label: 'Team Requests' },
  { key: 'advertising', label: 'Advertising Support' },
  { key: 'materials', label: 'Marketing Materials' },
  { key: 'support', label: 'General Request Support' },
];

export const KIND_LABEL: Record<RequestKind, string> = {
  team: 'Team request',
  advertising: 'Advertising',
  materials: 'Materials',
  support: 'General support',
};

/** Every kind the combined list shows, an agency waiting for approval among them. */
export const UNIFIED_KIND_LABEL: Record<UnifiedKind, string> = { approval: 'Agency approval', ...KIND_LABEL };

/**
 * Which tab a URL means.
 *
 * `/advertising/:id` and `/material-requests/:id` are the links notifications carry, and each
 * opens one request: it must land on the tab that request is on. A bare `/advertising` is the
 * menu entry and shows everything; `/agency-approvals`, the other menu entry, is the approvals tab.
 */
export function tabForPath(pathname: string, search = ''): RequestTab {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/agency-approvals') return 'approvals';
  if (path === '/material-requests' || path.startsWith('/material-requests/')) return 'materials';
  if (path.startsWith('/advertising/')) return 'advertising';
  const asked = new URLSearchParams(search).get('tab');
  if (asked === 'team' || asked === 'advertising' || asked === 'materials' || asked === 'support' || asked === 'approvals') return asked;
  return 'all';
}

/** Where a tab lives. The inverse of `tabForPath` for the tab clicks. */
export function pathForTab(tab: RequestTab): string {
  if (tab === 'approvals') return '/agency-approvals';
  if (tab === 'materials') return '/material-requests';
  if (tab === 'advertising') return '/advertising?tab=advertising';
  if (tab === 'support') return '/advertising?tab=support';
  if (tab === 'team') return '/advertising?tab=team';
  return '/advertising';
}

/**
 * Where one request opens. A general support request is a help request, and opens on the Help
 * Requests page - where it is accepted, worked and closed.
 */
export function pathForRequest(kind: RequestKind, id: string): string {
  // its own tab, showing that request: who is on it, and each person's task
  if (kind === 'team') return `/advertising?tab=team&request=${encodeURIComponent(id)}`;
  if (kind === 'support') return `/help-requests?id=${encodeURIComponent(id)}`;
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
const SUPPORT_DONE = ['completed', 'cancelled', 'rejected'];
const TEAM_DONE = ['done', 'cancelled'];

/** Is somebody still expected to do something about this request? */
export function isOpenRequest(kind: RequestKind, stage: string): boolean {
  const done = { team: TEAM_DONE, materials: MATERIALS_DONE, support: SUPPORT_DONE, advertising: ADVERTISING_DONE }[kind];
  return !done.includes(stage);
}

/** A help request as `GET /help-requests` lists it - the fields this page reads. */
export interface SupportListRow {
  id: string;
  requestNo: string;
  subject: string;
  status: string;
  priority: string;
  agencyId?: string | null;
  agencyName?: string | null;
  requesterId: string;
  requesterName?: string;
  acceptedById?: string | null;
  acceptedByName?: string | null;
  overdue?: boolean;
  attachments?: unknown[] | null;
  createdAt: string;
  /** Details, a type a manager added, and who to contact (2026-12-15). */
  description?: string | null;
  requestTypeId?: string | null;
  requestTypeName?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
}

const SUPPORT_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending', accepted: 'Accepted', in_progress: 'In progress', waiting: 'Waiting',
  completed: 'Completed', cancelled: 'Cancelled', rejected: 'Rejected',
};
export const supportStatusLabel = (s: string) => SUPPORT_STATUS_LABEL[s] ?? s;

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

/** The help requests list returns at most 200. */
export const SUPPORT_CAP = 200;

// ─── the combined list (owner, 2026-12-10) ──────────────────────────────────

/** Open, closed or both: closed and past requests are found the same way as open ones. */
export const STATUS_FILTERS: { key: StatusFilter; label: string; help: string }[] = [
  { key: 'open', label: 'Open', help: 'Still waiting on somebody' },
  { key: 'closed', label: 'Closed', help: 'Done, approved, delivered, rejected or cancelled' },
  { key: 'all', label: 'All', help: 'Open and closed together' },
];

export const URGENCY_LABEL: Record<Urgency, string> = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' };

/** Urgent is red, high amber; normal and low stay quiet so the two that matter stand out. */
export function urgencyColor(u: Urgency | null | undefined): ChipColor {
  if (u === 'urgent') return 'error';
  if (u === 'high') return 'warning';
  return 'default';
}

/** The age's text colour: highlighted once it is old, strongly once very old (the server decides which). */
export function ageColor(level: AgeLevel): string {
  if (level === 'very_old') return 'error.main';
  if (level === 'old') return 'warning.dark';
  return level === 'closed' ? 'text.secondary' : 'text.primary';
}

/** The stage chip's colour, in the shared status words, for any kind. */
export function stageColor(r: Pick<UnifiedRequest, 'kind' | 'stage'>): ChipColor {
  if (r.kind === 'approval') return statusColor(r.stage === 'approved' ? 'approved' : 'pending_approval');
  if (r.kind === 'materials') return statusColor(materialStageTone(r.stage));
  if (r.kind === 'support' || r.kind === 'team') return statusColor(r.stage);
  // the advertising page's own mapping: every approval step is "waiting", running is in progress
  return statusColor(['marketing', 'agency_support', 'cmo', 'ceo'].includes(r.stage) ? 'pending_approval' : r.stage === 'running' ? 'in_progress' : r.stage);
}

/**
 * Where a row of the combined list is worked on: the request through the one function every link
 * uses (`pathForRequest`); an agency waiting for approval on the approvals tab, where it is decided.
 */
export function workPathFor(r: Pick<UnifiedRequest, 'kind' | 'id'>): string {
  return r.kind === 'approval' ? pathForTab('approvals') : pathForRequest(r.kind, r.id);
}

/**
 * The line above the combined list: what was loaded, how many are old, and - when a kind came
 * back full - that older ones of it may be missing. A total quietly computed from a capped list
 * reads as a fact about the business.
 */
export function listLine(rows: Pick<UnifiedRequest, 'open' | 'ageLevel'>[], capped: UnifiedKind[] = []): string {
  const open = rows.filter((r) => r.open).length;
  const old = rows.filter((r) => r.ageLevel === 'old' || r.ageLevel === 'very_old').length;
  const parts = [`${rows.length} ${rows.length === 1 ? 'request' : 'requests'}`, `${open} still open`];
  if (old) parts.push(`${old} waiting longer than they should`);
  if (capped.length) parts.push(`showing the newest of ${capped.map((k) => UNIFIED_KIND_LABEL[k].toLowerCase()).join(', ')}`);
  return parts.join(' · ');
}

// ─── types, contact, opened (owner, 2026-12-15) ──────────────────────────────
//
// "More categories; the opened date; urgent / normal; custom types; details; the contact person
// and phone." The five kinds stay as they are; a General Request Support request may carry a type a
// manager added, and that type is what its row is called.

/** What a row is called in the Type column: its own type, else its kind. */
export function requestTypeLabel(r: Pick<UnifiedRequest, 'kind' | 'typeName'>): string {
  return r.typeName?.trim() || UNIFIED_KIND_LABEL[r.kind];
}

/** "Khun Somchai · 081 234 5678" - empty when there is neither. */
export function contactText(c: { contactName?: string | null; contactPhone?: string | null }): string {
  return [c.contactName, c.contactPhone].map((x) => (x ?? '').trim()).filter(Boolean).join(' · ');
}

/** A phone as a `tel:` link: its digits and a leading +. Null when there is no digit to call. */
export function telHref(phone: string | null | undefined): string | null {
  const raw = String(phone ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  return `tel:${raw.startsWith('+') ? '+' : ''}${digits}`;
}

/**
 * Who to contact at an agency, from its record: the main contact, else its manager, else its owner;
 * and its phone. What the request form starts from. The same rule as the server's
 * `agencyContactDefault` (api/src/agency-requests/agency-request-types.rules.ts).
 */
export function agencyContactDefault(a: { contactName?: string | null; managerName?: string | null; ownerName?: string | null; phone?: string | null } | null | undefined) {
  const pick = (...v: (string | null | undefined)[]) => v.map((x) => (x ?? '').trim()).find(Boolean) || '';
  return { name: pick(a?.contactName, a?.managerName, a?.ownerName), phone: pick(a?.phone) };
}

/**
 * The Type filter of the All list: every kind, then every type a manager added that is in use or
 * named on a row loaded. `''` is everything; `kind:x` one kind (its typed requests included);
 * `type:id` one type.
 */
export function typeFilterOptions(rows: Pick<UnifiedRequest, 'typeId' | 'typeName'>[], types: Pick<RequestType, 'id' | 'name' | 'active'>[] = []) {
  const kinds = (Object.keys(UNIFIED_KIND_LABEL) as UnifiedKind[]).map((k) => ({ value: `kind:${k}`, label: UNIFIED_KIND_LABEL[k] }));
  const named = new Map<string, string>();
  for (const t of types) if (t.active) named.set(t.id, t.name);
  for (const r of rows) if (r.typeId && r.typeName && !named.has(r.typeId)) named.set(r.typeId, r.typeName);
  const custom = [...named].map(([id, name]) => ({ value: `type:${id}`, label: name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
  return [{ value: '', label: 'All types' }, ...kinds, ...custom];
}

export function matchesTypeFilter(r: Pick<UnifiedRequest, 'kind' | 'typeId'>, filter: string): boolean {
  if (!filter) return true;
  if (filter.startsWith('kind:')) return r.kind === filter.slice(5);
  if (filter.startsWith('type:')) return r.typeId === filter.slice(5);
  return true;
}

/** The types the request form offers: the ones in use, by name. */
export const activeTypes = <T extends Pick<RequestType, 'active' | 'name'>>(types: T[]) =>
  types.filter((t) => t.active).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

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
