/**
 * Multi-Location Inventory — workflow rules as pure functions.
 *
 * No Prisma, no I/O: every rule here is decidable from its arguments alone, so the
 * QA cases (transfer more than on hand, negative balance, unknown type) can run
 * without a database. The service composes these; it never re-decides them.
 */

export const STOCK_LOCATION_TYPES = ['warehouse', 'showroom', 'sales_office'] as const;
export type StockLocationType = (typeof STOCK_LOCATION_TYPES)[number];

export const STOCK_TXN_TYPES = [
  'receive', 'issue', 'transfer', 'adjustment', 'distribution', 'return',
] as const;
export type StockTxnType = (typeof STOCK_TXN_TYPES)[number];

/** Which way each transaction type moves stock at a single location. */
export const TXN_DIRECTION: Record<StockTxnType, 'in' | 'out' | 'signed'> = {
  receive: 'in',
  return: 'in',
  issue: 'out',
  distribution: 'out',
  transfer: 'signed', // one leg out of source, one leg into destination
  adjustment: 'signed', // a correction can be either way
};

export function isStockTxnType(v: unknown): v is StockTxnType {
  return typeof v === 'string' && (STOCK_TXN_TYPES as readonly string[]).includes(v);
}

export function isStockLocationType(v: unknown): v is StockLocationType {
  return typeof v === 'string' && (STOCK_LOCATION_TYPES as readonly string[]).includes(v);
}

export interface MoveInput {
  type: StockTxnType;
  /** absolute quantity the user entered (always > 0), except adjustment which is signed */
  qty: number;
  currentBalance: number;
}

export interface MoveResult {
  ok: boolean;
  /** signed delta to apply at the location */
  delta: number;
  balanceAfter: number;
  error?: string;
}

/**
 * Resolve a single-location move into a signed delta and the resulting balance,
 * refusing anything that would drive the balance negative.
 *
 * `adjustment` takes a signed qty (e.g. -3 to correct an over-count); every other
 * type takes a positive qty and the direction is fixed by TXN_DIRECTION.
 */
export function resolveMove(input: MoveInput): MoveResult {
  const { type, qty, currentBalance } = input;
  if (!isStockTxnType(type)) {
    return { ok: false, delta: 0, balanceAfter: currentBalance, error: `Unknown transaction type "${type}"` };
  }
  if (!Number.isInteger(qty)) {
    return { ok: false, delta: 0, balanceAfter: currentBalance, error: 'Quantity must be a whole number' };
  }

  let delta: number;
  if (type === 'adjustment') {
    if (qty === 0) return { ok: false, delta: 0, balanceAfter: currentBalance, error: 'Adjustment cannot be zero' };
    delta = qty; // signed
  } else {
    if (qty <= 0) return { ok: false, delta: 0, balanceAfter: currentBalance, error: 'Quantity must be greater than zero' };
    delta = TXN_DIRECTION[type] === 'out' ? -qty : qty;
  }

  const balanceAfter = currentBalance + delta;
  if (balanceAfter < 0) {
    return {
      ok: false, delta, balanceAfter: currentBalance,
      error: `Not enough stock — on hand ${currentBalance}, tried to remove ${Math.abs(delta)}`,
    };
  }
  return { ok: true, delta, balanceAfter };
}

export interface TransferInput {
  qty: number;
  sourceBalance: number;
  sourceLocationId: string;
  destLocationId: string;
}

export interface TransferLeg {
  locationId: string;
  delta: number;
  balanceAfter: number;
}

export interface TransferResult {
  ok: boolean;
  legs?: [TransferLeg, TransferLeg]; // [source-out, dest-in]
  error?: string;
}

/**
 * A transfer is two legs in one atomic unit: out of source, into destination.
 * Rejected (never partially applied) if the quantity is invalid, the locations are
 * the same, or the source cannot cover it — the caller wraps both legs in one DB
 * transaction so a failure on either rolls back both.
 */
export function resolveTransfer(input: TransferInput, destBalance = 0): TransferResult {
  const { qty, sourceBalance, sourceLocationId, destLocationId } = input;
  if (!Number.isInteger(qty) || qty <= 0) return { ok: false, error: 'Quantity must be greater than zero' };
  if (sourceLocationId === destLocationId) return { ok: false, error: 'Source and destination must be different locations' };
  if (qty > sourceBalance) return { ok: false, error: `Not enough stock at the source — on hand ${sourceBalance}, tried to transfer ${qty}` };
  return {
    ok: true,
    legs: [
      { locationId: sourceLocationId, delta: -qty, balanceAfter: sourceBalance - qty },
      { locationId: destLocationId, delta: qty, balanceAfter: destBalance + qty },
    ],
  };
}

/** Total on hand for an item across every location = the figure old POSM screens expect. */
export function totalOnHand(balances: { qty: number }[]): number {
  return balances.reduce((sum, b) => sum + b.qty, 0);
}

/**
 * The only moves a person may type in by hand on the Inventory page.
 *
 * `distribution` is stock handed to an agency and must carry proof — it is written by the
 * distribution log, which requires a file. `transfer` has its own endpoint (two legs, one
 * transaction). Letting `POST /inventory/transactions` take either meant the ledger could be told
 * "this left for an agency" with nothing behind it.
 */
export const MANUAL_TXN_TYPES = ['receive', 'issue', 'return', 'adjustment'] as const;
export type ManualTxnType = (typeof MANUAL_TXN_TYPES)[number];

export interface ManualMove {
  itemId: string;
  locationId: string;
  type: ManualTxnType;
  qty: number;
  note?: string;
}

export const MAX_MANUAL_NOTE = 500;

/**
 * What an HTTP caller of `POST /inventory/transactions` is allowed to say, and nothing else.
 *
 * The request body is untyped at runtime, so everything the caller sent used to reach the ledger:
 * a `refType` and `refId` of their choosing (making a hand-typed move look like a purchase receipt
 * or a handout) and any transaction type. This keeps the five fields the screen sends and drops
 * the rest. `refType`/`refId` are set by the system — modules that post for themselves call the
 * service directly and are not affected.
 */
export function manualMoveInput(body: unknown): { ok: true; move: ManualMove } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const itemId = text(b.itemId);
  const locationId = text(b.locationId);
  if (!itemId) return { ok: false, error: 'itemId is required' };
  if (!locationId) return { ok: false, error: 'locationId is required' };
  const type = b.type;
  if (type === 'transfer') return { ok: false, error: 'Use the transfer endpoint for transfers' };
  if (type === 'distribution') return { ok: false, error: 'A distribution must be recorded in the distribution log, with proof' };
  if (typeof type !== 'string' || !(MANUAL_TXN_TYPES as readonly string[]).includes(type)) {
    return { ok: false, error: `type must be one of ${MANUAL_TXN_TYPES.join(', ')}` };
  }
  const qty = b.qty;
  if (typeof qty !== 'number' || !Number.isFinite(qty) || !Number.isInteger(qty)) {
    return { ok: false, error: 'Quantity must be a whole number' };
  }
  let note: string | undefined;
  if (b.note !== undefined && b.note !== null && b.note !== '') {
    if (typeof b.note !== 'string') return { ok: false, error: 'note must be text' };
    note = b.note.trim().slice(0, MAX_MANUAL_NOTE) || undefined;
  }
  return { ok: true, move: { itemId, locationId, type: type as ManualTxnType, qty, ...(note ? { note } : {}) } };
}
