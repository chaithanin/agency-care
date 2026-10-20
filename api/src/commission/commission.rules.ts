import { round2 } from '../common/money';
import { applyStacking, Displacement, displacedReason } from './promotion-stacking';
import { rentalCommissionBasis } from '../deals/deal-kind';
/**
 * Phase 3 · Commission — the arithmetic and the workflow, with no database in sight.
 *
 * The risk in this phase is arithmetic, not breakage: a promotion counted in the wrong direction
 * silently changes what a person is paid. So every figure is derived here, in one place, from
 * values that are stated rather than inferred:
 *
 *   Net Price = Sale Price − Discount − Promotion value        (owner's decision; tax is NOT deducted)
 *
 * and `promotion_value` is a BREAKDOWN, never one opaque number: each line says where it came from,
 * whether it went into the basis, and why.
 */

// ── The basis ───────────────────────────────────────────────────────────────

export const BASIS_TYPES = ['sale_price', 'net_price', 'agency_commission', 'rental_contract', 'custom'] as const;
export type BasisType = (typeof BASIS_TYPES)[number];

export const BASIS_LABEL: Record<BasisType, string> = {
  sale_price: 'Sale Price',
  net_price: 'Net Price',
  agency_commission: 'Agency Commission',
  // A2 (owner, 2026-10-08) — a rental has no sale price, so its rate is charged on the whole lease.
  rental_contract: 'Total Contract Rent',
  custom: 'Custom amount',
};

export const RECIPIENT_TYPES = ['agency', 'seller', 'closer', 'agent', 'referral'] as const;
export type RecipientType = (typeof RECIPIENT_TYPES)[number];

/** What each kind of recipient is normally calculated on — a default, never a lock. */
export const DEFAULT_BASIS: Record<RecipientType, BasisType> = {
  agency: 'net_price', // owner, 2026-09-24: agency commission is on the Net Price (was Sale Price)
  seller: 'net_price',
  closer: 'net_price',
  agent: 'agency_commission',
  referral: 'net_price',
};

/**
 * The same defaults, but a rental has no sale price and therefore no Net Price: everyone paid out of
 * the deal is paid on the total contract rent (A2, owner 2026-10-08). An `agent` is still paid out
 * of the agency's commission, which is the one basis that does not change with the kind of deal.
 */
export function defaultBasisFor(recipient: RecipientType, dealType: string | null | undefined): BasisType {
  if (String(dealType ?? '').trim() !== 'rental') return DEFAULT_BASIS[recipient];
  return recipient === 'agent' ? 'agency_commission' : 'rental_contract';
}

/**
 * Money is compared and reported to 2 decimals - per entry, then summed. Never sum then round.
 * Re-exported from the shared helper: there were three of these and they disagreed, see
 * src/common/money.ts.
 */
export { round2 };

export type DealMoney = {
  sellingPrice?: number | null;
  discount?: number | null;
  promotionValue?: number | null;
  /** A2 — set on a rental; the `rental_contract` basis is charged on monthly x months. */
  dealType?: string | null;
  rentMonthly?: number | null;
  rentMonths?: number | null;
};

/**
 * Net Price = Sale Price − Discount − Promotion value.
 *
 * `discount` is already a baht amount — `deals.service.ts` has computed `sellingPrice − discount` in
 * five places since long before this phase, so the meaning is settled and is not reinterpreted here.
 * A null `promotion_value` counts as **0**, never as "skip this deal".
 */
export function netPrice(deal: DealMoney): number {
  const sale = round2(deal.sellingPrice ?? 0);
  const discount = round2(deal.discount ?? 0);
  const promo = round2(deal.promotionValue ?? 0);
  return round2(Math.max(sale - discount - promo, 0));
}

export function salePrice(deal: DealMoney): number {
  return round2(deal.sellingPrice ?? 0);
}

