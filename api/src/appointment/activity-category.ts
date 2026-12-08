/**
 * What kind of activity an item on the Activity Calendar page is - ONE list for the whole page.
 *
 * Owner, 2026-11-18, on the Calendar tab's Category dropdown (which offered All / Visit Agency /
 * Call/Text only): "show all categories here including customer activities, customer plan
 * appointment and all". Before this the page had three meanings for one word: the dropdown keyed
 * on `VisitPlan.workflowTemplate` (two values), the Quick filter chips sent keys the server did not
 * know (site_visit, showroom, training ...) and so filtered nothing, and the calendar ignored the
 * category altogether.
 *
 * Every item the page shows is put in exactly ONE category, first rule that matches:
 *
 *   appointment, gallery    meetingMode marina_office / online_meeting / project_visit -> that mode
 *   appointment, old form   apptType site_visit -> agency_visit, call -> call_text,
 *                           bring_customer -> bring_customer; otherwise by meetingType
 *                           (MEETING_TYPE_CATEGORY below); any other meetingType -> showroom
 *   visit plan              workflowTemplate (PLAN_TEMPLATE_CATEGORY); a plan with no known
 *                           template goes by actionType (call / line / bring_customer / event,
 *                           case-insensitive); anything else -> agency_visit
 *                           a report type with no visit and no call (2026-12-08) says its own
 *                           category in common/report-types.ts: Old Customer -> customer_visit
 *   office visit            customer_visit       (calendar only)
 *   next plan               customer_next_plan   (calendar only)
 *   task                    task                 (calendar only)
 *
 * The rule exists twice on purpose and both halves are built from the SAME tables below: the
 * function that classifies an item (`appointmentCategory`, `planCategory`) and the Prisma `where`
 * that selects a category (`appointmentCategoryWhere`, `planCategoryWhere`). The list is paged on
 * the server, so it has to be a `where`; the calendar filters in code, so it uses the function.
 * test/appointment/activity-category.spec.ts evaluates the `where` against the function on every
 * kind of row, so the two cannot drift.
 *
 * The web keeps the keys and labels in web/src/utils/activityCategory.ts (the api cannot import
 * from web, nor web from api); the same spec checks that the two lists are identical.
 *
 * This module imports only the table of report types, so a test can load it.
 */
import { REPORT_ONLY_KEYS, REPORT_ONLY_TYPES } from '../common/report-types';

export type ActivitySource = 'appointment' | 'site_visit' | 'office_visit' | 'task' | 'next_plan';

export const ACTIVITY_CATEGORIES = [
  { key: 'marina_office', label: 'Visit Marina Office', sources: ['appointment'] },
  { key: 'online_meeting', label: 'Online Meeting', sources: ['appointment'] },
  { key: 'project_visit', label: 'Project Visit', sources: ['appointment'] },
  { key: 'showroom', label: 'Showroom Meeting', sources: ['appointment'] },
  { key: 'agency_visit', label: 'Visit Agency', sources: ['appointment', 'site_visit'] },
  { key: 'call_text', label: 'Call / Text', sources: ['appointment', 'site_visit'] },
  { key: 'bring_customer', label: 'Bring Customer', sources: ['appointment', 'site_visit'] },
  { key: 'training', label: 'Training / Event', sources: ['appointment', 'site_visit'] },
  { key: 'contract', label: 'Contract', sources: ['appointment'] },
  { key: 'marketing', label: 'Marketing', sources: ['appointment'] },
  { key: 'follow_up', label: 'Follow-up', sources: ['appointment'] },
  { key: 'customer_visit', label: 'Customer Visit', sources: ['office_visit', 'site_visit'] },
  { key: 'customer_next_plan', label: 'Customer Next Plan', sources: ['next_plan'] },
  { key: 'task', label: 'Task', sources: ['task'] },
] as const satisfies readonly { key: string; label: string; sources: readonly ActivitySource[] }[];

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number]['key'];

