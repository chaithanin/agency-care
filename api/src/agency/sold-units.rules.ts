/**
 * What "units sold" means for one agency, said out loud (FR16).
 *
 * FR16's acceptance is unusual in that it does not ask for a number - the number already existed.
 * It asks for three things ABOUT the number: "Sold-unit count includes its definition, reporting
 * period and Mango freshness."
 *
 * That is a reasonable thing to insist on. A bare "12 units" on an advertising request is a figure
 * somebody will budget against without knowing whether it counts held units, whether it covers
 * this year or all time, or how old it is. So the count travels with its own explanation, and the
 * explanation is built here rather than written into a screen, so every screen says the same thing.
 */

/** Where the figure comes from. There is exactly one source today, and it is not Mango. */
export type SoldUnitsSource = 'agency_care_deals';

export type SoldUnitsPeriod = { from: string | null; to: string | null; label: string };

export type MangoFreshness = {
  connected: boolean;
  asOf: string | null;
  note: string;
};

export type SoldUnitsSummary = {
  count: number;
  dealsWon: number;
  salesValue: number;
  rentalValue: number;
  rentalDeals: number;
  source: SoldUnitsSource;
  definition: string;
  period: SoldUnitsPeriod;
  mango: MangoFreshness;
};

/**
 * The definition, in the words of the rules it actually follows.
 *
 * Both halves are owner decisions already in the code and must be stated, not assumed:
 *  - only WON deals count, so a held or cancelled unit is never presented as a sale
 *    (see `relationship()`);
 *  - a rental is reported BESIDE the sales figure and never inside it (A2, 2026-10-08) - a lease at
 *    30,000 a month for a year is 360,000 against a multi-million sale, and adding them would
 *    distort this agency's performance and every ranking built on it.
 */
export const SOLD_UNITS_DEFINITION =
  'Units on deals this agency introduced that reached a won stage. '
  + 'Held, reserved and cancelled deals are not counted. '
  + 'Rental contracts are counted as deals and shown as rental value separately - never inside the sales figure.';

/** A period a person can check, including the all-time case, which is still a period. */
export function describePeriod(from?: Date | string | null, to?: Date | string | null): SoldUnitsPeriod {
  const iso = (v: Date | string | null | undefined) => {
    if (!v) return null;
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  };
  const f = iso(from);
  const t = iso(to);
  if (!f && !t) return { from: null, to: null, label: 'All time, since this agency was added' };
  if (f && !t) return { from: f, to: null, label: `${f} to today` };
  if (!f && t) return { from: null, to: t, label: `Everything up to ${t}` };
  return { from: f, to: t, label: `${f} to ${t}` };
}

/**
 * Is the Mango ERP actually connected? (FR16: "Mango freshness")
 *
 * There is no Mango data in this database - no Mango table exists - and the credentials are known
 * to be unusable: the stored token is the literal placeholder `<token>` and the base URL has three
 * variables collapsed into one value.
 *
 * So the honest answer is "not connected, and here is what the figure is instead". Reporting a
 * freshness timestamp for a system we have never read would be a fabricated number on a page whose
 * whole requirement is that its numbers explain themselves. The same reasoning as FR16's other
 * clause: a missing location is shown as unverified, not guessed.
 */
export function mangoFreshness(env: Record<string, string | undefined> = process.env): MangoFreshness {
  const token = (env.MANGO_API_TOKEN ?? env.MANGO_TOKEN ?? '').trim();
  const base = (env.MANGO_BASE_URL ?? '').trim();
  const placeholder = !token || /^<.*>$/.test(token);
  // A base URL with whitespace in it is the known-corrupt form: several variables in one value.
  const malformed = !base || /\s/.test(base);
  if (placeholder || malformed) {
    return {
      connected: false,
      asOf: null,
      note: 'Mango is not connected, so this figure comes from Agency Care\'s own deal records, not from Mango.',
    };
  }
  return {
    connected: true,
    asOf: null,
    note: 'Mango is configured, but no Mango figures are stored yet - this count still comes from Agency Care\'s own deal records.',
  };
}

/** Assemble the summary. One place, so every screen shows the same number with the same caveats. */
export function soldUnitsSummary(
  totals: { count: number; dealsWon: number; salesValue: number; rentalValue: number; rentalDeals: number },
  period: SoldUnitsPeriod,
  env?: Record<string, string | undefined>,
): SoldUnitsSummary {
  return {
    ...totals,
    source: 'agency_care_deals',
    definition: SOLD_UNITS_DEFINITION,
    period,
    mango: mangoFreshness(env),
  };
}

/**
 * How to show a location that was never confirmed (FR16: "Missing location is shown as unverified,
 * not guessed").
 *
 * The map link is only offered for coordinates somebody has actually verified. Coordinates that
 * exist but were never checked get the link AND the warning, because an unchecked pin on a map
 * reads as a confirmed address. Nothing is ever inferred from the written address: a geocoded guess
 * on an advertising request is how a campaign is aimed at the wrong shop.
 */
export type LocationView = {
  status: 'verified' | 'recorded_not_verified' | 'missing';
  mapUrl: string | null;
  label: string;
  verifiedAt: string | null;
};

export function locationView(a: {
  latitude?: number | null;
  longitude?: number | null;
  verificationStatus?: string | null;
  lastVerifiedAt?: Date | string | null;
}): LocationView {
  const hasPin = typeof a.latitude === 'number' && typeof a.longitude === 'number';
  const verifiedAt = a.lastVerifiedAt
    ? (a.lastVerifiedAt instanceof Date ? a.lastVerifiedAt : new Date(a.lastVerifiedAt)).toISOString()
    : null;
  if (!hasPin) {
    return { status: 'missing', mapUrl: null, label: 'No office location recorded - not verified', verifiedAt: null };
  }
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${a.latitude},${a.longitude}`;
  if (a.verificationStatus === 'verified') {
    return { status: 'verified', mapUrl, label: 'Office location verified', verifiedAt };
  }
  return {
    status: 'recorded_not_verified',
    mapUrl,
    label: `Office location recorded but NOT verified${a.verificationStatus ? ` (${a.verificationStatus.replace(/_/g, ' ')})` : ''}`,
    verifiedAt,
  };
}
