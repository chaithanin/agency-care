// #activity-overhaul — the activity KIND vocabulary shared by every place plans/visits are shown
// (Action Plan list, plan detail, Calendar, My Day, Dashboard tables, Add Visit).
// MIRROR of api/src/visit/activity-kinds.ts — api/src/visit/activity-kinds.spec.ts fails when they drift.

export type ActivityKind =
  | 'call_agency' | 'text_agency' | 'agency_called_us' | 'agency_texted_us'
  | 'new_customer_by_agency' | 'visit_agency_office' | 'old_customer' | 'agency_visits_us'
  | 'orientation' | 'new_agency' | 'walk_in_customer';

export interface ActivityKindDef {
  key: ActivityKind;
  label: string;
  labelTh: string;
  template: 'call_appointment' | 'routine_visit';
  channel?: 'call' | 'text';
  direction?: 'outbound' | 'inbound';
  visitType: 'agency_visit' | 'site_visit' | 'customer_visit' | 'other';
  customer: boolean;
  /** MUI palette colour used for chips everywhere */
  color: 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'error' | 'default';
  emoji: string;
}

export const ACTIVITY_KIND_LIST: ActivityKindDef[] = [
  { key: 'call_agency', label: 'Call Agency', labelTh: 'โทรหา Agency', template: 'call_appointment', channel: 'call', direction: 'outbound', visitType: 'agency_visit', customer: false, color: 'info', emoji: '📞' },
  { key: 'text_agency', label: 'Text Agency', labelTh: 'ส่งข้อความหา Agency', template: 'call_appointment', channel: 'text', direction: 'outbound', visitType: 'agency_visit', customer: false, color: 'info', emoji: '💬' },
  { key: 'agency_called_us', label: 'Agency Called Us', labelTh: 'Agency โทรหาเรา', template: 'call_appointment', channel: 'call', direction: 'inbound', visitType: 'agency_visit', customer: false, color: 'secondary', emoji: '📲' },
  { key: 'agency_texted_us', label: 'Agency Texted Us', labelTh: 'Agency ส่งข้อความหาเรา', template: 'call_appointment', channel: 'text', direction: 'inbound', visitType: 'agency_visit', customer: false, color: 'secondary', emoji: '📩' },
  { key: 'new_customer_by_agency', label: 'New Customer by Agency', labelTh: 'Agency พาลูกค้าใหม่มา', template: 'routine_visit', visitType: 'customer_visit', customer: true, color: 'success', emoji: '🧑‍💼' },
  { key: 'visit_agency_office', label: 'We Visit the Agency Office', labelTh: 'เราไปเยี่ยมออฟฟิศ Agency', template: 'routine_visit', visitType: 'agency_visit', customer: false, color: 'primary', emoji: '🏢' },
  { key: 'old_customer', label: 'Old Customer', labelTh: 'ลูกค้าเก่า', template: 'routine_visit', visitType: 'customer_visit', customer: true, color: 'warning', emoji: '🤝' },
  { key: 'agency_visits_us', label: 'Agency Visits Us', labelTh: 'Agency มาเยี่ยมเรา', template: 'routine_visit', visitType: 'agency_visit', customer: false, color: 'primary', emoji: '🚪' },
  { key: 'orientation', label: 'Orientation', labelTh: 'Orientation (แนะนำโครงการให้ Agency)', template: 'routine_visit', visitType: 'agency_visit', customer: false, color: 'warning', emoji: '🎓' },
  { key: 'new_agency', label: 'New Agency', labelTh: 'Agency ใหม่ (Onboarding)', template: 'routine_visit', visitType: 'agency_visit', customer: false, color: 'success', emoji: '🆕' },
  { key: 'walk_in_customer', label: 'Walk-in Customer', labelTh: 'ลูกค้า Walk-in', template: 'routine_visit', visitType: 'customer_visit', customer: true, color: 'success', emoji: '🚶' },
];

export const ACTIVITY_KINDS: Record<ActivityKind, ActivityKindDef> = Object.fromEntries(
  ACTIVITY_KIND_LIST.map((d) => [d.key, d]),
) as Record<ActivityKind, ActivityKindDef>;

export const REMOTE_KIND_LIST = ACTIVITY_KIND_LIST.filter((d) => d.template === 'call_appointment');

export function isActivityKind(v: unknown): v is ActivityKind {
  return typeof v === 'string' && v in ACTIVITY_KINDS;
}

/** Same derivation the API uses for rows written before `activityKind` existed. */
export function kindOf(p: { activityKind?: string | null; workflowTemplate?: string | null; communicationType?: string | null }): ActivityKind | null {
  if (isActivityKind(p.activityKind)) return p.activityKind;
  switch (p.workflowTemplate) {
    case 'call_appointment': case 'call_followup':
      return p.communicationType === 'call' ? 'call_agency' : p.communicationType === 'text' ? 'text_agency' : null;
    case 'onboarding': return 'new_agency';
    case 'bring_customer': return 'new_customer_by_agency';
    case 'training': return 'orientation';
    default: return 'visit_agency_office';
  }
}

export function kindLabel(kind: string | null | undefined, lang: 'en' | 'th' = 'en'): string {
  if (!isActivityKind(kind)) return lang === 'th' ? 'กิจกรรม' : 'Activity';
  return lang === 'th' ? ACTIVITY_KINDS[kind].labelTh : ACTIVITY_KINDS[kind].label;
}

/** projects-shown options (4b) */
export type ProjectsShownMode = 'none' | 'one' | 'several';
