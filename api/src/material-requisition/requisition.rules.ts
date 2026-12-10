import { createHash } from 'crypto';
import { isDayString } from '../common/day-range';

/**
 * Marketing Materials Requisition (flow 2) — stages, who may do what, and what a request may contain.
 * Pure rules; the services only carry them out. Design: docs/materials-requisition-design.md (Booking repo), §8.
 *
 *   draft ─submit→ pending_l1 ─approve→ pending_l2 ─approve→ approved ─→ preparing ─→ ready ─→ partially_issued ─→ issued ─→ completed
 *     ▲                 │ return/reject        │ return/reject
 *     └ revision_requested ◄──────────────────┘            rejected (end)          cancelled (end)
 */

export const STAGES = [
  'draft', 'pending_l1', 'pending_l2', 'revision_requested', 'approved', 'preparing', 'ready',
  'partially_issued', 'issued', 'completed', 'rejected', 'cancelled',
] as const;
export type Stage = (typeof STAGES)[number];

export const isStage = (v: unknown): v is Stage => typeof v === 'string' && (STAGES as readonly string[]).includes(v);

/** Stages in which stock is promised to the request (approved − issued, per line). */
export const RESERVING_STAGES: readonly Stage[] = ['approved', 'preparing', 'ready', 'partially_issued'];
/** Stages that nothing more happens to. */
export const CLOSED_STAGES: readonly Stage[] = ['completed', 'rejected', 'cancelled'];
/** The agency may rewrite the request in these. */
export const EDITABLE_STAGES: readonly Stage[] = ['draft', 'revision_requested'];
/** Stock can be handed out in these. */
export const ISSUABLE_STAGES: readonly Stage[] = ['approved', 'preparing', 'ready', 'partially_issued'];

export const STAGE_LABEL_TH: Record<Stage, string> = {
  draft: 'ฉบับร่าง',
  pending_l1: 'รออนุมัติ (ผู้ดูแลเอเจนซี่)',
  pending_l2: 'รออนุมัติ (การตลาด)',
  revision_requested: 'ถูกส่งกลับ — กรุณาแก้ไข',
  approved: 'อนุมัติแล้ว',
  preparing: 'กำลังเตรียมของ',
  ready: 'พร้อมรับ/พร้อมจัดส่ง',
  partially_issued: 'ส่งมอบบางส่วน',
  issued: 'ส่งมอบแล้ว — รอยืนยันรับ',
  completed: 'เสร็จสิ้น',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
};

export const STAGE_LABEL_EN: Record<Stage, string> = {
  draft: 'Draft', pending_l1: 'Waiting for agency manager', pending_l2: 'Waiting for marketing', revision_requested: 'Sent back for changes',
  approved: 'Approved', preparing: 'Preparing', ready: 'Ready', partially_issued: 'Partly handed over', issued: 'Handed over — confirm receipt',
  completed: 'Completed', rejected: 'Rejected', cancelled: 'Cancelled',
};

export type Action =
  | 'edit' | 'submit' | 'cancel' | 'copy' | 'receive'
  | 'approve' | 'reject' | 'return'
  | 'prepare' | 'ready' | 'issue';

/** Where each action may start. `approve`/`reject`/`return` also say which level in `approvalLevelAt`. */
const FROM: Record<Action, readonly Stage[]> = {
  edit: EDITABLE_STAGES,
  submit: EDITABLE_STAGES,
  cancel: ['draft', 'pending_l1', 'pending_l2', 'revision_requested', 'approved'],
  copy: ['rejected'],
  receive: ['issued'],
  approve: ['pending_l1', 'pending_l2'],
  reject: ['pending_l1', 'pending_l2'],
  return: ['pending_l1', 'pending_l2'],
  prepare: ['approved'],
  ready: ['approved', 'preparing'],
  issue: ISSUABLE_STAGES,
};

export const canDo = (action: Action, stage: string): boolean => isStage(stage) && FROM[action].includes(stage);

export const approvalLevelAt = (stage: string): 1 | 2 | null => (stage === 'pending_l1' ? 1 : stage === 'pending_l2' ? 2 : null);

