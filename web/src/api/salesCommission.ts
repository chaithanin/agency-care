import { api } from './client';

/**
 * Commission worked out from the Mango sales report (owner, 2026-12-11) - `GET /agency-sales/commission`.
 *
 * The server decides every figure (api/src/agency-sales/sales-commission.rules.ts): which rows, the
 * agency, the rate, the amount, the due date and the days. This file only names the shapes.
 */

export type CountBy = 'contract' | 'book' | 'transfer';
export const COUNT_BY_OPTIONS: { value: CountBy; label: string }[] = [
  { value: 'contract', label: 'Contract date' },
  { value: 'book', label: 'Book date' },
  { value: 'transfer', label: 'Transfer date' },
];

/** The agency filter's values that are not an agency id. */
export const NEEDS_LINK_FILTER = 'needs_link';
export const NO_TYPE_FILTER = 'no_type';
export const DIRECT_FILTER = 'direct';

export type Problem = 'needs_link' | 'name_shared' | 'type_not_set';
export type RateSource = 'contract' | 'default' | 'expired_default' | 'no_type';

export interface Tally { rows: number; units: number; value: number }

export interface SalesCommissionRow {
  id: string;
  rowNo: number;
  project: string;
  building: string | null;
  unit: string;
  units: number;
  customerName: string | null;
  agentCode: string | null;
  agentName: string | null;
  bookDate: string;
  contractDate: string | null;
  transferDate: string | null;
  day: string;
  price: number;
  direct: boolean;
  agency: { id: string; name: string } | null;
  linkedBy: 'hand' | 'name' | null;
  problem: Problem | null;
  ratePct: number | null;
  rateSource: RateSource | null;
  commission: number | null;
  dueDate: string | null;
}

export interface SalesCommissionDay {
  day: string;
  rows: number;
  units: number;
  value: number;
  commission: number;
  unpriced: number;
  directUnits: number;
  directValue: number;
}

export interface SalesCommissionAgency {
  key: string;
  agencyId: string | null;
  name: string;
  agentCodes: string[];
  linkedBy: 'hand' | 'name' | null;
  problem: Problem | null;
  sharedBy: number | null;
  rates: number[];
  rows: number;
  units: number;
  value: number;
  commission: number;
  unpriced: number;
}

export interface SalesCommission {
  definition: string;
  countedBy: string;
  defaults: { companyDefaultPct: number; freelanceDefaultPct: number };
  imports: { project: string; fileName: string; uploadedAt: string; uploadedByName: string | null }[];
  options: { projects: string[]; agencies: { id: string; name: string }[] };
  by: CountBy;
  totals: Tally & { commission: number; priced: number; needsLink: Tally; noRate: Tally };
  direct: Tally;
  cancelled: Tally;
  undated: Tally;
  days: SalesCommissionDay[];
  agencies: SalesCommissionAgency[];
  rows: SalesCommissionRow[];
  latestDay: string | null;
}

export interface SalesCommissionQuery {
  by?: CountBy;
  from?: string;
  to?: string;
  project?: string;
  agencyId?: string;
  q?: string;
}

export const salesCommissionApi = {
  get: (q: SalesCommissionQuery) =>
    api.get<SalesCommission>('/agency-sales/commission', {
      params: Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')),
    }).then((r) => r.data),
};
