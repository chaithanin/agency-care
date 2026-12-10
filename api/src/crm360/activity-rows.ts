import { BUSINESS_TIME_ZONE } from '../common/day-range';
import type { DrillVisit } from './drill.rules';

/**
 * The PIC · PURPOSE tables on CRM 360°: one row per visit (owner, 2026-11-30).
 *
 * The rows used to be aggregates — one line per PIC + purpose (+ brought-customer) with a QTY of
 * "completed / total". The owner asked for the agency, the agent who came and the time on every
 * line, and an aggregate of three visits has three agencies and three times, so it cannot carry
 * them honestly. Each row is now ONE visit; `count` is always 1 and `visits` holds that one visit,
 * so the drill-down modal and an older bundle still read the row the way they did.
 *
 * Nothing here decides which lane a visit is in — the service does that, at the same line that
 * counts the card figures, so the rows and the counters cover the same visits.
 */

/** The visit the drill-down modal opens: the same one every figure's list holds. */
export type PicVisit = Pick<DrillVisit, 'id' | 'date' | 'customer' | 'status'> & Partial<DrillVisit>;

export type ActivityRow = {
  id: string;
  pic: string;
  /** The user ids of the people in `pic`, in its order, for their faces (2026-12-10). */
  picIds: string[];
  /** The agency's name; null on a direct customer's visit — it had no agency. */
  agency: string | null;
  /** The agency's person who came: the agent picked on the visit, else the appointment's contact. */
  agent: string | null;
  /** The visitor name recorded on the visit (the customer, on the Direct side). */
  customerName: string | null;
  /** Bangkok clock: "14:30" on a one-day report, "30 Nov 14:30" when the range spans days. */
  time: string;
  at: Date;
  status: string;
  purpose: string;
  count: 1;
  visits: PicVisit[];
};

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIME_ZONE, day: '2-digit', month: 'short' });

/** The visit time as a Bangkok clock; with the day in front when the report covers several days. */
export function visitTimeLabel(at: Date, multiDay: boolean): string {
  const d = new Date(at);
  if (isNaN(d.getTime())) return '—';
  const time = clock.format(d);
  return multiDay ? `${dayMonth.format(d)} ${time}` : time;
}

const clean = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim();
  return t || null;
};

/**
 * The agency's person who came to an AGENCY visit.
 *
 * 1. The agent picked on the visit (`agencyStaffId` → AgencyStaff.name) — the field that says so.
 * 2. Else the contact person on the appointment the visit came from. A gallery appointment keeps
 *    `contactPerson` for agency bookings only (the form clears it for a direct customer), and an
 *    arrival without a customer even writes it into the visitor name.
 * 3. Else nothing — "—" on screen. The visitor name is NOT used: on an agency visit it is the
 *    customer when one was brought, so it cannot be told apart from the agent.
 *
 * A direct visit has no agent at all, whatever its appointment says.
 */
export function agentOf(
  v: { agencyId: string | null; agencyStaffId?: string | null; appointmentId?: string | null },
  staffName: Map<string, string>,
  apptContact: Map<string, string | null>,
): string | null {
  if (!v.agencyId) return null;
  const staff = v.agencyStaffId ? clean(staffName.get(v.agencyStaffId)) : null;
  if (staff) return staff;
  return v.appointmentId ? clean(apptContact.get(v.appointmentId)) : null;
}

/**
 * A one-day report reads as an agenda (earliest first); a longer range puts the latest first, so
 * the visible top of a long list is the recent activity. Ties keep a stable order by id.
 */
export function sortActivityRows<T extends { at: Date; id: string }>(rows: T[], multiDay: boolean): T[] {
  const dir = multiDay ? -1 : 1;
  return [...rows].sort((a, b) => (new Date(a.at).getTime() - new Date(b.at).getTime()) * dir || a.id.localeCompare(b.id));
}