/** The stage a request is in after the action (issue is decided by what was handed over, see `stageAfterIssue`). */
export function stageAfter(action: Exclude<Action, 'issue' | 'edit' | 'copy'>, stage: Stage): Stage {
  switch (action) {
    case 'submit': return 'pending_l1';
    case 'cancel': return 'cancelled';
    case 'receive': return 'completed';
    case 'reject': return 'rejected';
    case 'return': return 'revision_requested';
    case 'approve': return stage === 'pending_l1' ? 'pending_l2' : 'approved';
    case 'prepare': return 'preparing';
    case 'ready': return 'ready';
  }
}

/** After a hand-over: all of every line is out → issued, otherwise still open and partly handed over. */
export function stageAfterIssue(lines: { approvedQty: number; issuedQty: number }[]): Stage {
  return lines.length > 0 && lines.every((l) => l.issuedQty >= l.approvedQty) ? 'issued' : 'partially_issued';
}

/** What the agency's own screen may offer, from the stage alone. */
export function agencyActions(stage: string): Action[] {
  return (['edit', 'submit', 'cancel', 'copy', 'receive'] as Action[]).filter((a) => canDo(a, stage));
}

// ── what a request may contain ───────────────────────────────────────────────

export const MAX_LINES = 30;
export const MAX_QTY_PER_LINE = 100_000;
export const FULFILMENT_METHODS = ['PICKUP', 'DELIVERY'] as const;
export type FulfilmentMethod = (typeof FULFILMENT_METHODS)[number];
export const MAX_TEXT = { purpose: 500, note: 1000, address: 500 } as const;

export interface PortalDraftInput {
  projectCode: string;
  fulfilmentMethod: FulfilmentMethod | null;
  deliveryAddress: string | null;
  neededBy: string | null;
  purpose: string | null;
  note: string | null;
  lines: { materialId: string; qty: number }[];
}

export type DraftCheck = { ok: true; value: PortalDraftInput } | { ok: false; error: string };

const text = (v: unknown, max: number, label: string): { v: string | null } | { error: string } => {
  if (v === undefined || v === null) return { v: null };
  if (typeof v !== 'string') return { error: `${label} must be text` };
  const t = v.trim();
  if (t.length > max) return { error: `${label} is too long (at most ${max} characters)` };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) return { error: `${label} contains characters that are not allowed` };
  return { v: t || null };
};

/**
 * What the agency's screen may send. Only these fields are read — an `agencyId`, a price, a total or a
 * stage in the body is ignored, because none of them is the agency's to say.
 */
export function checkPortalDraft(body: unknown): DraftCheck {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const projectCode = typeof b.projectCode === 'string' ? b.projectCode.trim() : '';
  if (!projectCode) return { ok: false, error: 'Please choose a project' };
  if (projectCode.length > 64) return { ok: false, error: 'projectCode is too long' };

  let fulfilmentMethod: FulfilmentMethod | null = null;
  if (b.fulfilmentMethod !== undefined && b.fulfilmentMethod !== null && b.fulfilmentMethod !== '') {
    if (!(FULFILMENT_METHODS as readonly unknown[]).includes(b.fulfilmentMethod)) return { ok: false, error: 'fulfilmentMethod must be PICKUP or DELIVERY' };
    fulfilmentMethod = b.fulfilmentMethod as FulfilmentMethod;
  }
  const addr = text(b.deliveryAddress, MAX_TEXT.address, 'Delivery address');
  if ('error' in addr) return { ok: false, error: addr.error };
  if (fulfilmentMethod === 'DELIVERY' && !addr.v) return { ok: false, error: 'A delivery address is required for delivery' };

  let neededBy: string | null = null;
  if (b.neededBy !== undefined && b.neededBy !== null && b.neededBy !== '') {
    if (typeof b.neededBy !== 'string' || !isDayString(b.neededBy)) return { ok: false, error: 'neededBy must be a date (YYYY-MM-DD)' };
    neededBy = b.neededBy;
  }
  const purpose = text(b.purpose, MAX_TEXT.purpose, 'Purpose');
  if ('error' in purpose) return { ok: false, error: purpose.error };
  const note = text(b.note, MAX_TEXT.note, 'Note');
  if ('error' in note) return { ok: false, error: note.error };

  if (!Array.isArray(b.items) || b.items.length === 0) return { ok: false, error: 'Add at least one item' };
  if (b.items.length > MAX_LINES) return { ok: false, error: `A request can hold at most ${MAX_LINES} items` };
  const seen = new Set<string>();
  const lines: PortalDraftInput['lines'] = [];
  for (const raw of b.items) {
    const materialId = typeof raw?.materialId === 'string' ? raw.materialId.trim() : '';
    const qty = raw?.qty;
    if (!materialId) return { ok: false, error: 'Each item needs a materialId' };
    if (seen.has(materialId)) return { ok: false, error: 'The same item appears twice — combine the quantities' };
    seen.add(materialId);
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) return { ok: false, error: 'Quantity must be a whole number, at least 1' };
    if (qty > MAX_QTY_PER_LINE) return { ok: false, error: `Quantity is more than ${MAX_QTY_PER_LINE.toLocaleString('en-US')}` };
    lines.push({ materialId, qty });
  }
  return { ok: true, value: { projectCode, fulfilmentMethod, deliveryAddress: addr.v, neededBy, purpose: purpose.v, note: note.v, lines } };
}

