import { inventoryCan } from '../inventory/inventory.permissions';
import { isDayString } from '../common/day-range';
import { createdBy } from '../common/created-by';

/**
 * Marketing Material Requests - pure rules (asked for 2026-11-18: "similar style for marketing
 * material request, so we can add up here all requests for agency for monitoring").
 *
 * ── What was there ──────────────────────────────────────────────────────────
 *
 * The stock of leaflets and gifts (the media list, a ledger per location) and a log of what was
 * handed to which agency, with proof. Nothing in between: no record that an agency ASKED, of who
 * said yes, or of a request still waiting. "Request for Marketing Materials" existed only as a
 * reason for an office visit.
 *
 * ── The shape the owner chose ───────────────────────────────────────────────
 *
 *   one approval      draft -> pending -> approved -> delivered, with rejected and cancelled
 *                     beside it. Any manager approves. Advertising has four steps up to the CEO;
 *                     a box of leaflets does not need the CEO.
 *   stock goes down   on Delivered, from a location chosen then, through the ledger that already
 *                     exists - and the delivery shows in the Distribution log like any other.
 *   one page          beside Advertising Support, under "Agency Requests".
 *
 * ── Two rules that are NOT re-written here ──────────────────────────────────
 *
 * Who may move stock is `inventoryCan.postTransaction` - managers and the Agency Support
 * position. Delivering a request moves stock, so it asks that rule and no other: a second list of
 * "who may deliver" is how somebody ends up able to do it from one screen and not the other.
 *
 * Whose a request is, is `createdBy` - the same function Advertising asks.
 */

export const MATERIAL_REQUEST_ENTITY = 'material_request';

export const MATERIAL_STAGES = ['draft', 'pending', 'approved', 'rejected', 'delivered', 'cancelled'] as const;
export type MaterialStage = (typeof MATERIAL_STAGES)[number];

