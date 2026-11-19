/**
 * What the PR Tracking list shows beside each request (owner, 2026-11-18: "add request date, add
 * name of the person who requested, add reason, or agency name, add quantity, and show attached
 * files here, see item code").
 *
 * Pure rules, no database - the service fetches, these decide. Kept out of pr.service.ts so the
 * list and the CSV export answer the same question the same way.
 */

/** Total quantity on a request: the sum of its line quantities. No lines is 0, never NaN. */
export function sumQty(items: { qty: unknown }[]): number {
  let total = 0;
  for (const i of items) {
    const n = Number(i.qty);
    if (Number.isFinite(n)) total += n;
  }
  // qty is Decimal(10,2) - keep the sum to the same two places so 0.1 + 0.2 reads 0.3
  return Math.round(total * 100) / 100;
}

/**
 * A PR line has no code of its own - `PrItem.name` is free text. Its code is the stock (POSM) item
 * it names, by the SAME rule receiving uses (`postReceipts`: code equals the name, or the name
 * equals the name). A code match wins over a name match; among several name matches the lowest
 * code wins, so the answer does not depend on row order.
 */
export function codeFor(name: string, stock: { code: string; name: string }[]): string | null {
  // exact, untrimmed - the comparison receiving makes, so the list never shows a code receiving misses
  if (!name) return null;
  const byCode = stock.find((s) => s.code === name);
  if (byCode) return byCode.code;
  const byName = stock.filter((s) => s.name === name).map((s) => s.code).sort();
  return byName[0] ?? null;
}

/**
 * A line's code: the item code written on the line (owner, 2026-11-19) when it has one - shown as
 * written, a stock code or a supplier's part number - otherwise the stock item its name matches.
 */
export function lineCode(item: { name: string; itemCode?: string | null }, stock: { code: string; name: string }[]): string | null {
  const own = (item.itemCode ?? '').trim();
  return own || codeFor(item.name, stock);
}

/** The codes on a request, in line order, each once. Lines with no code and no stock item add nothing. */
export function itemCodesOf(items: { name: string; itemCode?: string | null }[], stock: { code: string; name: string }[]): string[] {
  const out: string[] = [];
  for (const i of items) {
    const c = lineCode(i, stock);
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

/** Every line name across a page of requests - the one lookup the codes need, not one per row. */
export function lineNamesOf(prs: { items: { name: string }[] }[]): string[] {
  return [...new Set(prs.flatMap((p) => p.items.map((i) => i.name).filter(Boolean)))];
}

/**
 * The agency a create/update asked for.
 *   undefined           -> not sent: leave it as it is (update) / none (create)
 *   null or ''          -> no agency
 *   a non-empty string  -> that agency, which the service then checks exists
 *   anything else       -> refused
 */
export type AgencyIdInput = { ok: true; value: string | null | undefined } | { ok: false; error: string };
export function parseAgencyId(v: unknown): AgencyIdInput {
  if (v === undefined) return { ok: true, value: undefined };
  if (v === null) return { ok: true, value: null };
  if (typeof v !== 'string') return { ok: false, error: 'agencyId must be a string' };
  const s = v.trim();
  return { ok: true, value: s ? s : null };
}