/** The amount an entry's rate is applied to. `agency_commission` needs the agency entry beside it. */
export function basisAmount(
  basis: BasisType,
  ctx: { deal: DealMoney; agencyCommission?: number | null; customAmount?: number | null },
): number {
  switch (basis) {
    case 'sale_price': return salePrice(ctx.deal);
    case 'net_price': return netPrice(ctx.deal);
    case 'agency_commission': return round2(ctx.agencyCommission ?? 0);
    // A rental's whole lease. A missing term is 0, never an assumed twelve months — inventing a
    // term would invent commission. See deals/deal-kind.ts.
    case 'rental_contract': return rentalCommissionBasis(ctx.deal);
    case 'custom': return round2(ctx.customAmount ?? 0);
    default: return 0;
  }
}

/** One entry's amount: a percentage of its basis, or a fixed sum. Rounded here, and only here. */
export function entryAmount(e: { basisAmount: number; ratePct?: number | null; fixedAmount?: number | null }): number {
  if (e.fixedAmount != null) return round2(e.fixedAmount);
  return round2((round2(e.basisAmount) * (Number(e.ratePct) || 0)) / 100);
}

// ── Promotion value — a breakdown, not one number ───────────────────────────

/**
 * Promotion types and whether that kind of promotion reduces the commission basis.
 *
 * `null` means **nobody has decided yet**, not false. Treating it as false would quietly inflate
 * every basis, so a null line is EXCLUDED from the total and flagged for someone to answer once.
 * An `additional_commission` or `fixed_commission` promotion must never reduce the basis: it changes
 * the commission itself, and deducting it as well pays the same benefit out twice.
 */
export const PROMOTION_TYPE_REDUCES: Record<string, boolean | null> = {
  cash_back: true,
  cashback: true,
  // Owner, 2026-09-24: a Cash Bonus is paid to the agency on top of its commission — it is not a
  // price cut, so it never comes out of the basis.
  cash_bonus: false,
  discount: true,
  free_gift: true,
  additional_commission: false,
  fixed_commission: false,
  // Owner, 2026-09-24: these two never reduce the basis.
  marketing_support: false,
  special_unit: false,
  // Custom varies: it reduces the basis only if it lowers the net price, so it is asked each time.
  custom: null,
};

export function reducesBasisForType(promotionType?: string | null): boolean | null {
  if (!promotionType) return null;
  const hit = PROMOTION_TYPE_REDUCES[promotionType];
  return hit === undefined ? null : hit;
}

export type PromotionLine = {
  /** Where the number came from: `deal.cashback`, `deal.cash_bonus`, `agency_promotion:<id>`, `manual`. */
  source: string;
  label: string;
  amount: number;
  /** null = nobody has decided; the line is excluded and flagged. */
  reducesBasis: boolean | null;
  included: boolean;
  reason: string;
  promotionId?: string | null;
  promotionType?: string | null;
  /** Set on the promotion master — a stackable promotion is a deliberate exception to best-of. */
  stackable?: boolean | null;
  /**
   * The better offer that beat this line, or null. Promotions do not stack (A6, 2026-10-08), so when
   * two lines are the same kind of benefit only the largest counts and the loser says who won.
   */
  displacedBy?: Displacement | null;
};

export type PromotionBreakdown = {
  items: PromotionLine[];
  total: number;
  /** Lines nobody has ruled on yet — the wizard must ask before the figure can be trusted. */
  undecided: PromotionLine[];
  /** Lines a better offer displaced — shown, never silently dropped. */
  displaced: PromotionLine[];
};

/**
 * Resolve a set of candidate lines into the breakdown stored on the deal. Each line states its own
 * answer; this function only applies it and adds the sentence explaining what happened, so the
 * stored snapshot can be read by a person six months later.
 *
 * Two things can keep a line out of the total, and they are kept apart on purpose: nobody has
 * decided whether it reduces the basis (`undecided` — somebody must answer), or a better offer of
 * the same kind displaced it (`displaced` — nothing to answer, promotions do not stack). A displaced
 * line is NOT also reported as undecided: it is out of the total either way, so asking about it
 * would be a question with no consequence.
 */
