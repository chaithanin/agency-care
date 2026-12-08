/**
 * The Key Activity of each Sale Plan item (owner, 2026-12-05: "fix key activities search, it cannot
 * search by customer, or agency office visit, or visit us, or any of our main topic").
 *
 * Each source used to hand over one raw field as its key - a plan's `actionType`, a task's `tag`,
 * an appointment's `meetingType` - so the topics the business works by never lined up:
 *
 *   - a "Visit us" or "Bring customer" appointment keeps that kind in `apptType`, and was filed
 *     under its meetingType (project_presentation...), never under visit_us / bring_customer
 *   - a plan made from the Bring Customer or Visit Us template kept the template's actionType ("visit")
 *   - office visits (an agency or a customer at our office) were not in Sale Plan at all
 *
 * An item now carries every key that is true of it: a Visit Us appointment for an orientation is
 * both `visit_us` and `orientation`, and ticking either finds it. Keys are lower_snake_case
 * so "Visit Us", "visit us" and "visit_us" are one key.
 *
 * This module imports only the table of report types, so a test can load it.
 */
import { REPORT_ONLY_KEYS, REPORT_ONLY_TYPES } from '../common/report-types';

/** "Visit Us" / "visit-us" / " visit_us " -> "visit_us". Empty for nothing. */
export function keyOf(raw?: string | null): string {
  return String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/_+/g, '_');
}

const uniq = (keys: string[]) => [...new Set(keys.filter(Boolean))];

/** A visit plan's template says what it is; it was chosen on purpose, so it comes first. */
const PLAN_TEMPLATE_KEY: Record<string, string> = {
  bring_customer: 'bring_customer',
  visit_us: 'visit_us',
  call_appointment: 'call',
  call_followup: 'call',
  line_followup: 'line',
  routine_visit: 'visit',
  visit_agency: 'visit',
  onboarding: 'onboarding',
  training: 'training',
  event: 'event',
  ...Object.fromEntries(REPORT_ONLY_KEYS.map((k) => [k, REPORT_ONLY_TYPES[k].saleKey])),
};

export function planKeys(p: { workflowTemplate?: string | null; actionType?: string | null }): string[] {
  const keys = uniq([PLAN_TEMPLATE_KEY[keyOf(p.workflowTemplate)] ?? '', keyOf(p.actionType)]);
  return keys.length ? keys : ['visit'];
}

/** Old-form appointments: the Matrix's U / V / C / B live in `apptType` (agency-matrix.service). */
const APPT_TYPE_KEY: Record<string, string> = {
  showroom: 'visit_us',
  bring_customer: 'bring_customer',
  site_visit: 'visit',
  call: 'call',
};

export function appointmentKeys(a: { apptType?: string | null; meetingType?: string | null }): string[] {
  const keys = uniq([APPT_TYPE_KEY[keyOf(a.apptType)] ?? keyOf(a.apptType), keyOf(a.meetingType)]);
  return keys.length ? keys : ['visit_us'];
}

export function taskKeys(t: { tag?: string | null }): string[] {
  return uniq([keyOf(t.tag) || 'task']);
}

/**
 * An office visit is someone at our office. With an agency it is the agency visiting us (`visit_us`),
 * and `bring_customer` when the agency brought one; otherwise it is a customer's visit (`customer`).
 * `scope` is the server's own classification (office-visit/activity-scope.ts).
 */
export function officeVisitKeys(o: { purpose?: string | null }, scope: 'agency' | 'customer' | 'unclassified'): string[] {
  const parts = String(o.purpose ?? '').split(',').map((s) => keyOf(s)).filter(Boolean);
  const keys = ['office_visit'];
  if (scope === 'agency') keys.push('visit_us');
  if (scope === 'customer') keys.push('customer');
  if (parts.includes('agency_brings') || parts.includes('agency_appointment')) keys.push('bring_customer');
  return uniq(keys);
}
