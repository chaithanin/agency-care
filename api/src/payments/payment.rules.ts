import { round2 } from '../common/money';
/**
 * Phase 2 · Financial — the rules, with no database and no framework in sight.
 *
 * Two of them decide everything else:
 *   1. What a row has been paid is the SUM OF ITS TRANSACTIONS. No total is ever stored or updated.
 *   2. A row's status is COMPUTED from that sum, its amount and its due date. It is never a column
 *      someone can set, so it cannot drift away from the money.
 *
 * Everything here is pure, which is why it can be tested without a database.
 */

export const SCHEDULE_KINDS = [
  'booking', 'contract', 'deposit', 'down_payment', 'installment', 'transfer', 'other',
] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

/** The statuses the Payment sheet shows. `future` is "further out than upcoming", not a state. */
export const SCHEDULE_STATUSES = [
  'paid', 'partial', 'overdue', 'pending', 'upcoming', 'future', 'cancelled', 'refunded',
] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

/** Unpaid and due within a week needs attention now; within two months is merely upcoming. */
export const PENDING_WITHIN_DAYS = 7;
export const UPCOMING_WITHIN_DAYS = 60;

export const TX_KINDS = ['payment', 'reversal'] as const;
export type TxKind = (typeof TX_KINDS)[number];

export type TxLike = { kind: string; amount: number };
export type ScheduleLike = {
  amount: number;
  dueDate?: Date | string | null;
  cancelledAt?: Date | string | null;
  transactions?: TxLike[];
};

/**
 * Money is compared and reported to 2 decimals - never trust a raw float sum.
 * Re-exported from the shared helper; this copy turned a missing value into NaN.
 */
export { round2 };

/** Date-only, in UTC, so a schedule due "30 Sep" is the same day everywhere. */
export function dayStart(d: Date | string): Date {
  const x = new Date(d);
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
}

/**
 * Today in Bangkok, as a date. The container runs in UTC, so at 06:00 local it is still yesterday
 * there — which would make a payment dated today look like a payment dated in the future.
 */
export function bangkokToday(now: Date = new Date()): Date {
  return dayStart(new Date(now.getTime() + 7 * 3600 * 1000));
}

export function daysBetween(from: Date | string, to: Date | string): number {
  return Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / 86400000);
}

