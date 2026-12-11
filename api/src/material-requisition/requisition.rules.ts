import { createHash } from 'crypto';
import { isDayString } from '../common/day-range';
import { fromSatang, toSatang } from './requisition.pricing';

/**
 * Marketing Materials Requisition (flow 2) — stages, who may do what, and what a request may contain.
 * Pure rules; the services only carry them out. Design: docs/materials-requisition-design.md (Booking repo), §8.
 *
 *   draft ─submit→ pending_l1 ─approve→ pending_l2 ─approve→ approved ─→ preparing ─→ ready ─→ partially_issued ─→ issued ─→ completed
 *     ▲                 │ return/reject        │ return/reject
 *     └ revision_requested ◄──────────────────┘            rejected (end)          cancelled (end)
 */

/** The audit entity every History row about a flow-2 request is written under. */
export const REQUISITION_ENTITY = 'material_requisition';

/** What the administrators' changes are filed under in the audit trail (the History drawer on the requisitions page reads these). */
export const ASSIGNMENT_ENTITY = 'material_role_assignment';
export const SETTING_ENTITY = 'material_setting';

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

/** Every word the system shows is English (owner's rule, enforced by test/i18n); the web app translates for display. */
export const STAGE_LABEL: Record<Stage, string> = {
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

// ── handing over ─────────────────────────────────────────────────────────────

export interface IssueLineInput { materialId: string; qty: number }

/**
 * What the person at the warehouse may send when handing stock over: which items, how many each. Nothing else is read.
 * Each quantity must be a whole number of at least one and no more than what is still to come out (approved − issued).
 */
export function checkIssueLines(
  body: unknown,
  lines: { itemId: string; name: string; approvedQty: number | null; issuedQty: number }[],
): { ok: true; lines: IssueLineInput[] } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!Array.isArray(b.lines) || b.lines.length === 0) return { ok: false, error: 'Say which items are being handed over' };
  if (b.lines.length > MAX_LINES) return { ok: false, error: `At most ${MAX_LINES} items in one hand-over` };
  const seen = new Set<string>();
  const out: IssueLineInput[] = [];
  for (const raw of b.lines) {
    const materialId = typeof raw?.materialId === 'string' ? raw.materialId.trim() : '';
    const line = lines.find((l) => l.itemId === materialId);
    if (!line) return { ok: false, error: 'One of the items is not part of this request' };
    if (seen.has(materialId)) return { ok: false, error: `${line.name} appears twice — combine the quantities` };
    seen.add(materialId);
    const qty = raw?.qty;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1) return { ok: false, error: `${line.name}: the quantity must be a whole number, at least 1` };
    const left = (line.approvedQty ?? 0) - line.issuedQty;
    if (qty > left) return { ok: false, error: left <= 0 ? `${line.name}: everything approved has already been handed over` : `${line.name}: only ${left} left to hand over` };
    out.push({ materialId, qty });
  }
  return { ok: true, lines: out };
}

/** Order does not matter: the same hand-over said twice hashes the same. */
export const issueFingerprint = (lines: IssueLineInput[], note: string | null): string =>
  createHash('sha256').update(JSON.stringify({ n: note, l: [...lines].sort((a, b) => (a.materialId < b.materialId ? -1 : 1)).map((l) => [l.materialId, l.qty]) })).digest('hex');

/** Why stock may not go out yet for a request that has to be paid for first, or null. */
export function paymentBlock(requestType: 'FREE' | 'PAID', paymentStatus: string, required: boolean): string | null {
  if (!required || requestType !== 'PAID') return null;
  return paymentStatus === 'PAID' ? null : 'This request has to be paid before stock is handed over — record the payment first';
}

// ── money in ─────────────────────────────────────────────────────────────────

export const PAYMENT_METHODS = ['transfer', 'cash', 'other'] as const;
/** Stages in which money may be recorded: after level 2 has fixed the amount. */
export const PAYABLE_STAGES: readonly Stage[] = ['approved', 'preparing', 'ready', 'partially_issued', 'issued', 'completed'];
/** A refund can also follow a cancellation: the money was taken and the goods never went. */
export const REFUNDABLE_STAGES: readonly Stage[] = [...PAYABLE_STAGES, 'cancelled'];

export interface PaymentInput { kind: 'payment' | 'refund'; amountSatang: number; method: string | null; reference: string | null; paidAt: Date; note: string | null; evidenceAttachmentId: string | null }

/**
 * What Finance may send when recording money. The amount is always given as a positive figure; the sign is the KIND
 * (a refund is stored as a negative row). Nothing about what the request costs is accepted: that is the request's own.
 */