export function buildPromotionBreakdown(lines: (Omit<PromotionLine, 'included' | 'reason'> & { included?: boolean; reason?: string })[]): PromotionBreakdown {
  const beaten = applyStacking(lines);
  const items: PromotionLine[] = lines.map((l) => {
    const amount = round2(l.amount ?? 0);
    const decided = l.reducesBasis;
    const displacedBy = beaten.get(l.source) ?? null;
    const included = !displacedBy && decided === true && amount > 0;
    return {
      source: l.source,
      label: l.label,
      amount,
      reducesBasis: decided ?? null,
      included,
      reason: l.reason ?? (displacedBy ? displacedReason(displacedBy) : reasonFor(decided, amount, l.promotionType ?? null)),
      promotionId: l.promotionId ?? null,
      promotionType: l.promotionType ?? null,
      stackable: l.stackable ?? null,
      displacedBy,
    };
  });
  return {
    items,
    total: round2(items.filter((i) => i.included).reduce((s, i) => s + i.amount, 0)),
    undecided: items.filter((i) => i.reducesBasis === null && i.amount > 0 && !i.displacedBy),
    displaced: items.filter((i) => !!i.displacedBy),
  };
}

function reasonFor(reduces: boolean | null | undefined, amount: number, promotionType: string | null): string {
  if (amount <= 0) return 'No amount on this line';
  if (reduces === true) return 'Money back to the customer — it reduces what they effectively pay';
  if (reduces === false) {
    if (promotionType === 'additional_commission' || promotionType === 'fixed_commission') {
      return 'Changes the commission itself — deducting it as well would pay the same benefit twice';
    }
    if (promotionType === 'cash_bonus') return 'Paid to the agency on top of its commission — not a price cut';
    return 'Does not cut the price';
  }
  return 'Nobody has decided whether this reduces the basis — excluded until someone answers';
}

/** True when the stored snapshot no longer matches the deal's own figures, so someone should look. */
export function snapshotIsStale(
  items: PromotionLine[] | null | undefined,
  deal: { cashback?: number | null; cashBonus?: number | null },
): boolean {
  if (!items?.length) return false;
  const stored = (source: string) => items.find((i) => i.source === source)?.amount ?? 0;
  // The Cash Bonus left the basis (owner, 2026-09-24) — it is its own line to the agency — so only
  // the cashback can make a saved breakdown out of date.
  return round2(deal.cashback ?? 0) !== round2(stored('deal.cashback'));
}

// ── Line kinds ──────────────────────────────────────────────────────────────

/** commission = a rate on a basis; cash_bonus = a fixed amount paid to the agency on top of it. */
export const LINE_KINDS = ['commission', 'cash_bonus'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

// ── The workflow ────────────────────────────────────────────────────────────

export const COMMISSION_STATUSES = [
  'calculated', 'pending_approval', 'approved', 'ready_for_payment', 'paid',
  'rejected', 'on_hold', 'cancelled', 'reversed',
] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];

export const STATUS_LABEL: Record<CommissionStatus, string> = {
  calculated: 'Draft', // stored key unchanged — renamed for people (owner, 2026-09-24)
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  ready_for_payment: 'Pending Payment', // stored key unchanged — renamed (owner, 2026-09-24)
  paid: 'Paid',
  rejected: 'Rejected',
  on_hold: 'On Hold',
  cancelled: 'Cancelled',
  reversed: 'Reversed',
};

/**
 * Draft (key: calculated) → Pending Approval → Approved → Pending Payment (key: ready_for_payment) → Paid, with Rejected, On Hold and
 * Cancelled beside it because real operations need them. Nothing advances on its own: the owner
 * decided (2026-09-24, OPEN_DECISIONS §1) that a person moves an entry to Pending Approval.
 */
