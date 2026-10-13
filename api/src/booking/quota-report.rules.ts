/**
 * Units by project and building, split by ownership quota (AC-04).
 *
 * ── What "Thai quota" and "Foreign quota" mean in THIS database ───────────────
 *
 * There is no column that says which quota a unit belongs to, and inventing one would be guessing.
 * What the `Unit` table actually holds is three prices - `priceTQ`, `priceFQ`, `priceTC` - and a
 * unit carries a price for a quota when it can be sold under that quota. So an AVAILABLE unit is
 * counted as offerable under each quota it is priced for, and a unit can be offerable under more
 * than one. The counts therefore do not add up to the unit total, and the report says so rather
 * than letting somebody assume they should.
 *
 * What a unit was actually SOLD under is a different fact, and it lives somewhere else:
 * `Booking.quotaCategory` ('Thai Quota', 'Foreign Quota', 'Thai Company', 'Sap-Ing-Sith',
 * 'Lease-hold'). That is reported separately, from the bookings, and never mixed with the
 * price-based availability - one is what we can offer, the other is what happened.
 *
 * ── Why the basis is stated in the response ───────────────────────────────────
 *
 * AC-04 asks that the view stay "consistent with the source quota report", and the source is
 * Mango, which is not connected. A quota number with no stated basis is one somebody will reconcile
 * against Mango and conclude the system is wrong. Same reasoning as the sold-unit figures on the
 * agency pages.
 */

export const QUOTA_BASIS =
  'Availability is counted from the unit price list: a unit is offerable under a quota when it has '
  + 'a price for that quota, so one unit can appear under more than one and the quota counts do not '
  + 'sum to the unit total. What a unit was SOLD under is counted separately, from the booking that '
  + 'closed it.';

/** A unit, as this report needs to see it. */
export type UnitRow = {
  id: string;
  project: string;
  building?: string | null;
  floor?: string | null;
  room: string;
  size?: string | null;
  status: string;
  priceTQ?: number | null;
  priceFQ?: number | null;
  priceTC?: number | null;
  source?: string | null;
  externalId?: string | null;
  updatedAt?: Date | string | null;
};

/** A closed booking, for the "sold under" half. */
export type SoldRow = { project?: string | null; building?: string | null; quotaCategory?: string | null; unitCount?: number | null };

export type QuotaGroup = {
  project: string;
  building: string | null;
  units: number;
  available: number;
  reserved: number;
  booked: number;
  sold: number;
  offerableThaiQuota: number;
  offerableForeignQuota: number;
  offerableThaiCompany: number;
  /** Units with no price for any quota - they cannot be offered to anybody, which is worth seeing. */
  unpriced: number;
  soldUnderThaiQuota: number;
  soldUnderForeignQuota: number;
  soldUnderOther: number;
};

const priced = (v: number | null | undefined) => typeof v === 'number' && v > 0;

const blank = (project: string, building: string | null): QuotaGroup => ({
  project,
  building,
  units: 0,
  available: 0,
  reserved: 0,
  booked: 0,
  sold: 0,
  offerableThaiQuota: 0,
  offerableForeignQuota: 0,
  offerableThaiCompany: 0,
  unpriced: 0,
  soldUnderThaiQuota: 0,
  soldUnderForeignQuota: 0,
  soldUnderOther: 0,
});

const groupKey = (project: string, building: string | null) => `${project}\u0000${building ?? ''}`;

/** Normalise the quota a booking recorded. Anything unrecognised is counted as "other", not dropped. */
export function quotaBucket(category: string | null | undefined): 'thai' | 'foreign' | 'other' {
  const c = String(category ?? '').trim().toLowerCase();
  if (!c) return 'other';
  if (c === 'thai quota') return 'thai';
  if (c === 'foreign quota') return 'foreign';
  return 'other';   // Thai Company, Sap-Ing-Sith, Lease-hold, and anything added later
}

/**
 * Roll units and closed bookings up to project + building.
 *
 * A unit with no building is its own group with `building: null` rather than being folded into
 * another one - a blank building is missing data, not a building called "".
 */
