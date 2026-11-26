/**
 * CRM 360 — which lane a visit belongs to. Plain functions so the sorting can be tested on its own.
 *
 * Every visitor-flow number on CRM 360 is built from `office_visits`. A visit's lane comes from the
 * first token of its `purpose` (the "entry type" the office-visit form or an arrival records) plus two
 * facts Gallery Appointments added: the appointment it came from, and how the meeting was held.
 *
 *   Agency branch   With Appointment    = entry agency_appointment / agency_brings, or it came from an appointment
 *                   Without Appointment = every other agency visit
 *   Direct branch   Online   = entry online (except an old online visit whose channel was "Direct Call")
 *                   Call     = entry direct_call, or an old online visit with channel direct_call
 *                   Walk-in  = everything else without an agency
 *                   Online and Call split With / Without Appointment by the appointment link;
 *                   a walk-in has no appointment by definition.
 *
 * Old records are READ this way, never rewritten.
 */

export type MeetingMode = 'marina_office' | 'online_meeting' | 'project_visit';
export const MEETING_MODES: MeetingMode[] = ['marina_office', 'online_meeting', 'project_visit'];
export type DirectLane = 'online' | 'call' | 'walkin';

export interface LaneVisit {
  agencyId: string | null;
  purpose: string | null;
  onlineChannel: string | null;
  appointmentId?: string | null;
  meetingMode?: string | null;
  location?: string | null;
}

/** "Direct Call" used to be stored as an online channel; those visits now count in the Call lane. */
export const LEGACY_CALL_CHANNEL = 'direct_call';
const AGENCY_APPT_ENTRIES = new Set(['agency_appointment', 'agency_brings']);

export function entryOf(v: Pick<LaneVisit, 'purpose'>): string {
  return String(v.purpose ?? '').split(',')[0]?.trim() ?? '';
}

/**
 * How the meeting was held. A visit from an appointment says so; an older visit has no meeting type,
 * and was at a project if its location says project — otherwise at Marina Office.
 */
export function meetingModeOf(v: Pick<LaneVisit, 'meetingMode' | 'location'>): MeetingMode {
  if (v.meetingMode && (MEETING_MODES as string[]).includes(v.meetingMode)) return v.meetingMode as MeetingMode;
  return v.location === 'project' ? 'project_visit' : 'marina_office';
}

export function directLaneOf(v: LaneVisit): DirectLane {
  const e = entryOf(v);
  if (e === 'direct_call') return 'call';
  if (e === 'online') return (v.onlineChannel ?? '').trim() === LEGACY_CALL_CHANNEL ? 'call' : 'online';
  return 'walkin';
}

/** Came with an appointment? For an agency, its entry type also says so (visits before Gallery Appointments). */
export function withAppointment(v: LaneVisit): boolean {
  if (v.appointmentId) return true;
  return !!v.agencyId && AGENCY_APPT_ENTRIES.has(entryOf(v));
}

export type KindTally = { new: number; existing: number; blank: number };
export const emptyKind = (): KindTally => ({ new: 0, existing: 0, blank: 0 });

/** New / Existing strictly from what was recorded — an unanswered visit is counted as blank, never guessed. */
/** Which side of a New / Existing tally a visit counts on. The drill-down tags read this too. */
export function kindKeyOf(customerKind: string | null | undefined): keyof KindTally {
  return customerKind === 'new' ? 'new' : customerKind === 'existing' ? 'existing' : 'blank';
}

export function countKind(t: KindTally, customerKind: string | null | undefined): void {
  t[kindKeyOf(customerKind)]++;
}

export type ModeTally = Record<MeetingMode, number>;
export const emptyModes = (): ModeTally => ({ marina_office: 0, online_meeting: 0, project_visit: 0 });