export const MATERIAL_STAGE_LABEL: Record<string, string> = {
  draft: 'Draft',
  pending: 'Waiting Approval',
  approved: 'Approved',
  rejected: 'Rejected',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export function isMaterialStage(v: unknown): v is MaterialStage {
  return typeof v === 'string' && (MATERIAL_STAGES as readonly string[]).includes(v);
}

/** The stages at which the request itself may still be rewritten and (re)submitted. */
const EDITABLE: readonly string[] = ['draft', 'rejected'];
/** The stages after which nothing more happens to a request. */
const CLOSED: readonly string[] = ['delivered', 'cancelled'];

export const MAX_ITEMS = 30;
export const MAX_QTY = 100_000;

export interface MaterialActor {
  userId: string;
  /** `user.role` - the permanent role. Never the active role: an admin working as sales stays an admin. */
  role?: string | null;
  /** Employee.position - Agency Support is a position, not a role. */
  position?: string | null;
  name?: string | null;
}

export const isMaterialManager = (a: MaterialActor) =>
  a.role === 'manager' || a.role === 'super_admin' || a.role === 'admin';

/** May this person hand stock out? The inventory's own rule, asked rather than copied. */
export const canFulfil = (a: MaterialActor) =>
  inventoryCan.postTransaction({ userId: a.userId, role: a.role ?? undefined, position: a.position });

/**
 * Who sees every request: management, who approve them, and whoever hands the stock out, who
 * cannot prepare an approved request they are not allowed to open. Everybody else sees their own.
 */
export const seesAllMaterialRequests = (a: MaterialActor) => isMaterialManager(a) || canFulfil(a);

export interface RequestOwnership { createdById?: string | null }

export function canSeeMaterialRequest(a: MaterialActor, req: RequestOwnership | null | undefined): boolean {
  return seesAllMaterialRequests(a) || createdBy(a.userId, req);
}

/**
 * Files on a request: whoever may see it may read them, and the same people may add to them -
 * the requester attaches the agency's letter, the person delivering attaches the signed note.
 */
export const canTouchMaterialFiles = canSeeMaterialRequest;

export type MaterialAction = 'edit' | 'submit' | 'approve' | 'reject' | 'deliver' | 'cancel';

/**
 * Why this person may not do this to this request - or null when they may.
 *
 * One function for the server's refusal and for which buttons the page shows (`allowedActions`),
 * so a button cannot be offered that the server will refuse, or hidden when it would be allowed.
 */
export function actionRefusal(
  action: MaterialAction,
  actor: MaterialActor,
  req: RequestOwnership & { stage: string },
): string | null {
  const mine = createdBy(actor.userId, req);
  const manager = isMaterialManager(actor);

  if (action === 'edit' || action === 'submit') {
    if (!EDITABLE.includes(req.stage)) {
      return action === 'edit'
        ? 'Only a draft or a rejected request can be changed'
        : 'Only a draft or a rejected request can be submitted';
    }
    if (!mine && !manager) return 'This request is not yours';
    return null;
  }
  if (action === 'approve' || action === 'reject') {
    if (!manager) return `Only a manager can ${action} a request`;
    if (req.stage !== 'pending') return `Only a request waiting for approval can be ${action === 'approve' ? 'approved' : 'rejected'}`;
    return null;
  }
  if (action === 'deliver') {
    if (!canFulfil(actor)) return 'Your role cannot hand out stock';
    if (req.stage !== 'approved') return 'Only an approved request can be delivered';
    return null;
  }
  // cancel
  if (req.stage === 'delivered') return 'A delivered request cannot be cancelled - the stock has gone out';
  if (req.stage === 'cancelled') return 'This request is already cancelled';
  if (manager) return null;
  if (!mine) return 'This request is not yours';
  // The requester may withdraw what nobody has acted on. Once it is approved somebody may be
  // packing it, and stopping that is a manager's call.
  if (req.stage === 'approved') return 'Only a manager can cancel an approved request';
  return null;
}

export function allowedActions(actor: MaterialActor, req: RequestOwnership & { stage: string }): Record<MaterialAction, boolean> {
  const can = (a: MaterialAction) => actionRefusal(a, actor, req) === null;
  return { edit: can('edit'), submit: can('submit'), approve: can('approve'), reject: can('reject'), deliver: can('deliver'), cancel: can('cancel') };
}

export const isClosedStage = (stage: string) => CLOSED.includes(stage);

// ─── what is asked for ────────────────────────────────────────────────────────

export interface CatalogueItem {
  id: string;
  code?: string | null;
  name: string;
  unit?: string | null;
  isActive?: boolean | null;
}

/** One line of a request. Name, code and unit are copied in, so a renamed item does not rewrite history. */
export interface RequestItem {
  itemId: string;
  code: string | null;
  name: string;
  unit: string | null;
  qty: number;
}

/**
 * The lines to store, from what the client sent, checked against the media list.
 *
 * The same item twice is one line with the quantities added: two lines would be two deductions
 * from one balance, which works, and two rows in the distribution log for one thing handed over,
 * which is wrong.
 */
export function cleanItems(raw: unknown, catalogue: CatalogueItem[]): { items: RequestItem[]; error: string | null } {
  const fail = (error: string) => ({ items: [] as RequestItem[], error });
  if (!Array.isArray(raw) || raw.length === 0) return fail('Add at least one item');
  const byId = new Map(catalogue.map((c) => [c.id, c]));
  const out: RequestItem[] = [];
  for (const line of raw) {
    const itemId = typeof line?.itemId === 'string' ? line.itemId.trim() : '';
    const known = byId.get(itemId);
    if (!known) return fail('Choose every item from the list');
    if (known.isActive === false) return fail(`${known.name} is no longer on the media list`);
    const qty = Number(line?.qty);
    if (!Number.isInteger(qty) || qty < 1) return fail(`Quantity for ${known.name} must be a whole number, 1 or more`);
    const existing = out.find((o) => o.itemId === itemId);
    if (existing) existing.qty += qty;
    else out.push({ itemId, code: known.code ?? null, name: known.name, unit: known.unit ?? null, qty });
  }
  const over = out.find((o) => o.qty > MAX_QTY);
  if (over) return fail(`Quantity for ${over.name} is more than ${MAX_QTY.toLocaleString('en-US')}`);
  if (out.length > MAX_ITEMS) return fail(`No more than ${MAX_ITEMS} different items in one request`);
  return { items: out, error: null };
}

/** The stored lines, read back defensively: the column is JSON and old rows are whatever they are. */
export function storedItems(v: unknown): RequestItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((l) => l && typeof l.itemId === 'string' && Number.isInteger(Number(l.qty)) && Number(l.qty) > 0)
    .map((l) => ({
      itemId: l.itemId, code: l.code ?? null, name: String(l.name ?? 'Item'), unit: l.unit ?? null, qty: Number(l.qty),
    }));
}