export function checkPaymentInput(body: unknown, now = new Date()): { ok: true; value: PaymentInput } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (b.kind !== 'payment' && b.kind !== 'refund') return { ok: false, error: 'kind must be payment or refund' };
  const amount = typeof b.amount === 'number' || typeof b.amount === 'string' ? toSatang(b.amount) : null;
  if (amount === null || amount <= 0) return { ok: false, error: 'amount must be a positive figure with up to two decimals' };
  let method: string | null = null;
  if (b.method !== undefined && b.method !== null && b.method !== '') {
    if (!(PAYMENT_METHODS as readonly unknown[]).includes(b.method)) return { ok: false, error: `method must be one of ${PAYMENT_METHODS.join(', ')}` };
    method = b.method as string;
  }
  const short = (v: unknown, max: number, label: string): { v: string | null } | { error: string } => {
    if (v === undefined || v === null || v === '') return { v: null };
    if (typeof v !== 'string') return { error: `${label} must be text` };
    const t = v.trim();
    if (t.length > max) return { error: `${label} is too long (at most ${max} characters)` };
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) return { error: `${label} contains characters that are not allowed` };
    return { v: t || null };
  };
  const reference = short(b.reference, 100, 'Reference'); if ('error' in reference) return { ok: false, error: reference.error };
  const note = short(b.note, 500, 'Note'); if ('error' in note) return { ok: false, error: note.error };
  const evidence = short(b.evidenceAttachmentId, 100, 'Evidence'); if ('error' in evidence) return { ok: false, error: evidence.error };
  let paidAt = now;
  if (b.paidAt !== undefined && b.paidAt !== null && b.paidAt !== '') {
    const d = typeof b.paidAt === 'string' ? new Date(b.paidAt) : null;
    if (!d || Number.isNaN(d.getTime())) return { ok: false, error: 'paidAt must be a date' };
    if (d.getTime() > now.getTime() + 24 * 3600_000) return { ok: false, error: 'paidAt cannot be in the future' };
    if (d.getFullYear() < 2020) return { ok: false, error: 'paidAt is not a plausible date' };
    paidAt = d;
  }
  return { ok: true, value: { kind: b.kind, amountSatang: amount, method, reference: reference.v, paidAt, note: note.v, evidenceAttachmentId: evidence.v } };
}

/** Why this money cannot be recorded against this request, or null. All figures in satang. */
export function paymentProblem(p: { kind: 'payment' | 'refund'; amountSatang: number }, r: { requestType: 'FREE' | 'PAID'; stage: string; grandTotal: number; paidNet: number }): string | null {
  if (r.requestType !== 'PAID') return 'A free request has nothing to pay';
  if (p.kind === 'payment') {
    if (!(PAYABLE_STAGES as readonly string[]).includes(r.stage)) return 'Payment can be recorded once the request has been approved';
    if (r.paidNet + p.amountSatang > r.grandTotal) return `That is more than is owed — ${fromSatang(r.grandTotal - r.paidNet)} is still to pay`;
    return null;
  }
  if (!(REFUNDABLE_STAGES as readonly string[]).includes(r.stage)) return 'A refund can be recorded once the request has been approved';
  if (p.amountSatang > r.paidNet) return `That is more than was paid — ${fromSatang(r.paidNet)} has been received`;
  return null;
}

// ── proof of hand-over (phase P9) ────────────────────────────────────────────

/** At most this many files with one hand-over, each at most 20 MB (the Distribution log's own limits). */
export const EVIDENCE_MAX_FILES = 10;
export const EVIDENCE_MAX_BYTES = 20 * 1024 * 1024;

export interface EvidenceFile { buffer: Buffer; originalname: string; mimetype: string; size: number }

/**
 * Which files may go with a hand-over: photos and PDFs only (the same list the Distribution log has), a bounded
 * number, none empty. `required` is the administrators' setting: when it is on, a hand-over with no file is refused.
 */
export function checkEvidence(files: readonly { mimetype?: string; size?: number; originalname?: string }[], required: boolean, allowed: (mime: string | undefined) => boolean): { ok: true } | { ok: false; error: string } {
  if (files.length > EVIDENCE_MAX_FILES) return { ok: false, error: `At most ${EVIDENCE_MAX_FILES} files with one hand-over` };
  for (const f of files) {
    if (!allowed(f.mimetype)) return { ok: false, error: `${f.originalname ?? 'A file'}: only photos (JPEG, PNG, WebP, HEIC) and PDF files are accepted as proof` };
    if (!f.size || f.size <= 0) return { ok: false, error: `${f.originalname ?? 'A file'} is empty` };
    if (f.size > EVIDENCE_MAX_BYTES) return { ok: false, error: `${f.originalname ?? 'A file'} is larger than ${EVIDENCE_MAX_BYTES / 1024 / 1024} MB` };
  }
  if (required && files.length === 0) return { ok: false, error: 'Attach at least one photo or scan of the signed delivery note as proof of hand-over' };
  return { ok: true };
}

/**
 * A hand-over arrives either as JSON or, with files, as a form: there `lines` is a JSON text. Anything that
 * does not parse is left as it is, so the ordinary line check refuses it in its own words.
 */
export function issueBodyOf(body: unknown): unknown {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (typeof b.lines !== 'string') return b;
  try { return { ...b, lines: JSON.parse(b.lines) }; } catch { return { ...b, lines: undefined }; }
}