const KEYS: readonly string[] = ACTIVITY_CATEGORIES.map((c) => c.key);

/** Gallery appointments: the meeting mode IS the category. */
export const GALLERY_MODE_CATEGORY: Record<string, ActivityCategory> = {
  marina_office: 'marina_office',
  online_meeting: 'online_meeting',
  project_visit: 'project_visit',
};

/** Old-form appointments: these apptTypes decide on their own (the Matrix's V / C / B). */
export const APPT_TYPE_CATEGORY: Record<string, ActivityCategory> = {
  site_visit: 'agency_visit',
  call: 'call_text',
  bring_customer: 'bring_customer',
};

/** Old-form appointments of any other apptType (showroom): by meetingType. Unlisted -> showroom. */
export const MEETING_TYPE_CATEGORY: Record<string, ActivityCategory> = {
  training: 'training',
  orientation: 'training',
  'Internal Training': 'training',
  'Orientation New Agency Only': 'training',
  contract: 'contract',
  sign_contract: 'contract',
  sign_reservation: 'contract',
  'Sign Agency Agreement': 'contract',
  marketing: 'marketing',
  campaign: 'marketing',
  follow_up: 'follow_up',
  'Follow-up Deposit': 'follow_up',
  'Follow-up Holding Unit': 'follow_up',
  'Follow-up Reservation': 'follow_up',
};

/** Visit plans: the template is chosen explicitly, so it wins (as in common/activity-label.ts). */
export const PLAN_TEMPLATE_CATEGORY: Record<string, ActivityCategory> = {
  call_appointment: 'call_text',
  call_followup: 'call_text',
  line_followup: 'call_text',
  bring_customer: 'bring_customer',
  training: 'training',
  event: 'training',
  routine_visit: 'agency_visit',
  visit_agency: 'agency_visit',
  onboarding: 'agency_visit',
  visit_us: 'agency_visit',
  other: 'agency_visit',
  ...Object.fromEntries(REPORT_ONLY_KEYS.map((k) => [k, REPORT_ONLY_TYPES[k].category])),
};

/** Visit plans with no known template: by actionType, compared case-insensitively. Unlisted -> agency_visit. */
export const PLAN_ACTION_CATEGORY: Record<string, ActivityCategory> = {
  call: 'call_text',
  line: 'call_text',
  bring_customer: 'bring_customer',
  event: 'training',
};

const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function appointmentCategory(a: { meetingMode?: string | null; apptType?: string | null; meetingType?: string | null }): ActivityCategory {
  const mode = a.meetingMode ?? '';
  if (mode && has(GALLERY_MODE_CATEGORY, mode)) return GALLERY_MODE_CATEGORY[mode];
  const type = a.apptType ?? '';
  if (has(APPT_TYPE_CATEGORY, type)) return APPT_TYPE_CATEGORY[type];
  const mt = a.meetingType ?? '';
  if (has(MEETING_TYPE_CATEGORY, mt)) return MEETING_TYPE_CATEGORY[mt];
  return 'showroom';
}

export function planCategory(p: { workflowTemplate?: string | null; actionType?: string | null }): ActivityCategory {
  const tpl = p.workflowTemplate ?? '';
  if (tpl && has(PLAN_TEMPLATE_CATEGORY, tpl)) return PLAN_TEMPLATE_CATEGORY[tpl];
  const act = (p.actionType ?? '').toLowerCase();
  if (act && has(PLAN_ACTION_CATEGORY, act)) return PLAN_ACTION_CATEGORY[act];
  return 'agency_visit';
}