/** "Brochure A x100, Tote bag x20 +2 more" - what the list shows in place of a campaign name. */
export function itemsSummary(items: RequestItem[], show = 2): string {
  if (!items.length) return '';
  const head = items.slice(0, show).map((i) => `${i.name} x${i.qty}`).join(', ');
  return items.length > show ? `${head} +${items.length - show} more` : head;
}

// ─── the other fields ─────────────────────────────────────────────────────────

const text = (v: unknown, max: number): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};

export interface CleanFields {
  agencyId?: string;
  purpose?: string | null;
  deliverTo?: string | null;
  note?: string | null;
  neededBy?: Date | null;
}

/**
 * The fields a client may set, and only those: an allowlist, so `stage`, `approvals` and
 * `createdById` cannot arrive in a request body. Only keys that were sent are returned, so an
 * edit that does not mention a field leaves it alone.
 */
export function cleanFields(dto: Record<string, unknown> | null | undefined): { data: CleanFields; error: string | null } {
  const d = dto ?? {};
  const data: CleanFields = {};
  if ('agencyId' in d) {
    const id = typeof d.agencyId === 'string' ? d.agencyId.trim() : '';
    if (!id) return { data, error: 'Please choose an agency' };
    data.agencyId = id;
  }
  if ('purpose' in d) data.purpose = text(d.purpose, 200);
  if ('deliverTo' in d) data.deliverTo = text(d.deliverTo, 500);
  if ('note' in d) data.note = text(d.note, 2000);
  if ('neededBy' in d) {
    const raw = d.neededBy === null || d.neededBy === undefined ? '' : String(d.neededBy).trim();
    if (!raw) data.neededBy = null;
    else {
      // A day, not a moment: `2026-02-30` must be refused rather than stored as 2 March.
      const day = raw.slice(0, 10);
      if (!isDayString(day)) return { data, error: 'Needed-by date is not a real date' };
      data.neededBy = new Date(`${day}T00:00:00.000Z`);
    }
  }
  return { data, error: null };
}

/** MR-20261118-03. `day` is the business day as yyyy-mm-dd; `existing` is how many that day already has. */
export function materialRequestNo(day: string, existing: number): string {
  return `MR-${day.replace(/-/g, '')}-${String(existing + 1).padStart(2, '0')}`;
}

// ─── handing it over ──────────────────────────────────────────────────────────

export interface Shortage {
  itemId: string;
  name: string;
  unit: string | null;
  needed: number;
  onHand: number;
}

/**
 * What the chosen location cannot cover. ALL of it, not the first: the person delivering needs to
 * know everything that is missing before they walk to another storeroom.
 */
export function shortages(items: RequestItem[], onHand: Record<string, number>): Shortage[] {
  return items
    .map((i) => ({ itemId: i.itemId, name: i.name, unit: i.unit, needed: i.qty, onHand: Math.max(0, onHand[i.itemId] ?? 0) }))
    .filter((s) => s.onHand < s.needed);
}

export function shortageMessage(short: Shortage[], locationName: string): string {
  const lines = short.map((s) => `${s.name} needs ${s.needed}, ${s.onHand} on hand`);
  return `Not enough stock at ${locationName}: ${lines.join('; ')}`;
}

/**
 * A delivery needs proof on the request first.
 *
 * Carried over from the Distribution log, which has refused since it was built to record stock
 * leaving for an agency without a signed note or a photo. A request that could be marked
 * Delivered with nothing attached would be a way round that rule, through the front door.
 */
export function proofRefusal(fileCount: number): string | null {
  return fileCount >= 1 ? null : 'Attach the delivery proof first - a signed note or a photo, attached after the request was approved';
}

/**
 * When the request was last approved - the moment from which a file counts as delivery proof.
 *
 * The proof rule counted every file on the request. Since the new-request form invites pictures
 * (#357), the agency's letter or a photo attached when the request was CREATED satisfied it, and
 * stock could be marked delivered with no signed note at all - the bypass the rule exists to stop.
 * A file attached after approval is one attached for the handover.
 *
 * Read from the trail (the last `approve` entry). A request with no approval in its trail - none
 * should reach delivery that way - falls back to counting every file, as before.
 */
