/**
 * One source of truth for marketing-material stock (AC-02) — pure rules.
 *
 * ── The problem these rules close ────────────────────────────────────────────
 *
 * `PosmItem.stockQty` is a MIRROR of the ledger: every ledger post recomputes it
 * from the sum of that item's `StockBalance` rows (inventory.service.mirrorPosmStock).
 * Two older write paths changed the mirror directly instead of posting to the ledger:
 *
 *   - `POST /posm/items/:id/adjust`   — a stock correction
 *   - `POST /posm/transactions`       — media handed out during a visit
 *
 * Nothing warned about it, and the damage was silent: a handout of 5 took the mirror
 * from 100 to 95 while the balances still said 100, and the next ledger move anywhere
 * on that item recomputed the mirror back to 100. The 5 that left the cupboard were
 * gone from the record. So the fix is not a reconciliation job; it is to send those
 * two paths through the ledger, which is what the ledger's `post()` was built for
 * (`refType`/`refId`, `skipPermission` — distribution already posts through it).
 *
 * ── Why a plan, and not simply "issue from the default location" ─────────────
 *
 * The old handout checked the item's TOTAL, so it succeeded whenever the company
 * held enough anywhere. A ledger issue is against ONE location. Issuing only from
 * the default location would start refusing handouts that work today, whenever the
 * stock happens to sit in a showroom instead. So an issue is planned across
 * locations — default first, then fullest first — and only the total decides whether
 * it is possible. Same answer as before for the user, with a ledger row per location
 * the stock actually left.
 *
 * No Prisma and no I/O here: the service supplies balances and applies the plan.
 */

export interface StockLocationLike {
  id: string;
  isActive?: boolean;
  isDefault?: boolean;
}

export interface BalanceLike {
  locationId: string;
  qty: number;
}

/** One leg of a planned move: this many units at this location. */
export interface IssueLeg {
  locationId: string;
  qty: number;
}

export type PlanResult =
  | { ok: true; legs: IssueLeg[] }
  | { ok: false; error: string };

/**
 * Is the ledger the authority for this item's stock?
 *
 * Only once a location exists. A company that has never set up a stock location has
 * no balances to post against, and refusing its handouts would be a regression with
 * nothing gained - so the old direct write stays correct there, and this returns false.
 */
export function ledgerIsAuthority(locationCount: number): boolean {
  return locationCount > 0;
}

/** The location a new movement belongs to by default: the marked default, else the first active one. */
export function pickDefaultLocation<T extends StockLocationLike>(locations: T[]): T | null {
  const active = locations.filter((l) => l.isActive !== false);
  return active.find((l) => l.isDefault) ?? active[0] ?? null;
}

/**
 * Plan an issue of `qty` across the locations that hold the item.
 *
 * Order: the default location first (so the usual case reads as one obvious row),
 * then the fullest remaining. Locations with no stock are skipped rather than taken
 * negative - a negative balance is never a correct answer to a handout.
 */
export function planIssue(
  locations: StockLocationLike[],
  balances: BalanceLike[],
  qty: number,
  opts: { itemLabel?: string; unit?: string } = {},
): PlanResult {
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: 'Quantity must be greater than zero' };
  if (!Number.isInteger(qty)) return { ok: false, error: 'Quantity must be a whole number' };

  const activeIds = new Set(locations.filter((l) => l.isActive !== false).map((l) => l.id));
  const held = balances
    .filter((b) => activeIds.has(b.locationId) && b.qty > 0)
    .map((b) => ({ locationId: b.locationId, qty: b.qty }));

  const total = held.reduce((s, b) => s + b.qty, 0);
  if (total < qty) {
    const what = opts.itemLabel ? `${opts.itemLabel} ` : '';
    const unit = opts.unit ? ` ${opts.unit}` : '';
    return {
      ok: false,
      error: `Not enough stock: ${what}has ${total}${unit} across its locations and ${qty}${unit} was requested`,
    };
  }

  const def = pickDefaultLocation(locations);
  const ordered = [...held].sort((a, b) => {
    if (def) {
      if (a.locationId === def.id) return -1;
      if (b.locationId === def.id) return 1;
    }
    if (b.qty !== a.qty) return b.qty - a.qty;
    return a.locationId < b.locationId ? -1 : 1;
  });

  const legs: IssueLeg[] = [];
  let left = qty;
  for (const b of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, b.qty);
    legs.push({ locationId: b.locationId, qty: take });
    left -= take;
  }
  return { ok: true, legs };
}

/**
 * Where a stock correction lands.
 *
 * Adding goes to the default location - somebody counted more than the record showed,
 * and the default is where unplaced stock belongs. Taking away is an issue, so it is
 * planned like one: a correction cannot take a location below zero just because the
 * company total allows it.
 */
export function planAdjustment(
  locations: StockLocationLike[],
  balances: BalanceLike[],
  delta: number,
  opts: { itemLabel?: string; unit?: string } = {},
): PlanResult {
  if (!Number.isInteger(delta) || delta === 0) {
    return { ok: false, error: 'A correction must be a whole number other than zero' };
  }
  if (delta > 0) {
    const def = pickDefaultLocation(locations);
    if (!def) return { ok: false, error: 'No active stock location to record this against' };
    return { ok: true, legs: [{ locationId: def.id, qty: delta }] };
  }
  return planIssue(locations, balances, -delta, opts);
}

/**
 * What the ledger total and the mirror column say, when they disagree.
 *
 * Returns null when they agree. Kept so a screen can SAY the two disagree instead of
 * quietly showing one of them: rows written before this change can still differ, and
 * only a real count can settle those.
 */
export function divergenceNote(mirrorQty: number, ledgerTotal: number, unit = ''): string | null {
  if (mirrorQty === ledgerTotal) return null;
  const u = unit ? ` ${unit}` : '';
  return `The stock column says ${mirrorQty}${u} and the locations add up to ${ledgerTotal}${u}. `
    + 'The locations are the record; post a correction to settle the difference.';
}