export function rollUpQuota(units: UnitRow[], sold: SoldRow[] = []): QuotaGroup[] {
  const out = new Map<string, QuotaGroup>();

  for (const u of units ?? []) {
    const building = u.building?.trim() ? u.building.trim() : null;
    const key = groupKey(u.project, building);
    if (!out.has(key)) out.set(key, blank(u.project, building));
    const g = out.get(key)!;
    g.units += 1;
    if (u.status === 'available') g.available += 1;
    else if (u.status === 'reserved') g.reserved += 1;
    else if (u.status === 'booked') g.booked += 1;
    else if (u.status === 'sold') g.sold += 1;

    const tq = priced(u.priceTQ);
    const fq = priced(u.priceFQ);
    const tc = priced(u.priceTC);
    if (tq) g.offerableThaiQuota += 1;
    if (fq) g.offerableForeignQuota += 1;
    if (tc) g.offerableThaiCompany += 1;
    if (!tq && !fq && !tc) g.unpriced += 1;
  }

  for (const b of sold ?? []) {
    const project = b.project?.trim();
    if (!project) continue;   // a booking with no project cannot be placed on this report
    const building = b.building?.trim() ? b.building.trim() : null;
    const key = groupKey(project, building);
    // A booking for a project with no units on file still belongs on the report: it is a sale that
    // happened, and hiding it would make the report disagree with the deal records.
    if (!out.has(key)) out.set(key, blank(project, building));
    const g = out.get(key)!;
    const n = b.unitCount && b.unitCount > 0 ? b.unitCount : 1;
    const bucket = quotaBucket(b.quotaCategory);
    if (bucket === 'thai') g.soldUnderThaiQuota += n;
    else if (bucket === 'foreign') g.soldUnderForeignQuota += n;
    else g.soldUnderOther += n;
  }

  return [...out.values()].sort(
    (a, b) => a.project.localeCompare(b.project) || (a.building ?? '').localeCompare(b.building ?? ''),
  );
}

/** Totals for the header, from the same groups the table shows. */
export function quotaTotals(groups: QuotaGroup[]) {
  const sum = (pick: (g: QuotaGroup) => number) => groups.reduce((n, g) => n + pick(g), 0);
  return {
    projects: new Set(groups.map((g) => g.project)).size,
    buildings: groups.length,
    units: sum((g) => g.units),
    available: sum((g) => g.available),
    reserved: sum((g) => g.reserved),
    booked: sum((g) => g.booked),
    sold: sum((g) => g.sold),
    offerableThaiQuota: sum((g) => g.offerableThaiQuota),
    offerableForeignQuota: sum((g) => g.offerableForeignQuota),
    offerableThaiCompany: sum((g) => g.offerableThaiCompany),
    unpriced: sum((g) => g.unpriced),
    soldUnderThaiQuota: sum((g) => g.soldUnderThaiQuota),
    soldUnderForeignQuota: sum((g) => g.soldUnderForeignQuota),
    soldUnderOther: sum((g) => g.soldUnderOther),
  };
}

export type QuotaProvenance = {
  fromMango: number;
  fromElsewhere: number;
  mangoNewestAt: string | null;
  note: string;
};

/**
 * Where these units came from, and how old the imported ones are (AC-04: "integration failures or
 * stale sync data are surfaced rather than silently presented as current").
 *
 * `Unit.source` records it per row, so this is read, not guessed. No Mango-sourced unit at all is
 * said plainly - the alternative is a page that looks like a live ERP view and is not.
 */
export function provenanceOf(units: UnitRow[]): QuotaProvenance {
  let fromMango = 0;
  let newest: number | null = null;
  for (const u of units ?? []) {
    if (u.source !== 'mango') continue;
    fromMango += 1;
    const t = u.updatedAt ? new Date(u.updatedAt).getTime() : NaN;
    if (!Number.isNaN(t) && (newest === null || t > newest)) newest = t;
  }
  const fromElsewhere = (units?.length ?? 0) - fromMango;
  const mangoNewestAt = newest === null ? null : new Date(newest).toISOString();
  const note = fromMango === 0
    ? 'No unit on this report came from Mango - every figure is from the price list kept in Agency Care.'
    : `${fromMango} unit(s) came from Mango, last updated ${mangoNewestAt}. The rest are from the price list kept in Agency Care.`;
  return { fromMango, fromElsewhere, mangoNewestAt, note };
}