export const TRANSITIONS: Record<CommissionStatus, CommissionStatus[]> = {
  calculated: ['pending_approval', 'on_hold', 'cancelled'],
  pending_approval: ['approved', 'rejected', 'on_hold', 'cancelled'],
  approved: ['ready_for_payment', 'on_hold', 'reversed'],
  ready_for_payment: ['paid', 'on_hold', 'reversed'],
  paid: ['reversed'],
  rejected: ['calculated', 'cancelled'],
  on_hold: ['calculated', 'pending_approval', 'approved', 'ready_for_payment', 'cancelled'],
  cancelled: [],
  reversed: [],
};

/** Statuses at or past approval — the figures are committed and must not move by themselves. */
export const COMMITTED: CommissionStatus[] = ['approved', 'ready_for_payment', 'paid', 'reversed'];

export function isCommitted(status: string): boolean {
  return COMMITTED.includes(status as CommissionStatus);
}

/** Editable means the amount can still change in place; otherwise it takes an adjustment entry. */
/**
 * Owner, 2026-09-24: the rate can be changed freely while the entry is a Draft. Once it has been
 * submitted it is locked, and any change is an adjustment (amount, reason, who, when) that goes
 * through approval itself. A rejected or held entry is taken back to Draft to be edited.
 */
export function isEditable(status: string): boolean {
  return status === 'calculated';
}

/** A sale-price change recalculates exactly these — never an approved entry. */
export function isRecalculable(status: string): boolean {
  return status === 'calculated';
}

// ── Who may do what — checked on the server against user.role ───────────────

/**
 * The sheet names Sales · Sales Manager · Finance · Admin. This app has no Finance role, so the
 * split is mapped onto the roles that exist, keeping the separation of duties the sheet draws:
 * a manager reviews and submits, an administrator approves and pays.
 */
export const REVIEW_ROLES = ['manager', 'admin', 'super_admin'];
// The owner's decision: managers and above approve and record payment. (The design sheet names a
// separate Finance role; this app has none, and UserRole must not gain values.)
export const FINANCE_ROLES = ['manager', 'admin', 'super_admin'];
export const OVERRIDE_ROLES = ['admin', 'super_admin'];

export type CommissionAction =
  | 'submit' | 'approve' | 'reject' | 'hold' | 'release' | 'ready' | 'pay' | 'cancel' | 'reverse';

export const ACTION_TARGET: Record<CommissionAction, CommissionStatus | null> = {
  submit: 'pending_approval',
  approve: 'approved',
  reject: 'rejected',
  hold: 'on_hold',
  release: null, // back to where it can go — resolved from the entry
  ready: 'ready_for_payment',
  pay: 'paid',
  cancel: 'cancelled',
  reverse: 'reversed',
};

export const ACTION_ROLES: Record<CommissionAction, string[]> = {
  submit: REVIEW_ROLES,
  approve: FINANCE_ROLES,
  reject: [...new Set([...REVIEW_ROLES, ...FINANCE_ROLES])],
  hold: REVIEW_ROLES,
  release: REVIEW_ROLES,
  ready: FINANCE_ROLES,
  pay: FINANCE_ROLES,
  cancel: REVIEW_ROLES,
  reverse: FINANCE_ROLES,
};

/** Actions that cannot be taken without a written reason — every one of them loses or moves money. */
export const REASON_REQUIRED: CommissionAction[] = ['reject', 'hold', 'cancel', 'reverse'];

export function canRole(action: CommissionAction, role: string): boolean {
  return (ACTION_ROLES[action] ?? []).includes(role);
}

/**
 * Owner, 2026-09-24: closers approve too — but only the agency's lines (commission and cash bonus)
 * and the agency salesperson's. Staff commission is worked out outside the system, so a closer is
 * never approving money of their own.
 */
export const CLOSER_ACTIONS: CommissionAction[] = ['approve', 'reject'];
export const CLOSER_RECIPIENTS = ['agency', 'agent'];