export function approvedAtOf(trail: unknown): Date | null {
  if (!Array.isArray(trail)) return null;
  for (let i = trail.length - 1; i >= 0; i--) {
    const e = trail[i] as { action?: string; at?: string } | null;
    if (e?.action === 'approve' && e.at) {
      const d = new Date(e.at);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return null;
}

/** The attachments that count as delivery proof, as a Prisma `where`. */
export function proofWhere(requestId: string, approvedAt: Date | null) {
  return { entity: MATERIAL_REQUEST_ENTITY, entityId: requestId, ...(approvedAt ? { createdAt: { gt: approvedAt } } : {}) };
}

// ─── stock that is already promised ───────────────────────────────────────────
//
// An approval is a promise of stock, and the first version did not count its promises: stock
// was checked once, at the moment of delivery, at one location. Two requests for the last box
// could both be approved, and the second agency was told yes and then handed nothing.
//
// Approval now RESERVES. Nothing is written for it - a reservation is simply "an approved
// request that has not been delivered", read back from the requests themselves - so it cannot
// drift from them: cancelling an approved request releases what it held, and delivering it
// turns the promise into the deduction, both without a second number to keep in step.
//
// It is counted across ALL locations, because the location is only chosen at delivery.

/** How much of each item is promised to approved requests that have not been delivered yet. */
export function promisedByItem(approved: { items: unknown }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of approved) for (const i of storedItems(r.items)) out[i.itemId] = (out[i.itemId] ?? 0) + i.qty;
  return out;
}

export interface FreeStockLine {
  itemId: string;
  name: string;
  unit: string | null;
  asked: number;
  /** On hand, every location together. */
  inStock: number;
  /** Promised to OTHER approved requests. */
  promised: number;
  /** What this request could still be given: in stock less what is promised, never below zero. */
  free: number;
  short: boolean;
}

/** For each line of a request: what is asked against what is still free to promise. */
export function freeStockLines(
  items: RequestItem[], inStock: Record<string, number>, promised: Record<string, number>,
): FreeStockLine[] {
  return items.map((i) => {
    const stock = Math.max(0, inStock[i.itemId] ?? 0);
    const held = Math.max(0, promised[i.itemId] ?? 0);
    const free = Math.max(0, stock - held);
    return { itemId: i.itemId, name: i.name, unit: i.unit, asked: i.qty, inStock: stock, promised: held, free, short: free < i.qty };
  });
}

/** Why a request cannot be approved yet - every short line, with the numbers that make it short. */
export function reservationMessage(lines: FreeStockLine[]): string {
  const short = lines.filter((l) => l.short).map((l) =>
    `${l.name} - ${l.asked} asked, ${l.free} free (${l.inStock} in stock${l.promised ? `, ${l.promised} promised to other approved requests` : ''})`);
  return `Not enough free stock to approve: ${short.join('; ')}`;
}

/**
 * One lock for everything that decides how much stock is free: an approval (which promises it)
 * and every move that takes stock out (which spends it). Held for one transaction only - a
 * session lock through a connection pool outlives the request that took it.
 */
export const STOCK_PROMISE_LOCK = `SELECT pg_advisory_xact_lock(hashtext('material_request_approval'))`;

/** The moves that take stock out for good, and so must leave what is promised alone. */
export const SPENDING_MOVES: readonly string[] = ['issue', 'distribution'];

/**
 * Why taking `qty` of an item out would break a promise - or null when it would not.
 *
 * `held` lists the approved requests that hold this item. A request being delivered is not among
 * them: the delivery closes it before moving any stock.
 */
export function promiseBreach(
  name: string, qty: number, inStock: number, held: { requestNo: string; qty: number }[],
): string | null {
  const promised = held.reduce((n, h) => n + h.qty, 0);
  const free = Math.max(0, inStock - promised);
  if (qty <= free) return null;
  const list = held.map((h) => h.requestNo).slice(0, 5).join(', ') + (held.length > 5 ? ` and ${held.length - 5} more` : '');
  return `Only ${free} ${name} free - ${promised} promised to approved material requests (${list}). Deliver or cancel one of those first, or receive more stock.`;
}

/** The stages at which a request is still asking, and so is shown what is free. */
export const ASKING_STAGES: readonly string[] = ['draft', 'pending', 'rejected'];

export interface TrailEntry {
  action: 'submit' | 'approve' | 'reject' | 'deliver' | 'cancel';
  byId: string;
  byName: string | null;
  at: string;
  note: string | null;
}

/** The approval trail with one more line. Never rewrites what is already there. */
export function withTrail(existing: unknown, entry: TrailEntry): TrailEntry[] {
  return [...(Array.isArray(existing) ? (existing as TrailEntry[]) : []), entry];
}
