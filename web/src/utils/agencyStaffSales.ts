/**
 * What each of an agency's own people sold with us, as the contact card and the Staff tab say it
 * (owner, 2026-12-10: "add also the staff of agency contacts ... see which units him sold with us").
 *
 * The figures come from `GET /agencies/:id/staff-sales`, which puts a won deal to a person only when
 * the deal names them (agency-master.rules `staffSalesOf`). A person no deal names reads
 * "Not recorded", never "0 units": most deals were entered without the agent's name, so a 0 would
 * claim a fact nobody recorded.
 */
import { NOT_RECORDED } from './agencyHistory';

export interface StaffSaleItem {
  project: string | null;
  unit: string | null;
  units: number;
  date: string | null;
  basis: 'linked' | 'name';
}

export interface StaffSales {
  units: number;
  deals: number;
  projects: string[];
  items: StaffSaleItem[];
  basis: 'linked' | 'name' | null;
}

export interface StaffSalesAnswer {
  recorded: boolean;
  byStaff: Record<string, StaffSales>;
  unmatched: { name: string; units: number; deals: number }[];
  basis: string;
  saleDateBasis?: string;
}

export interface StaffSalesSummary {
  /** False when no won deal names this person. */
  recorded: boolean;
  text: string;
  /** One line per deal: project · unit · date. */
  lines: string[];
}

/** One deal as a line: "Sky Tower · unit A-1203 · 2026-11-04". */
export function saleLine(i: StaffSaleItem): string {
  return [
    i.project ?? 'Project not recorded',
    i.unit ? `unit ${i.unit}` : null,
    i.units > 1 ? `${i.units} units` : null,
    i.date ?? 'date not recorded',
  ].filter(Boolean).join(' · ');
}

/** The person's line, or null while the answer has not arrived (or could not be read). */
export function staffSalesSummary(ans: StaffSalesAnswer | null | undefined, staffId: string): StaffSalesSummary | null {
  if (!ans) return null;
  const s = ans.byStaff?.[staffId];
  if (!s || s.deals === 0) return { recorded: false, text: `Units sold: ${NOT_RECORDED}`, lines: [] };
  return {
    recorded: true,
    text: `${s.units} unit${s.units === 1 ? '' : 's'} sold with us${s.basis === 'name' ? ' (matched by name)' : ''}`,
    lines: s.items.map(saleLine),
  };
}
