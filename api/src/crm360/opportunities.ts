/**
 * "Opportunities" on CRM 360 — the count that was on the panel with no definition behind it.
 *
 * The decision (2026-10-08): an opportunity is a deal that is **still open** — its stage is neither
 * won nor lost. That is not a new rule; it is the definition `pipelineValue` has already been using
 * since the panel shipped:
 *
 *     pipelineValue = sumMoney(bookings.filter(b => openKeys.has(b.status)).map(value))
 *
 * So the count had exactly one defensible answer: the size of that same set. Any other definition
 * puts a number next to a total that does not describe it, and two figures side by side that
 * disagree are worse than one figure alone — the reader cannot tell which is wrong.
 *
 * The guarantee here is structural, not a convention. `openDeals()` returns the array ONCE and both
 * the count and the value are taken from it, so there is no second filter to drift. A test that
 * only compared two filter expressions would still pass the day someone edits one of them.
 */

/** A deal is open when its stage is neither won nor lost. `DealStage` carries both flags. */
export function openStageKeys(
  stages: readonly { key: string; isWon: boolean; isLost: boolean }[],
): Set<string> {
  return new Set(stages.filter((s) => !s.isWon && !s.isLost).map((s) => s.key));
}

/**
 * The open deals — the one set that answers both "how many opportunities" and "how much pipeline".
 * Callers must hold the result and read `.length` from it rather than filtering a second time.
 */
export function openDeals<T extends { status: string }>(
  deals: readonly T[],
  openKeys: ReadonlySet<string>,
): T[] {
  return deals.filter((d) => openKeys.has(d.status));
}
