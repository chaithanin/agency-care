/**
 * Convert to Sold Deal — the rules, as pure functions (Phase 1 · Core Sales Architecture).
 *
 * A sale is created ONE way only: through the wizard. Never by changing a dropdown from
 * Reservation to Sold. These functions decide what is missing and what is not allowed, so the
 * server refuses the same things the wizard greys out — and the error says which step to fix
 * rather than "Something went wrong".
 */

export type LeadSource = 'direct' | 'agency';

/** The five wizard steps, used to point the error at the step that needs attention. */
export const WIZARD_STEPS = {
  customerUnit: 1,
  salesInformation: 2,
  contract: 3,
  paymentPlan: 4,
  review: 5,
} as const;

export interface SoldDealInput {
  unitId?: string | null;
  unitLabel?: string | null; // free-text unit when the project has no unit master
  projectName?: string | null;
  customerName?: string | null;
  sellingPrice?: number | null;
  leadSource?: LeadSource | null;
  saleId?: string | null;
  closerId?: string | null;
  agencyId?: string | null;
  agencyStaffId?: string | null;
  contractDate?: string | null;
  contractNo?: string | null;
  quotaCategory?: string | null;
  specialRequest?: string | null;
  contractFileUrl?: string | null;
  confirmed?: boolean;
}

export interface MissingField {
  field: string;
  label: string;
  step: number;
}

/** Quota values already stored in bookings.quota_category — reuse them, never invent a new list. */
export const QUOTA_CATEGORIES = ['Thai Quota', 'Thai Company', 'Foreign Quota', 'Sap-Ing-Sith', 'Lease-hold'] as const;

const required = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';

/**
 * Everything the deal is missing, in step order, so the wizard can say
 * "Payment Plan — go to step 4". Agency and Agent are conditionally required: only when the lead
 * source is Agency.
 */
export function missingForSoldDeal(input: SoldDealInput): MissingField[] {
  const out: MissingField[] = [];
  const need = (ok: boolean, field: string, label: string, step: number) => { if (!ok) out.push({ field, label, step }); };

  need(required(input.customerName), 'customerName', 'Customer', WIZARD_STEPS.customerUnit);
  need(required(input.unitId) || required(input.unitLabel), 'unitId', 'Unit', WIZARD_STEPS.customerUnit);
  need(typeof input.sellingPrice === 'number' && input.sellingPrice > 0, 'sellingPrice', 'Selling Price', WIZARD_STEPS.customerUnit);

  need(input.leadSource === 'direct' || input.leadSource === 'agency', 'leadSource', 'Lead Source', WIZARD_STEPS.salesInformation);
  need(required(input.saleId), 'saleId', 'Seller', WIZARD_STEPS.salesInformation);
  need(required(input.closerId), 'closerId', 'Closer', WIZARD_STEPS.salesInformation);
  if (input.leadSource === 'agency') {
    need(required(input.agencyId), 'agencyId', 'Agency Company', WIZARD_STEPS.salesInformation);
    need(required(input.agencyStaffId), 'agencyStaffId', 'Agent', WIZARD_STEPS.salesInformation);
  }

  need(required(input.contractDate), 'contractDate', 'Contract Date', WIZARD_STEPS.contract);
  need(required(input.quotaCategory), 'quotaCategory', 'Quota', WIZARD_STEPS.contract);

  need(input.confirmed === true, 'confirmed', 'Confirmation', WIZARD_STEPS.review);
  return out;
}

/** A Direct sale carries no agency: the wizard disables those fields, and the server clears them. */
export function clearAgencyWhenDirect<T extends { leadSource?: LeadSource | null; agencyId?: string | null; agencyStaffId?: string | null }>(input: T): T {
  if (input.leadSource !== 'direct') return input;
  return { ...input, agencyId: null, agencyStaffId: null };
}

export interface UnitState {
  id: string;
  status?: string | null;
  bookingId?: string | null;
}

/**
 * Whether this deal may take the unit. A unit held by ANOTHER deal is blocked on the server, not by
 * hiding the option in the UI. Re-running the wizard on the same deal is fine.
 */
export function unitBlockedBy(unit: UnitState | null | undefined, dealId: string): string | null {
  if (!unit) return null;
  if (unit.bookingId && unit.bookingId !== dealId) return 'This unit is already held by another deal';
  const taken = ['sold', 'booked', 'reserved'];
  if (!unit.bookingId && taken.includes(String(unit.status ?? '').toLowerCase()) ) {
    return `This unit is marked ${String(unit.status).toLowerCase()} and cannot be sold from here`;
  }
  return null;
}

/** An agent must belong to the chosen agency. Cross-agency selection is rejected on the server. */
export function agentMismatch(agencyId: string | null | undefined, staff: { id: string; agencyId: string } | null | undefined): string | null {
  if (!agencyId || !staff) return null;
  return staff.agencyId === agencyId ? null : 'That agent belongs to a different agency';
}

/** The message a refused conversion returns — never a generic "Something went wrong". */
export function conversionError(missing: MissingField[]): { message: string; missing: MissingField[] } {
  return {
    message: `Cannot create Sold Deal — please complete: ${missing.map((m) => m.label).join(', ')}`,
    missing,
  };
}