export function canRoleFor(action: CommissionAction, role: string, recipientType?: string | null): boolean {
  if (canRole(action, role)) return true;
  return role === 'closer' && CLOSER_ACTIONS.includes(action) && CLOSER_RECIPIENTS.includes(String(recipientType ?? ''));
}

/**
 * The one place a refusal is decided, so the API says the same thing wherever it is called from.
 * Returns the sentence to show, or null when the action may proceed.
 */
export function actionError(
  action: CommissionAction,
  entry: { status: string; recipientName?: string | null; recipientType?: string | null },
  ctx: { role: string; reason?: string | null },
): string | null {
  if (!ACTION_ROLES[action]) return 'That is not something that can be done to a commission entry.';
  if (!canRoleFor(action, ctx.role, entry.recipientType)) {
    if (ctx.role === 'closer' && CLOSER_ACTIONS.includes(action)) {
      return 'A closer can approve or reject only the agency and agency-salesperson lines.';
    }
    const who = ACTION_ROLES[action].includes('manager') ? 'a manager or an administrator' : 'an administrator';
    return `Only ${who} can ${action === 'pay' ? 'record a commission payment' : action} this entry.`;
  }
  if (REASON_REQUIRED.includes(action) && !String(ctx.reason ?? '').trim()) {
    return `Please give the reason — it is written to the audit log with your name.`;
  }
  const from = entry.status as CommissionStatus;
  const to = action === 'release' ? 'calculated' : ACTION_TARGET[action];
  if (!to) return 'That entry cannot move from here.';
  if (from === to) return `This entry is already ${STATUS_LABEL[to]}.`;
  if (!(TRANSITIONS[from] ?? []).includes(to)) {
    return `A ${STATUS_LABEL[from] ?? from} entry cannot become ${STATUS_LABEL[to] ?? to}.`;
  }
  return null;
}

/** Sales may look; nobody below review may change an entry, and only a Draft can be edited. */
export function editError(entry: { status: string }, role: string): string | null {
  if (!REVIEW_ROLES.includes(role) && !FINANCE_ROLES.includes(role)) {
    return 'Only a manager or an administrator can change a commission entry.';
  }
  if (!isEditable(entry.status)) {
    return `This entry is ${STATUS_LABEL[entry.status as CommissionStatus] ?? entry.status} — only a Draft can be edited. Issue an adjustment instead.`;
  }
  return null;
}

/** An adjustment corrects a locked entry. A Draft is simply edited; money that is gone is not adjusted. */
export function adjustError(entry: { status: string; isAdjustment?: boolean }, role: string): string | null {
  if (!REVIEW_ROLES.includes(role) && !FINANCE_ROLES.includes(role)) {
    return 'Only a manager or an administrator can issue a commission adjustment.';
  }
  if (entry.isAdjustment) return 'Adjust the original entry, not an adjustment.';
  if (entry.status === 'calculated') return 'This entry is still a Draft — edit it directly.';
  if (['cancelled', 'rejected', 'reversed'].includes(entry.status)) {
    return `A ${STATUS_LABEL[entry.status as CommissionStatus] ?? entry.status} entry is not owed, so it cannot be adjusted.`;
  }
  return null;
}

const ALL_ACTIONS: CommissionAction[] = ['submit', 'approve', 'reject', 'hold', 'release', 'ready', 'pay', 'cancel', 'reverse'];

/** What this person may do to this entry right now — the panel shows exactly these, and the server checks again. */
export function allowedActions(
  entry: { status: string; recipientType?: string | null },
  role: string,
): CommissionAction[] {
  return ALL_ACTIONS.filter((a) => actionError(a, entry, { role, reason: 'x' }) === null);
}

// ── Totals ──────────────────────────────────────────────────────────────────

export type EntryLike = { amount: number; status: string };

export type CommissionTotals = {
  total: number;
  approved: number;
  pending: number;
  onHold: number;
  paid: number;
  byStatus: Record<string, number>;
};

// ── The summary on the Commission page (PR 4) ──────────────────────────────