export function addDays(d: Date | string, days: number): Date {
  const x = dayStart(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

/** Month arithmetic that never rolls over: 31 Jan + 1 month is 28/29 Feb, not 2/3 Mar. */
export function addMonths(d: Date | string, months: number): Date {
  const x = dayStart(d);
  const day = x.getUTCDate();
  const first = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return first;
}

/** A payment counts positive, a reversal negative — the net is what the customer has actually paid. */
export function netPaid(txs: TxLike[] = []): number {
  return round2(txs.reduce((s, t) => s + (t.kind === 'reversal' ? -Math.abs(t.amount) : Math.abs(t.amount)), 0));
}

/** What was received before any reversal — used to tell "never paid" from "paid then refunded". */
export function grossPaid(txs: TxLike[] = []): number {
  return round2(txs.filter((t) => t.kind !== 'reversal').reduce((s, t) => s + Math.abs(t.amount), 0));
}

export function scheduleStatus(row: ScheduleLike, today: Date = new Date()): ScheduleStatus {
  if (row.cancelledAt) return 'cancelled';
  const txs = row.transactions ?? [];
  const paid = netPaid(txs);
  const due = round2(row.amount);
  if (due > 0 && paid >= due) return 'paid';
  // money came in and then went back out — the row is owed again, but say so plainly
  if (paid <= 0 && grossPaid(txs) > 0) return 'refunded';
  const dueDate = row.dueDate ? dayStart(row.dueDate) : null;
  if (dueDate && daysBetween(today, dueDate) < 0) return 'overdue';
  if (paid > 0) return 'partial';
  if (!dueDate) return 'pending';
  const inDays = daysBetween(today, dueDate);
  if (inDays <= PENDING_WITHIN_DAYS) return 'pending';
  if (inDays <= UPCOMING_WITHIN_DAYS) return 'upcoming';
  return 'future';
}

export type Summary = {
  total: number;
  paid: number;
  outstanding: number;
  overdue: number;
  paidPct: number;
};

/** The four tiles on the Payment sheet. A cancelled row is money nobody owes — it leaves the total. */
export function summarise(rows: ScheduleLike[], today: Date = new Date()): Summary {
  let total = 0;
  let paid = 0;
  let overdue = 0;
  for (const row of rows) {
    const rowPaid = netPaid(row.transactions ?? []);
    if (row.cancelledAt) {
      // a cancelled row owes nothing, but money still sitting against it is money the company holds
      paid += Math.max(rowPaid, 0);
      continue;
    }
    total += row.amount;
    paid += rowPaid;
    if (scheduleStatus(row, today) === 'overdue') overdue += Math.max(row.amount - rowPaid, 0);
  }
  total = round2(total);
  paid = round2(paid);
  return {
    total,
    paid,
    outstanding: round2(Math.max(total - paid, 0)),
    overdue: round2(overdue),
    paidPct: total > 0 ? round2((paid / total) * 100) : 0,
  };
}

/** A deal's payment state in one word: its rows' statuses with `none` for a deal with no rows. */
export type DealPaymentStatus = ScheduleStatus | 'none';

/**
 * One word for the whole deal, derived from its rows and their summary - never stored. The deal's
 * payment tab, the Payments page and the Sold tab's sales report all say it with this.
 */
export function dealPaymentStatusOf(
  schedule: { status: ScheduleStatus }[],
  summary: { total: number; paid: number; outstanding: number; overdue: number },
): DealPaymentStatus {
  const live = schedule.filter((r) => r.status !== 'cancelled');
  if (!live.length) return 'none';
  if (live.every((r) => r.status === 'refunded')) return 'refunded';
  if (summary.total > 0 && summary.outstanding === 0) return 'paid';
  if (summary.overdue > 0) return 'overdue';
  if (summary.paid > 0) return 'partial';
  return 'pending';
}

export type PaymentAttempt = {
  amount: number;
  paidAt: Date;
  dueAmount: number;
  paidToDate: number;
  cancelled?: boolean;
  today?: Date;
  allowOverpayment?: boolean;
};

/**
 * The four server-side checks the Payment sheet asks for, in the order a person would read them.
 * Returns the sentence to show, or null when the payment may be saved. The UI hides what it can,
 * but the refusal lives here so the API is safe on its own.
 */
export function paymentError(a: PaymentAttempt): string | null {
  const today = a.today ?? new Date();
  if (a.cancelled) return 'This payment item was cancelled — it cannot take a payment.';
  if (!Number.isFinite(a.amount) || round2(a.amount) <= 0) return 'The payment must be greater than zero.';
  if (!(a.paidAt instanceof Date) || Number.isNaN(a.paidAt.getTime())) return 'Please give the payment date.';
  if (daysBetween(today, a.paidAt) > 0) return 'The payment date cannot be in the future.';
  const after = round2(a.paidToDate + a.amount);
  if (!a.allowOverpayment && after > round2(a.dueAmount)) {
    const left = round2(Math.max(a.dueAmount - a.paidToDate, 0));
    return `This is more than the amount due. ${fmtMoney(left)} is outstanding on this item.`;
  }
  return null;
}

export function reversalError(tx: { kind: string; amount: number } | null, reason?: string | null): string | null {
  if (!tx) return 'That payment no longer exists.';
  if (tx.kind === 'reversal') return 'A reversal cannot itself be reversed.';
  if (!String(reason ?? '').trim()) return 'Please give the reason for the reversal.';
  return null;
}

export function fmtMoney(n: number): string {
  return `${round2(n).toLocaleString('en-GB', { maximumFractionDigits: 2 })} THB`;
}

// ── Plan master to the rows on one deal ─────────────────────────────────────

export type AmountType = 'fixed' | 'percent' | 'remaining';
export type DueBasis = 'anchor' | 'fixed_date';

export type PlanItem = {
  seq: number;
  label: string;
  kind: string;
  amountType: AmountType;
  amount?: number | null;
  percent?: number | null;
  dueBasis?: DueBasis | null;
  dueOffsetDays?: number | null;
  dueOffsetMonths?: number | null;
  dueDate?: Date | string | null;
  repeat?: number | null;
  repeatEveryMonths?: number | null;
  note?: string | null;
};

export type BuiltRow = {
  seq: number;
  label: string;
  kind: string;
  amount: number;
  dueDate: Date | null;
  note: string | null;
};

/**
 * Expand a plan into the rows of one deal. This runs ONCE, when the plan is attached: those rows and
 * the snapshot beside them are the plan as it stood that day. Editing the master afterwards cannot
 * reach back into a deal — that is the whole reason the snapshot exists.
 *
 * `remaining` takes whatever the fixed and percentage lines have not claimed, which is how a
 * transfer balance is expressed without anyone doing the subtraction by hand.
 */
export function buildSchedule(
  items: PlanItem[],
  ctx: { anchorDate?: Date | string | null; contractValue: number },
): BuiltRow[] {
  const anchor = ctx.anchorDate ? dayStart(ctx.anchorDate) : null;
  const value = round2(ctx.contractValue || 0);
  const ordered = [...items].sort((a, b) => a.seq - b.seq);

  // first pass: everything except `remaining`, so we know what is left for it
  const claimed = ordered.reduce((sum, it) => {
    if (it.amountType === 'remaining') return sum;
    const each = it.amountType === 'percent' ? (value * (it.percent ?? 0)) / 100 : (it.amount ?? 0);
    return sum + each * Math.max(it.repeat ?? 1, 1);
  }, 0);
  const remaining = round2(Math.max(value - claimed, 0));

  const rows: BuiltRow[] = [];
  for (const it of ordered) {
    const times = Math.max(it.repeat ?? 1, 1);
    const every = Math.max(it.repeatEveryMonths ?? 1, 1);
    const each =
      it.amountType === 'percent' ? round2((value * (it.percent ?? 0)) / 100)
      : it.amountType === 'remaining' ? round2(remaining / times)
      : round2(it.amount ?? 0);
    for (let i = 0; i < times; i++) {
      rows.push({
        seq: rows.length + 1,
        label: times > 1 ? `${it.label} #${i + 1}` : it.label,
        kind: it.kind,
        amount: each,
        dueDate: dueDateFor(it, anchor, i * every),
        note: it.note ?? null,
      });
    }
  }
  return rows;
}

function dueDateFor(it: PlanItem, anchor: Date | null, extraMonths: number): Date | null {
  if (it.dueBasis === 'fixed_date') return it.dueDate ? addMonths(it.dueDate, extraMonths) : null;
  if (!anchor) return null;
  const base = addMonths(anchor, (it.dueOffsetMonths ?? 0) + extraMonths);
  return addDays(base, it.dueOffsetDays ?? 0);
}

// ── Reminders ───────────────────────────────────────────────────────────────

/** 7 days before, 3 days before, on the day, and one day late — the four the sheet asks for. */
export const REMINDER_KINDS = ['t7', 't3', 'due', 'overdue1'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const REMINDER_OFFSET_DAYS: Record<ReminderKind, number> = {
  t7: -7,
  t3: -3,
  due: 0,
  overdue1: 1,
};

export const REMINDER_LABEL: Record<ReminderKind, string> = {
  t7: 'due in 7 days',
  t3: 'due in 3 days',
  due: 'due today',
  overdue1: 'overdue',
};

/** The dates the four reminders for one row fall on. Uniqueness is the database's job, not this one's. */
export function reminderPlan(dueDate: Date | string): { kind: ReminderKind; remindOn: Date }[] {
  const due = dayStart(dueDate);
  return REMINDER_KINDS.map((kind) => ({ kind, remindOn: addDays(due, REMINDER_OFFSET_DAYS[kind]) }));
}

/** Which reminder a row owes today — null when it is settled, cancelled, or simply not one of the four days. */
export function reminderDueToday(
  row: ScheduleLike,
  today: Date,
): { kind: ReminderKind; remindOn: Date } | null {
  if (!row.dueDate || row.cancelledAt) return null;
  const status = scheduleStatus(row, today);
  if (status === 'paid' || status === 'cancelled') return null;
  const t = dayStart(today).getTime();
  return reminderPlan(row.dueDate).find((r) => r.remindOn.getTime() === t) ?? null;
}
