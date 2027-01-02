/**
 * What the Home feed's detail window says about an edit (owner, 2026-12-27, with a screenshot):
 *
 *     update Office visit
 *     What changed
 *       Note              — → —
 *       Result            — → —
 *       Problem Help      — → —
 *       … nine rows, every one of them "— → —"
 *
 * "please change it as before and dont show like this not clear information".
 *
 * An edit of an office visit (and of a few other records) kept only the NAMES of the fields it
 * changed, so every row had nothing on either side of the arrow. Three rules now:
 *
 *   1. A row with no value on either side is not a "what changed" row. Its field is named in
 *      `named` ("Fields updated: Note, Result, …"), which is all the record can say.
 *   2. An office visit edit opens with the fields it updated, then the visit itself: the same
 *      details its own card opens with, every report field included. "Open the record" goes to the
 *      visit. The owner saw both ways in a preview and chose this one for every office visit edit
 *      (2026-12-27: "the first screenshot is the correct how it should look like"), so a visit
 *      edit shows no before/after rows even when its row carries a value (Done writes `status`).
 *   3. The title says it the way the card does: "Updated an office visit", not "update Office visit".
 *
 * This module imports nothing from the database so a test can load it directly.
 */
import { isBlank } from './feed-facts.rules';
import { labelFromKey } from './pretty-value';
import { capitalise } from './feed-describe.rules';
import { officeVisitPurposeLabel } from './feed.rules';

export interface DetailChange { field: string; label: string; before: string; after: string }

/** The verbs and nouns of an audit row, as the feed card says them. */
export const AUDIT_VERB: Record<string, string> = {
  create: 'added', update: 'updated', delete: 'deleted', assign: 'assigned', unassign: 'unassigned',
  restore: 'restored', approve: 'approved', login: 'logged in', impersonate: 'impersonated',
};
export const AUDIT_ENTITY: Record<string, string> = {
  agency: 'Agency', appointment: 'Appointment', booking: 'Booking', office_visit: 'Office visit',
  customer_lead: 'Customer', plans: 'Plan', agency_location: 'Agency location',
};

