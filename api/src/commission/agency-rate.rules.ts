import { bangkokToday } from '../common/day-range';
/**
 * Agency commission rate (owner's rule, 2026-09-24).
 *
 * The rate is agreed per agency, in its contract — not per lead, not per project. Each agency has a
 * type (Company or Freelance) and, optionally, its own contract rate. The company sets one default
 * per type (8% Company, 3% Freelance). A deal takes its agency's rate as the starting value and a
 * salesperson may still overwrite it for a special arrangement (that part is PR 2).
 *
 * Stored meaning, deliberately simple:
 *   agency_type          NULL = not set yet (existing agencies start here — owner's choice, no guessing)
 *   commission_rate_pct  NULL = "follows the company default for its type"; a number = contract rate
 *
 * Keeping "follows the default" as NULL (rather than copying 8 into every agency) means that if the
 * company ever changes its default, every agency without a special contract follows it.
 */

export const AGENCY_TYPES = ['company', 'freelance'] as const;
export type AgencyType = (typeof AGENCY_TYPES)[number];

export const AGENCY_TYPE_LABEL: Record<AgencyType, string> = {
  company: 'Company',
  freelance: 'Freelance',
};

/** The company's defaults, before anyone has saved a setting. */
export const BUILT_IN_DEFAULTS = { companyDefaultPct: 8, freelanceDefaultPct: 3 };

export interface RateDefaults {
  companyDefaultPct: number;
  freelanceDefaultPct: number;
}

/** Who may set an agency's type and rate (admin/manager privileges — owner, 2026-09-24). */
export const AGENCY_RATE_ROLES = ['manager', 'admin', 'super_admin'];
/** Who may change the company's defaults. */
export const DEFAULT_RATE_ROLES = ['admin', 'super_admin'];

export function canSetAgencyRate(role?: string | null): boolean {
  return !!role && AGENCY_RATE_ROLES.includes(role);
}
export function canSetDefaultRates(role?: string | null): boolean {
  return !!role && DEFAULT_RATE_ROLES.includes(role);
}

// Was `Math.round(n * 100) / 100` - no EPSILON, so round2(1.005) came out as 1.00 here and
// 1.01 in the other two copies. See src/common/money.ts.
import { round2 } from '../common/money';

/**
 * Reads a percentage typed into a form. Blank → null. Anything else must be a number above 0 and at
 * most 100, and is kept to two decimals. Returns an error message instead of throwing so each caller
 * can word its own exception.
 */
export function parseRate(raw: unknown, label = 'Commission rate'): { value: number | null; error?: string } {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return { value: null };
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) return { value: null, error: `${label} must be a number.` };
  if (n <= 0) return { value: null, error: `${label} must be greater than 0%.` };
  if (n > 100) return { value: null, error: `${label} cannot be more than 100%.` };
  return { value: round2(n) };
}

export function parseAgencyType(raw: unknown): { value: AgencyType | null; error?: string } {
  if (raw === null || raw === undefined || raw === '') return { value: null };
  const v = String(raw).trim().toLowerCase();
  if ((AGENCY_TYPES as readonly string[]).includes(v)) return { value: v as AgencyType };
  return { value: null, error: 'Agency type must be Company or Freelance.' };
}

export function defaultFor(type: string | null | undefined, d: RateDefaults): number | null {
  if (type === 'company') return d.companyDefaultPct;
  if (type === 'freelance') return d.freelanceDefaultPct;
  return null;
}

/**
 * Re-exported from the shared helper so this feature and every other agree on what day it is.
 * The old body added 7 hours by hand; the shared one uses the IANA zone, because encoding an
 * offset is how the next copy of this ends up with an offset too.
 */
export { bangkokToday };

export function agreementExpired(expiry: Date | string | null | undefined, today = bangkokToday()): boolean {
  if (!expiry) return false; // no expiry date recorded = nothing says it has ended
  const day = typeof expiry === 'string' ? expiry.slice(0, 10) : expiry.toISOString().slice(0, 10);
  return day < today;
}

export type RateSource = 'contract' | 'default' | 'expired_default' | 'no_type';