export type SummaryRow = {
  amount: number;
  status: string;
  lineKind?: string | null;
  projectName?: string | null;
  agencyId?: string | null;
  agencyName?: string | null;
  agencyType?: string | null;
  calculatedAt: Date | string;
};

export type Bucket = { key: string; label: string; amount: number; count: number };

export type CommissionSummary = {
  /** Approved (or pending payment) but not yet paid — what the company still owes. */
  outstanding: number;
  /** Cash Bonus lines, owed or paid (not cancelled / rejected / reversed). */
  cashBonus: number;
  byProject: Bucket[];
  byAgency: Bucket[];
  byAgencyType: Bucket[];
  /** Calendar months in Bangkok time, oldest first. */
  byMonth: Bucket[];
};

const NOT_OWED = ['cancelled', 'rejected', 'reversed'];
const AGENCY_TYPE_NAME: Record<string, string> = { company: 'Company', freelance: 'Freelance' };

function bucketise(rows: SummaryRow[], keyOf: (r: SummaryRow) => [string, string]): Bucket[] {
  const m = new Map<string, Bucket>();
  for (const r of rows) {
    const [key, label] = keyOf(r);
    const b = m.get(key) ?? { key, label, amount: 0, count: 0 };
    b.amount = round2(b.amount + round2(r.amount));
    b.count += 1;
    m.set(key, b);
  }
  return [...m.values()];
}

/**
 * The breakdowns shown above the Commission list. Built from exactly the rows the list shows (same
 * filters), so the tiles, the breakdowns and the table always agree. Money that is not owed
 * (cancelled / rejected / reversed) is left out, as it is from the Total tile.
 */
export function summarise(rows: SummaryRow[]): CommissionSummary {
  const owed = rows.filter((r) => !NOT_OWED.includes(r.status));
  const byAmount = (a: Bucket, b: Bucket) => b.amount - a.amount || a.label.localeCompare(b.label);
  const month = (d: Date | string) => {
    const t = new Date(d).getTime();
    return Number.isFinite(t) ? new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 7) : 'Unknown';
  };
  return {
    outstanding: round2(owed.filter((r) => r.status === 'approved' || r.status === 'ready_for_payment').reduce((s, r) => s + r.amount, 0)),
    cashBonus: round2(owed.filter((r) => r.lineKind === 'cash_bonus').reduce((s, r) => s + r.amount, 0)),
    byProject: bucketise(owed, (r) => [r.projectName || '—', r.projectName || 'No project']).sort(byAmount),
    byAgency: bucketise(owed, (r) => [r.agencyId || '—', r.agencyName || 'No agency']).sort(byAmount),
    byAgencyType: bucketise(owed, (r) => [r.agencyType || '—', AGENCY_TYPE_NAME[r.agencyType ?? ''] ?? 'Type not set']).sort(byAmount),
    byMonth: bucketise(owed, (r) => [month(r.calculatedAt), month(r.calculatedAt)]).sort((a, b) => a.key.localeCompare(b.key)),
  };
}

/**
 * The four tiles on the sheet. Cancelled and reversed entries leave the total — the money is not
 * owed — but a reversal keeps its own line so the history stays readable.
 */
export function totals(entries: EntryLike[]): CommissionTotals {
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const e of entries) {
    const amount = round2(e.amount);
    byStatus[e.status] = round2((byStatus[e.status] ?? 0) + amount);
    if (e.status !== 'cancelled' && e.status !== 'rejected' && e.status !== 'reversed') total = round2(total + amount);
  }
  return {
    total,
    approved: round2((byStatus.approved ?? 0) + (byStatus.ready_for_payment ?? 0) + (byStatus.paid ?? 0)),
    pending: round2((byStatus.calculated ?? 0) + (byStatus.pending_approval ?? 0)),
    onHold: round2(byStatus.on_hold ?? 0),
    paid: round2(byStatus.paid ?? 0),
    byStatus,
  };
}