/** "Updated an office visit" — the card's title and the window's. */
export function auditTitle(action: string, entity: string): string {
  const noun = String(AUDIT_ENTITY[entity] ?? entity.replace(/_/g, ' ')).toLowerCase();
  return `${capitalise(AUDIT_VERB[action] ?? action)} ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;
}

/**
 * The "What changed" rows, and the fields that were changed with no value kept.
 *
 * `top` is the row's own metadata: some writers keep the new value at the top level
 * (`{ changes: ['checklist'], checklist }`) rather than in `after`.
 */
export function splitAuditChanges(
  fields: string[],
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  top: Record<string, unknown>,
  label: (field: string) => string,
  pretty: (field: string, value: unknown) => string,
): { changes: DetailChange[]; named: string[] } {
  const changes: DetailChange[] = [];
  const named: string[] = [];
  for (const f of fields) {
    const was = before?.[f];
    const now = after?.[f] ?? top?.[f];
    if (isBlank(was) && isBlank(now)) {
      if (!named.includes(label(f))) named.push(label(f));
      continue;
    }
    changes.push({ field: f, label: label(f), before: pretty(f, was), after: pretty(f, now) });
  }
  return { changes, named };
}

/** The fields an edit changed, by name, each once: an office visit edit's "Fields updated". */
export function namedFields(fields: string[], label: (field: string) => string): string[] {
  const out: string[] = [];
  for (const f of fields) if (!out.includes(label(f))) out.push(label(f));
  return out;
}

/** Office visit fields that hold a key from a short list: shown as words ("In progress"), not the key. */
const VISIT_CHOICE_FIELDS = new Set([
  'nextPlanStatus', 'meetingMode', 'broughtCustomer', 'customerKind', 'visitType', 'location', 'status',
  'appointmentStatus', 'interestedQuota', 'onlineChannel',
]);

/** One office visit value as words: a purpose by its label, a short-list key as words. */
export function visitValueText(field: string, v: unknown, pretty: (v: unknown) => string): string {
  if (field === 'purpose' && typeof v === 'string') return officeVisitPurposeLabel(v) || pretty(v);
  if (VISIT_CHOICE_FIELDS.has(field) && typeof v === 'string' && /^[a-z0-9]+(_[a-z0-9]+)*$/.test(v)) return labelFromKey(v);
  return pretty(v);
}

/** The labels an office visit's report fields go by on its own form. */
export const VISIT_FIELD_LABEL: Record<string, string> = {
  problemHelp: 'Problem / help', nextPlanStatus: 'Next plan status', nextVisitDate: 'Next visit date',
  nextVisitTime: 'Next visit time', interestedProjects: 'Projects presented', interestedQuota: 'Interested quota',
  nextAction: 'Next action', reportStatus: 'Report status', saleIds: 'Sales', saleId: 'Sales',
  agencyId: 'Agency', followUpResponsibleId: 'Follow-up by', followUpRequired: 'Follow-up needed',
  customerName: 'Customer', customerPhone: 'Phone', visitAt: 'Visit time', closerId: 'Closer',
  agencyStaffId: 'Agent met', projectId: 'Project', visitProjectIds: 'Projects visited', bookingId: 'Deal',
};

export interface VisitForDetail {
  visitNo?: string | null; customerName?: string | null; customerPhone?: string | null; status?: string | null;
  location?: string | null; locationDetail?: string | null; meetingMode?: string | null; customerKind?: string | null;
  broughtCustomer?: string | null; note?: string | null; result?: string | null; problemHelp?: string | null;
  feedback?: string | null; nextAction?: string | null; nextPlanStatus?: string | null; nextVisitDate?: Date | null;
  nextVisitTime?: string | null; interestedProjects?: string[] | null; interestedQuota?: string | null;
}

/**
 * The visit's details, in the order its form asks for them; the empty ones left out, except the
 * few a reader looks for even when they are empty.
 */
export function officeVisitContext(
  o: VisitForDetail,
  agency: { name?: string | null; code?: string | null } | null,
  sales: string | null,
  photoCount: number,
): Record<string, string> {
  const text = (field: string, v: unknown) => visitValueText(field, v, (x) => String(x ?? '').trim());
  const out: Record<string, string> = {};
  const put = (label: string, field: string, v: unknown) => {
    if (isBlank(v)) return;
    out[label] = Array.isArray(v) ? v.filter((x) => !isBlank(x)).join(', ') : text(field, v);
  };
  put('Visit no.', 'visitNo', o.visitNo);
  out.Customer = (o.customerName ?? '').trim() || '—';
  put('Phone', 'customerPhone', o.customerPhone);
  out.Agency = (agency?.name ?? '').trim() || '—';
  put('Agency code', 'agencyCode', agency?.code);
  out.Sales = (sales ?? '').trim() || '—';
  out.Status = o.status ? text('status', o.status) : '—';
  out.Where = [o.location ? text('location', o.location) : '', o.locationDetail ?? ''].filter((x) => x.trim()).join(' · ') || '—';
  put('Meeting mode', 'meetingMode', o.meetingMode);
  put('Customer kind', 'customerKind', o.customerKind);
  put('Brought customer', 'broughtCustomer', o.broughtCustomer);
  put('Note', 'note', o.note);
  put('Result', 'result', o.result);
  put('Problem / help', 'problemHelp', o.problemHelp);
  put('Feedback', 'feedback', o.feedback);
  put('Next plan status', 'nextPlanStatus', o.nextPlanStatus);
  put('Next action', 'nextAction', o.nextAction);
  if (o.nextVisitDate && !Number.isNaN(o.nextVisitDate.getTime())) {
    out['Next visit'] = [o.nextVisitDate.toISOString().slice(0, 10), (o.nextVisitTime ?? '').trim()].filter(Boolean).join(' ');
  } else {
    put('Next visit time', 'nextVisitTime', o.nextVisitTime);
  }
  // the Office Visit's Projects presented box (renamed from Interested Project, owner 2027-01-02)
  put('Projects presented', 'interestedProjects', o.interestedProjects);
  put('Interested quota', 'interestedQuota', o.interestedQuota);
  out.Photos = photoCount ? String(photoCount) : 'None';
  return out;
}