export interface EffectiveRate {
  /** The rate a new deal with this agency starts from; null when the agency has no type yet. */
  ratePct: number | null;
  source: RateSource;
  /** The contract rate on file, even when it is not in force (expired agreement). */
  contractRatePct: number | null;
  defaultPct: number | null;
  explanation: string;
}

/**
 * The rate a NEW deal with this agency starts from.
 *
 *   no type                       → no rate (someone has to set the type first)
 *   contract rate, agreement live → the contract rate
 *   contract rate, agreement past its expiry date and not renewed → the default for its type
 *   no contract rate              → the default for its type
 *
 * Owner, 2026-09-24: "When the agency contract is expired … it will fall back and keep the 8% / 3%".
 */
export function effectiveAgencyRate(
  agency: { agencyType?: string | null; commissionRatePct?: number | null; agreementExpiry?: Date | string | null },
  d: RateDefaults,
  today = bangkokToday(),
): EffectiveRate {
  const type = agency.agencyType ?? null;
  const contract = agency.commissionRatePct ?? null;
  const def = defaultFor(type, d);
  if (def === null) {
    return { ratePct: null, source: 'no_type', contractRatePct: contract, defaultPct: null,
      explanation: 'Agency type not set — set Company or Freelance in Agreement Information.' };
  }
  const label = AGENCY_TYPE_LABEL[type as AgencyType];
  if (contract === null) {
    return { ratePct: def, source: 'default', contractRatePct: null, defaultPct: def,
      explanation: `${label} default rate` };
  }
  if (agreementExpired(agency.agreementExpiry, today)) {
    return { ratePct: def, source: 'expired_default', contractRatePct: contract, defaultPct: def,
      explanation: `Agreement expired — the ${contract}% contract rate is not in force; new deals use the ${label} default of ${def}% until it is renewed` };
  }
  return { ratePct: contract, source: 'contract', contractRatePct: contract, defaultPct: def,
    explanation: 'Contract rate' };
}

export interface RateChangeRow {
  field: 'agency_type' | 'commission_rate_pct';
  fromValue: string | null;
  toValue: string | null;
}

const asText = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

/** The history rows one save produces — one per field that really changed, none otherwise. */
export function agencyRateChanges(
  before: { agencyType?: string | null; commissionRatePct?: number | null },
  after: { agencyType?: string | null; commissionRatePct?: number | null },
): RateChangeRow[] {
  const rows: RateChangeRow[] = [];
  if (asText(before.agencyType) !== asText(after.agencyType)) {
    rows.push({ field: 'agency_type', fromValue: asText(before.agencyType), toValue: asText(after.agencyType) });
  }
  const b = before.commissionRatePct ?? null;
  const a = after.commissionRatePct ?? null;
  if ((b === null) !== (a === null) || (b !== null && a !== null && round2(b) !== round2(a))) {
    rows.push({ field: 'commission_rate_pct', fromValue: asText(b), toValue: asText(a) });
  }
  return rows;
}

/**
 * Reads the two fields from an agency create/update body. `present` is false when the body does not
 * mention them at all — a person without rate permission saving other fields must not be refused.
 */
export function readAgencyRateInput(body: Record<string, unknown>): {
  present: boolean;
  agencyType?: AgencyType | null;
  commissionRatePct?: number | null;
  error?: string;
} {
  const hasType = Object.prototype.hasOwnProperty.call(body, 'agencyType');
  const hasRate = Object.prototype.hasOwnProperty.call(body, 'commissionRatePct');
  if (!hasType && !hasRate) return { present: false };
  const out: { present: boolean; agencyType?: AgencyType | null; commissionRatePct?: number | null; error?: string } = { present: true };
  if (hasType) {
    const t = parseAgencyType(body.agencyType);
    if (t.error) return { present: true, error: t.error };
    out.agencyType = t.value;
  }
  if (hasRate) {
    const r = parseRate(body.commissionRatePct);
    if (r.error) return { present: true, error: r.error };
    out.commissionRatePct = r.value;
  }
  return out;
}