/** A line against the catalogue row it names, at the moment of sending. Returns the first thing wrong, or null. */
export function lineProblem(
  item: { name: string; isActive: boolean; agencyVisible: boolean; pricingType: 'FREE' | 'PAID'; unitPrice: number | null; maxPerRequest: number | null },
  qty: number,
): string | null {
  if (!item.isActive || !item.agencyVisible) return `${item.name} is not available to request`;
  if (item.pricingType === 'PAID' && (item.unitPrice === null || item.unitPrice <= 0)) return `${item.name} has no price yet — it cannot be requested`;
  if (item.maxPerRequest !== null && qty > item.maxPerRequest) return `${item.name}: at most ${item.maxPerRequest} per request`;
  return null;
}

/** One request holds one kind of item: all Free, or all Paid (owner's answer to the design's 13.1: confirm). */
export function requestTypeOf(pricingTypes: ('FREE' | 'PAID')[]): { ok: true; type: 'FREE' | 'PAID' } | { ok: false; error: string } {
  const kinds = new Set(pricingTypes);
  if (kinds.size === 0) return { ok: false, error: 'Add at least one item' };
  if (kinds.size > 1) return { ok: false, error: 'Free and paid items must be requested separately' };
  return { ok: true, type: [...kinds][0] };
}

// ── what the agency may see of stock ─────────────────────────────────────────

export type Availability = 'available' | 'low' | 'out';

/** `free` = on hand minus what is promised. The agency sees only this word, never the number. */
export function availabilityOf(free: number, lowThreshold: number | null): Availability {
  if (free <= 0) return 'out';
  if (lowThreshold !== null && lowThreshold > 0 && free <= lowThreshold) return 'low';
  return 'available';
}

// ── idempotency ──────────────────────────────────────────────────────────────

/** The key must be something a client generated: not empty, not huge, no spaces. */
export function checkIdempotencyKey(v: unknown): { ok: true; key: string } | { ok: false; error: string } {
  if (typeof v !== 'string' || !v.trim()) return { ok: false, error: 'Idempotency-Key header is required' };
  const key = v.trim();
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) return { ok: false, error: 'Idempotency-Key must be 8–100 characters: letters, digits and . _ : -' };
  return { ok: true, key };
}

/** The same request, said twice, must hash the same: order of items and surrounding space do not matter. */
export function draftFingerprint(d: PortalDraftInput): string {
  const canon = {
    p: d.projectCode.trim().toLowerCase(), f: d.fulfilmentMethod, a: d.deliveryAddress, n: d.neededBy, u: d.purpose, o: d.note,
    l: [...d.lines].sort((x, y) => (x.materialId < y.materialId ? -1 : 1)).map((l) => [l.materialId, l.qty]),
  };
  return createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

// ── separation of duties ─────────────────────────────────────────────────────

export interface ApprovalContext {
  level: 1 | 2;
  requesterUserId: string | null;
  approverUserId: string;
  /** who approved level 1 in THIS round, if anyone */
  level1ApproverThisRound: string | null;
}

/** Why this person may not decide this request, or null. */
export function separationProblem(c: ApprovalContext): string | null {
  if (c.requesterUserId && c.approverUserId === c.requesterUserId) return 'You cannot approve a request you made';
  if (c.level === 2 && c.level1ApproverThisRound && c.approverUserId === c.level1ApproverThisRound) {
    return 'Level 2 must be approved by someone other than the level 1 approver of the same round';
  }
  return null;
}
