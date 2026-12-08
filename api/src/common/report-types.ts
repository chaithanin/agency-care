/**
 * The types of report a salesperson files an activity under (owner, 2026-12-08, on the Template
 * dropdown of a completed Call / Text and on the Visit Type of Add Visit: "to be or call or text or
 * new customer by agency, we visit the agency office, or old customer, agency visit, orientation,
 * new agency").
 *
 * The dropdown offered two values, Visit Agency and Call / Text, so a report about a customer an
 * agency brought had to be filed as a call. Later that day she asked for the direction too: "don't put
 * together call / text ... or we call or call us, text them, text us". The ten types are:
 *
 *   Call Agency, Text Agency    the Call / Text plan (`call_appointment`), one of the two: WE made contact
 *   We Visit the Agency Office  the Visit Agency plan (`routine_visit`) - GPS check-in, photo, check-out
 *   the other seven             the REPORT-ONLY types below, with the agency calling or texting US
 *
 * A report-only type is work that did not happen at the agency's office and was not a call: it has
 * no check-in and no call to record, so its steps are Plan, Report, Next Action. Its key is stored in
 * `VisitPlan.workflowTemplate`, a free text column, so nothing in the database changes shape.
 *
 * Every screen that counts or names a plan asks this one table, because a type that only the
 * dropdown knew would be counted as a visit to the agency everywhere else:
 *
 *   kind      the shared activity vocabulary (common/activity-label.ts): the Home feed, and the
 *             WE VISIT THEM / VISIT US / CALL / TEXT / BRING CUSTOMER columns of the dashboard
 *   matrix    the Agency Matrix letter
 *   category  the Activity Calendar category (appointment/activity-category.ts)
 *   saleKey   the Sale Plan key activity (scheduling/sale-plan-keys.rules.ts)
 *   column    the Sale Activity report column (report.service.ts)
 *
 * This module imports nothing, so a test can load it. The web has its own copy of the keys and
 * labels in web/src/utils/reportTypes.ts; test/visit/report-types.spec.ts holds the two together.
 */

export const REPORT_ONLY_TYPES = {
  new_customer_by_agency: {
    label: 'New Customer by Agency',
    kind: 'bring_customer', matrix: 'bring_customer', category: 'bring_customer', saleKey: 'bring_customer', column: 'agency_brings_client',
  },
  old_customer: {
    label: 'Old Customer',
    kind: 'other', matrix: 'other', category: 'customer_visit', saleKey: 'customer', column: 'customer',
  },
  agency_visits_us: {
    label: 'Agency Visits Us',
    kind: 'visit_us', matrix: 'visit_us', category: 'agency_visit', saleKey: 'visit_us', column: 'other',
  },
  orientation: {
    label: 'Orientation',
    kind: 'event', matrix: 'other', category: 'training', saleKey: 'orientation', column: 'orientation',
  },
  new_agency: {
    label: 'New Agency',
    kind: 'other', matrix: 'other', category: 'agency_visit', saleKey: 'new_agency', column: 'other',
  },
  // The agency contacted us. Not `call`: that kind is the calls and texts WE made, which is what the
  // CALL and TEXT columns, the call target and the Matrix's C count.
  agency_called_us: {
    label: 'Agency Called Us',
    kind: 'other', matrix: 'other', category: 'call_text', saleKey: 'call', column: 'other',
  },
  agency_texted_us: {
    label: 'Agency Texted Us',
    kind: 'other', matrix: 'other', category: 'call_text', saleKey: 'line', column: 'other',
  },
} as const;

export type ReportOnlyType = keyof typeof REPORT_ONLY_TYPES;
export const REPORT_ONLY_KEYS = Object.keys(REPORT_ONLY_TYPES) as ReportOnlyType[];

/** Plan, Report, Next Action: there is no check-in to make and no call to record. */
export const REPORT_ONLY_STEPS = ['plan', 'report', 'next_action'] as const;

export function isReportOnlyType(template?: string | null): template is ReportOnlyType {
  return Object.prototype.hasOwnProperty.call(REPORT_ONLY_TYPES, String(template ?? ''));
}

export function reportOnlyType(template?: string | null): (typeof REPORT_ONLY_TYPES)[ReportOnlyType] | null {
  return isReportOnlyType(template) ? REPORT_ONLY_TYPES[template] : null;
}

/**
 * The action a plan of this type carries when its own action is only a letter of the Matrix (or
 * nothing), or the two kinds Add Activity writes out in words. A purpose somebody wrote on the plan
 * ("Follow-up Deposit") is theirs and is not replaced.
 *
 * Without this a Call corrected to Agency Visit kept `actionType: 'call'`, and the Matrix and the
 * Sale Activity report, which read the action, went on showing the call the manager had corrected.
 */
const MATRIX_ACTIONS = ['', 'visit', 'call', 'visit_us', 'bring_customer', 'other', 'visit agency office', 'visit_agency', 'call agency'];
export function actionForType(template: string, current?: string | null): string | null {
  const now = String(current ?? '').trim().toLowerCase();
  if (!MATRIX_ACTIONS.includes(now)) return current ?? null;
  const own = reportOnlyType(template);
  if (own) return own.matrix;
  if (template === 'call_appointment') return 'call';
  if (template === 'routine_visit') return 'visit';
  return current ?? null;
}

/**
 * `VisitReport.visitType` is how the Agency Score, the Home ranking and the seller dashboard know an
 * agency brought a customer, so the report of a New Customer by Agency says it - and stops saying it
 * when the type is corrected to something else. `undefined` leaves what is stored alone.
 */
export function reportVisitType(template: string | null | undefined, stored?: string | null): string | null | undefined {
  if (template === 'new_customer_by_agency') return 'agency_brings_client';
  return stored === 'agency_brings_client' ? null : undefined;
}

/**
 * The plans of one type of the Visits page filter, or null for a type no plan has. `agency_visit` is
 * the office-visit key of the same type a plan calls `agency_visits_us`.
 */
export function planTypeWhere(type: string): Record<string, unknown> | null {
  if (type === 'we_visit') return { workflowTemplate: 'routine_visit' };
  if (type === 'call' || type === 'text') {
    // what was recorded wins over what was planned, as in planTypeLabel
    return {
      workflowTemplate: 'call_appointment',
      OR: [{ communicationType: type }, { communicationType: null, plannedCommunicationType: type }],
    };
  }
  const key = type === 'agency_visit' ? 'agency_visits_us' : type;
  return isReportOnlyType(key) ? { workflowTemplate: key } : null;
}

/** "Call Agency", "We Visit the Agency Office", "Old Customer" - the words the dropdown uses. */
export function planTypeLabel(p: {
  workflowTemplate?: string | null; communicationType?: string | null; plannedCommunicationType?: string | null;
}): string | null {
  const own = reportOnlyType(p.workflowTemplate);
  if (own) return own.label;
  if (p.workflowTemplate === 'routine_visit') return 'We Visit the Agency Office';
  if (p.workflowTemplate === 'call_appointment') {
    const said = [p.communicationType, p.plannedCommunicationType].find((v) => v === 'call' || v === 'text');
    return said === 'call' ? 'Call Agency' : said === 'text' ? 'Text Agency' : 'Call / Text';
  }
  return null;
}
