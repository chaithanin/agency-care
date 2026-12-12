import { businessToday, shiftYmd } from './today';

/**
 * The follow-up report of an online deal (owner, 2026-12-09, 53.jpg). The server decides:
 * api/src/deals/online-follow-up.rules.ts. These say the same before Save is pressed, so the seller is
 * not refused after writing the report. A location typed in Thai is checked by the server only.
 */

export type TickKey = 'photosVideos' | 'appointmentSet' | 'benefitsExplained';
export type DayState = 'done' | 'due' | 'missed' | 'upcoming';

/** GET /deal-follow-up/:dealId */
export type FollowUpPlanView = { online: false } | {
  online: true;
  dealId: string;
  leadId: string;
  customerName: string;
  onlineChannel: string | null;
  saleId: string | null;
  plan: { start: string; sellerId: string | null; today: number | null; days: { day: number; date: string; state: DayState }[] } | null;
  checklist: { key: TickKey; label: string; done: boolean }[];
  location: string | null;
  nationality: string | null;
  missing: ('location' | 'nationality')[];
  needsAppointment: boolean;
  inPattayaOrBangkok: boolean;
  appointment: { id: string; apptNo: string; date: string; startTime: string; status: string } | null;
  nextFollowUp: { earliest: string; mustBe: string | null };
};
export type OnlinePlanView = Extract<FollowUpPlanView, { online: true }>;

export interface ReportForm {
  note: string;
  date: string;
  time: string;
  ticks: Record<TickKey, boolean>;
  location: string;
  nationality: string;
  reason: string;
}

export const DAY_STATE: Record<DayState, { label: string; color: 'success' | 'warning' | 'error' | 'default' }> = {
  done: { label: 'done', color: 'success' },
  due: { label: 'due today', color: 'warning' },
  missed: { label: 'missed', color: 'error' },
  upcoming: { label: 'to come', color: 'default' },
};

export const NO_TICKS: Record<TickKey, boolean> = { photosVideos: false, appointmentSet: false, benefitsExplained: false };

/** A new form: the next follow-up on the plan's next day, or tomorrow. The time is left to choose. */
export function blankReport(v: OnlinePlanView, now: Date = new Date()): ReportForm {
  return { note: '', date: v.nextFollowUp.mustBe ?? shiftYmd(businessToday(now), 1), time: '', ticks: { ...NO_TICKS }, location: '', nationality: '', reason: '' };
}

const PATTAYA_OR_BANGKOK = /pattaya|bangkok|\bbkk\b|krung\s*thep/i;

/** Will this report need an appointment (or a reason)? The recorded place, or the one typed on the report. */
export const reportNeedsAppointment = (f: ReportForm, v: OnlinePlanView): boolean =>
  !v.appointment && (v.inPattayaOrBangkok || (v.missing.includes('location') && PATTAYA_OR_BANGKOK.test(f.location)));

/** What still stops Save, in the words of the form. Empty: it can be saved. */
export function reportMissing(f: ReportForm, v: OnlinePlanView, now: Date = new Date()): string[] {
  const out: string[] = [];
  if (!f.note.trim()) out.push('what was said');
  if (v.missing.includes('location') && !f.location.trim()) out.push("the customer's location");
  if (v.missing.includes('nationality') && !f.nationality.trim()) out.push("the customer's nationality");
  if (!f.date || f.date <= businessToday(now)) out.push('the next follow-up date, from tomorrow');
  else if (v.nextFollowUp.mustBe && f.date !== v.nextFollowUp.mustBe) out.push(`the next follow-up on ${v.nextFollowUp.mustBe}, the next day of the 3-day follow-up`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.time)) out.push('the next follow-up time');
  if (f.ticks.appointmentSet && !v.appointment) out.push('an appointment booked, or "Appointment set" unticked');
  if (reportNeedsAppointment(f, v) && !f.reason.trim()) out.push('an appointment, or why there is none');
  return out;
}

/** The body of POST /deal-follow-up/:dealId/report. */
export function reportBody(f: ReportForm, v: OnlinePlanView) {
  return {
    note: f.note.trim(),
    nextFollowUp: { date: f.date, time: f.time },
    ticks: f.ticks,
    ...(v.missing.includes('location') ? { location: f.location.trim() } : {}),
    ...(v.missing.includes('nationality') ? { nationality: f.nationality.trim() } : {}),
    ...(f.reason.trim() ? { noAppointmentReason: f.reason.trim() } : {}),
  };
}