/** The category of anything the calendar emits, by its sourceType. */
export function activityCategoryOf(item: {
  sourceType: string; meetingMode?: string | null; apptType?: string | null; meetingType?: string | null;
  workflowTemplate?: string | null; actionType?: string | null;
}): ActivityCategory {
  switch (item.sourceType) {
    case 'appointment': return appointmentCategory(item);
    case 'site_visit': return planCategory(item);
    case 'office_visit': return 'customer_visit';
    case 'next_plan': return 'customer_next_plan';
    case 'task': return 'task';
    default: throw new Error(`no category for source "${item.sourceType}"`);
  }
}

/** `categories` as the page sends it - a comma list of keys - cleaned: unknown keys dropped, repeats once. */
export function activityCategoryKeys(raw: string | undefined | null): ActivityCategory[] {
  return [...new Set(String(raw ?? '').split(',').map((s) => s.trim()).filter((k) => KEYS.includes(k)))] as ActivityCategory[];
}

const keysOf = (map: Record<string, ActivityCategory>, cat: ActivityCategory) =>
  Object.keys(map).filter((k) => map[k] === cat);

/**
 * The Prisma `where` for appointments in any of `cats`.
 *   null  - no category asked for: no filter
 *   false - none of these categories can be an appointment: the caller skips the query
 */
export function appointmentCategoryWhere(cats: readonly ActivityCategory[]): Record<string, unknown> | null | false {
  if (!cats.length) return null;
  const galleryModes = Object.keys(GALLERY_MODE_CATEGORY);
  const allTypes = Object.keys(APPT_TYPE_CATEGORY);
  const allMeetingTypes = Object.keys(MEETING_TYPE_CATEGORY);
  // `NOT IN` drops NULL in SQL, so "not a gallery mode" has to say "or no mode at all" explicitly.
  const oldForm = { OR: [{ meetingMode: null }, { meetingMode: { notIn: galleryModes } }] };
  const byMeetingType = { apptType: { notIn: allTypes } }; // apptType is NOT NULL
  const parts: Record<string, unknown>[] = [];
  for (const cat of cats) {
    for (const mode of keysOf(GALLERY_MODE_CATEGORY, cat)) parts.push({ meetingMode: mode });
    const types = keysOf(APPT_TYPE_CATEGORY, cat);
    if (types.length) parts.push({ AND: [oldForm, { apptType: { in: types } }] });
    const mts = keysOf(MEETING_TYPE_CATEGORY, cat);
    if (mts.length) parts.push({ AND: [oldForm, byMeetingType, { meetingType: { in: mts } }] });
    if (cat === 'showroom') parts.push({ AND: [oldForm, byMeetingType, { meetingType: { notIn: allMeetingTypes } }] });
  }
  return parts.length ? { OR: parts } : false;
}

/** The Prisma `where` for visit plans in any of `cats` - null / false as above. */
export function planCategoryWhere(cats: readonly ActivityCategory[]): Record<string, unknown> | null | false {
  if (!cats.length) return null;
  const allTemplates = Object.keys(PLAN_TEMPLATE_CATEGORY);
  const allActions = Object.keys(PLAN_ACTION_CATEGORY);
  const noKnownTemplate = { OR: [{ workflowTemplate: null }, { workflowTemplate: { notIn: allTemplates } }] };
  const actionIs = (v: string) => ({ actionType: { equals: v, mode: 'insensitive' } });
  const parts: Record<string, unknown>[] = [];
  for (const cat of cats) {
    const tpls = keysOf(PLAN_TEMPLATE_CATEGORY, cat);
    if (tpls.length) parts.push({ workflowTemplate: { in: tpls } });
    const acts = keysOf(PLAN_ACTION_CATEGORY, cat);
    if (acts.length) parts.push({ AND: [noKnownTemplate, { OR: acts.map(actionIs) }] });
    if (cat === 'agency_visit') {
      // the fallback: no known template and no listed action - a NULL action included, explicitly
      parts.push({ AND: [noKnownTemplate, { OR: [{ actionType: null }, { AND: allActions.map((v) => ({ NOT: actionIs(v) })) }] }] });
    }
  }
  return parts.length ? { OR: parts } : false;
}
