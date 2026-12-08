/**
 * The eight types of report (owner, 2026-12-08: "to be or call or text or new customer by agency, we
 * visit the agency office, or old customer, agency visit, orientation, new agency").
 *
 * One list for every place that asks "what kind of report is this": the selector on an activity, the
 * Category column of Activity Plan, Add Visit, the Visits filter. The browser's copy of
 * api/src/common/report-types.ts; api/test/visit/report-types.spec.ts holds the two together.
 * No React and no imports here, so the rules can be read and tested without a page.
 *
 * On an activity a type is stored as a workflow template, and Call / Text as one template plus which
 * of the two. In Add Visit the types where somebody CAME TO US are office visits, and the types where
 * WE made contact (Call, Text, We Visit the Agency Office) are activities.
 */

export interface ReportType {
  /** The value of the Visits filter and of Add Visit. */
  key: string;
  label: string;
  /** One line under the choice: which side moved, so two similar names cannot be mixed up. */
  hint: string;
  /** The activity's `workflowTemplate`. */
  template: string;
  callOrText?: 'call' | 'text';
  /** Add Visit: we made contact, so it is saved as an activity and not as an office visitor. */
  weWent?: boolean;
}

export const REPORT_TYPES: readonly ReportType[] = [
  { key: 'call', label: 'Call', hint: 'We called the agency', template: 'call_appointment', callOrText: 'call', weWent: true },
  { key: 'text', label: 'Text', hint: 'We sent the agency a message', template: 'call_appointment', callOrText: 'text', weWent: true },
  { key: 'new_customer_by_agency', label: 'New Customer by Agency', hint: 'The agency brought us a new customer', template: 'new_customer_by_agency' },
  { key: 'we_visit', label: 'We Visit the Agency Office', hint: 'We went to the agency', template: 'routine_visit', weWent: true },
  { key: 'old_customer', label: 'Old Customer', hint: 'A customer who already knows us', template: 'old_customer' },
  { key: 'agency_visit', label: 'Agency Visit', hint: 'The agency came to us', template: 'agency_visits_us' },
  { key: 'orientation', label: 'Orientation', hint: 'We presented the projects to the agency', template: 'orientation' },
  { key: 'new_agency', label: 'New Agency', hint: 'An agency that is new to us', template: 'new_agency' },
];

export type TypedPlan = {
  workflowTemplate?: string | null; communicationType?: string | null; plannedCommunicationType?: string | null;
};

const saidOf = (p: TypedPlan): 'call' | 'text' | null =>
  ([p.communicationType, p.plannedCommunicationType].find((v) => v === 'call' || v === 'text') as 'call' | 'text' | undefined) ?? null;

export function reportTypeByKey(key?: string | null): ReportType | null {
  return REPORT_TYPES.find((t) => t.key === key) ?? null;
}

/**
 * The type an activity is filed under. `null` for a Call / Text nobody has said which of the two, for
 * the four earlier templates, and for an activity with no template: none of them is guessed.
 */
export function planReportType(p: TypedPlan): ReportType | null {
  if (!p.workflowTemplate) return null;
  if (p.workflowTemplate === 'call_appointment') return reportTypeByKey(saidOf(p));
  return REPORT_TYPES.find((t) => t.template === p.workflowTemplate) ?? null;
}

/** What to print for an activity: its type, "Call / Text" when neither is known, '' when it has none. */
export function planTypeLabel(p: TypedPlan): string {
  return planReportType(p)?.label ?? (p.workflowTemplate === 'call_appointment' ? 'Call / Text' : '');
}

/** Templates from before the eight types. A plan on one keeps its name until somebody changes it. */
const EARLIER_TEMPLATES: Record<string, string> = {
  onboarding: 'New Agency Onboarding', call_followup: 'Call Follow-up', bring_customer: 'Bring Customer', training: 'Training / Event',
};
/** The Category of a plan in Activity Plan: its type, or the earlier template it was made with. */
export function planCategoryLabel(p: TypedPlan): string {
  return planTypeLabel(p) || EARLIER_TEMPLATES[p.workflowTemplate ?? ''] || '';
}

/** Types finished by their report alone: no check-in to make and no call to record. */
export function isReportOnly(template?: string | null): boolean {
  return REPORT_TYPES.some((t) => !t.weWent && t.template === template);
}

/** The values of a filter that keys on the template, where Call and Text are one. */
export const TEMPLATE_FILTERS: readonly { value: string; label: string }[] = [
  { value: 'routine_visit', label: 'We Visit the Agency Office' },
  { value: 'call_appointment', label: 'Call / Text' },
  ...REPORT_TYPES.filter((t) => !t.weWent).map((t) => ({ value: t.template, label: t.label })),
];

/**
 * How a "came to us" type of Add Visit answers the Office Visit questions - how they arrived, new or
 * old customer, did the agency bring one. Those answers are what the Activity Report, Today's
 * Appointments and the Agency Score count, so a visit saved here counts like one saved there.
 */
export function officeVisitAnswers(key: string, appointment: 'with' | 'without' | ''): {
  purpose: string; customerKind?: string; broughtCustomer?: string;
} | null {
  const arrived = appointment === 'without' ? 'agency_no_appointment' : 'agency_appointment';
  switch (key) {
    case 'new_customer_by_agency': return { purpose: arrived, broughtCustomer: 'yes', customerKind: 'new' };
    case 'agency_visit': return { purpose: arrived, broughtCustomer: 'no' };
    case 'orientation': return { purpose: `${arrived},orientation`, broughtCustomer: 'no' };
    case 'old_customer': return { purpose: 'old_customer', customerKind: 'existing' };
    case 'new_agency': return { purpose: 'new_agency' };
    default: return null;
  }
}

/** The types where the agency arrived, so it matters whether it had an appointment. */
export const ASKS_APPOINTMENT: readonly string[] = ['new_customer_by_agency', 'agency_visit', 'orientation'];
