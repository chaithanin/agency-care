/**
 * Activity KINDS — the single vocabulary for "what kind of activity is this plan / visit".
 *
 * Before this existed "Call / Text" was ONE combined template, so a seller could not tell a call we
 * made from a call the agency made to us, nor a text from a call. Each kind below has its own plan
 * wording and report wording, but they all run on the existing workflow templates:
 *   - remote kinds (call / text, outbound or inbound) → `call_appointment`  (Plan → Call/Text → Report → Next Action)
 *   - everything else                                  → `routine_visit`     (Plan → Check-in → Activity → Check-out → Report → Next Action)
 *
 * ADDITIVE: `activityKind` is a new nullable column. Rows written before it exist keep working —
 * `kindOf()` derives their kind from the template + communicationType, so nothing is rewritten.
 *
 * The web app mirrors this table in `web/src/constants/activityKinds.ts`; `activity-kinds.spec.ts`
 * fails when the two drift apart.
 */

export const ACTIVITY_KINDS = [
  'call_agency',
  'text_agency',
  'agency_called_us',
  'agency_texted_us',
  'new_customer_by_agency',
  'visit_agency_office',
  'old_customer',
  'agency_visits_us',
  'orientation',
  'new_agency',
  'walk_in_customer',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface ActivityKindDef {
  key: ActivityKind;
  label: string;
  labelTh: string;
  /** which workflow template runs this kind */
  template: 'call_appointment' | 'routine_visit';
  /** remote kinds only */
  channel?: 'call' | 'text';
  direction?: 'outbound' | 'inbound';
  /** office_visits.visitType the kind is filed under (Add Visit dialog) */
  visitType: 'agency_visit' | 'site_visit' | 'customer_visit' | 'other';
  /** the meeting involves a customer (shows customer fields) */
  customer: boolean;
}

export const ACTIVITY_KIND_DEFS: Record<ActivityKind, ActivityKindDef> = {
  call_agency:            { key: 'call_agency', label: 'Call Agency', labelTh: 'โทรหา Agency', template: 'call_appointment', channel: 'call', direction: 'outbound', visitType: 'agency_visit', customer: false },
  text_agency:            { key: 'text_agency', label: 'Text Agency', labelTh: 'ส่งข้อความหา Agency', template: 'call_appointment', channel: 'text', direction: 'outbound', visitType: 'agency_visit', customer: false },
  agency_called_us:       { key: 'agency_called_us', label: 'Agency Called Us', labelTh: 'Agency โทรหาเรา', template: 'call_appointment', channel: 'call', direction: 'inbound', visitType: 'agency_visit', customer: false },
  agency_texted_us:       { key: 'agency_texted_us', label: 'Agency Texted Us', labelTh: 'Agency ส่งข้อความหาเรา', template: 'call_appointment', channel: 'text', direction: 'inbound', visitType: 'agency_visit', customer: false },
  new_customer_by_agency: { key: 'new_customer_by_agency', label: 'New Customer by Agency', labelTh: 'Agency พาลูกค้าใหม่มา', template: 'routine_visit', visitType: 'customer_visit', customer: true },
  visit_agency_office:    { key: 'visit_agency_office', label: 'We Visit the Agency Office', labelTh: 'เราไปเยี่ยมออฟฟิศ Agency', template: 'routine_visit', visitType: 'agency_visit', customer: false },
  old_customer:           { key: 'old_customer', label: 'Old Customer', labelTh: 'ลูกค้าเก่า', template: 'routine_visit', visitType: 'customer_visit', customer: true },
  agency_visits_us:       { key: 'agency_visits_us', label: 'Agency Visits Us', labelTh: 'Agency มาเยี่ยมเรา', template: 'routine_visit', visitType: 'agency_visit', customer: false },
  orientation:            { key: 'orientation', label: 'Orientation', labelTh: 'Orientation (แนะนำโครงการให้ Agency)', template: 'routine_visit', visitType: 'agency_visit', customer: false },
  new_agency:             { key: 'new_agency', label: 'New Agency', labelTh: 'Agency ใหม่ (Onboarding)', template: 'routine_visit', visitType: 'agency_visit', customer: false },
  walk_in_customer:       { key: 'walk_in_customer', label: 'Walk-in Customer', labelTh: 'ลูกค้า Walk-in', template: 'routine_visit', visitType: 'customer_visit', customer: true },
};

export function isActivityKind(v: unknown): v is ActivityKind {
  return typeof v === 'string' && (ACTIVITY_KINDS as readonly string[]).includes(v);
}

/** Kinds that run on the Call / Text workflow. */
export const REMOTE_KINDS: ActivityKind[] = ACTIVITY_KINDS.filter((k) => ACTIVITY_KIND_DEFS[k].template === 'call_appointment');

/**
 * The kind of a plan. A stored `activityKind` wins; otherwise it is derived so legacy rows (made
 * when "Call / Text" was one combined type) still read correctly:
 *   call_appointment + communicationType=call → Call Agency, =text → Text Agency
 *   call_appointment with nothing recorded yet  → null (the seller has not chosen call vs text)
 *   onboarding                                  → New Agency
 *   bring_customer                              → New Customer by Agency
 *   anything else                               → Visit the Agency Office
 */
export function kindOf(p: {
  activityKind?: string | null;
  workflowTemplate?: string | null;
  communicationType?: string | null;
}): ActivityKind | null {
  if (isActivityKind(p.activityKind)) return p.activityKind;
  switch (p.workflowTemplate) {
    case 'call_appointment':
    case 'call_followup':
      return p.communicationType === 'call' ? 'call_agency' : p.communicationType === 'text' ? 'text_agency' : null;
    case 'onboarding':
      return 'new_agency';
    case 'bring_customer':
      return 'new_customer_by_agency';
    case 'training':
      return 'orientation';
    default:
      return 'visit_agency_office';
  }
}

export function labelOf(kind: string | null | undefined): string {
  return isActivityKind(kind) ? ACTIVITY_KIND_DEFS[kind].label : 'Activity';
}

/** What the kind implies for the workflow row: its template and, for remote kinds, the channel. */
export function planFieldsFor(kind: ActivityKind): { workflowTemplate: string; communicationType?: 'call' | 'text' } {
  const d = ACTIVITY_KIND_DEFS[kind];
  return { workflowTemplate: d.template, ...(d.channel ? { communicationType: d.channel } : {}) };
}

/**
 * The kind of the FOLLOW-UP plan a Next Action creates. "Call again" is always an outbound call by us;
 * an inbound kind (they called / texted / visited us) becomes the outbound equivalent, because the
 * next step is ours; a walk-in who returns is an old customer.
 */
export function nextKindFor(current: ActivityKind | null, nextActionType: string): ActivityKind {
  switch (nextActionType) {
    case 'call_again': return current === 'text_agency' || current === 'agency_texted_us' ? 'text_agency' : 'call_agency';
    case 'visit_again': return 'visit_agency_office';
    case 'bring_customer': return 'new_customer_by_agency';
    case 'training': return 'orientation';
  }
  switch (current) {
    case 'agency_called_us': return 'call_agency';
    case 'agency_texted_us': return 'text_agency';
    case 'agency_visits_us': return 'visit_agency_office';
    case 'walk_in_customer': return 'old_customer';
    case null: return 'visit_agency_office';
    default: return current;
  }
}
