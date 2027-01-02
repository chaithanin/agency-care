/**
 * Gallery Appointments — the rules, as plain functions so they can be tested without a database.
 *
 * A gallery appointment is someone booked to meet us: an Agency (bringing a customer or not) or a
 * Direct Customer (reached us Online, or by Call). It happens at Marina Office, as an Online Meeting,
 * or as a Project Visit to 1–3 projects. Walk-ins are deliberately not bookable — a walk-in is, by
 * definition, someone who came without an appointment, and is recorded as an office visit.
 *
 * Every value that later feeds CRM 360 uses the same keys as the office-visit form, so an arrival can
 * be turned into a visit without anyone re-typing it.
 */

export const MEETING_MODES = ['marina_office', 'online_meeting', 'project_visit'] as const;
export type MeetingMode = (typeof MEETING_MODES)[number];
export const MEETING_MODE_LABELS: Record<MeetingMode, string> = {
  marina_office: 'Visit Marina Office',
  online_meeting: 'Online Meeting',
  project_visit: 'Project Visit',
};

export const SOURCES = ['agency', 'direct'] as const;
export const DIRECT_CHANNELS = ['online', 'call'] as const;

/**
 * Online channels a Direct Customer can come from. "Direct Call" used to be one of these; it is now
 * its own branch (Direct Customer → Call), so it is not accepted as an online channel any more. Old
 * records that carry it are read, never rewritten.
 */
export const ONLINE_CHANNELS = [
  'facebook', 'instagram', 'google_ads', 'whatsapp', 'line', 'line_official', 'tiktok', 'telegram',
] as const;
export const LEGACY_CALL_CHANNEL = 'direct_call';

/** The office-visit purposes (web/src/api/officeVisits.ts PURPOSES) — same keys and labels, so they carry over. */
export const PURPOSE_LABELS: Record<string, string> = {
  buy_condo: 'Buy condo', payment_condo: 'Payment for condo', buy_villa: 'Buy villa', payment_villa: 'Payment for villa',
  video_call: 'Video call with Customer', orientation: 'Project Orientation', request_materials: 'Request for Marketing Materials',
  request_advertising: 'Request for Advertising Support', sign_agreement: 'Sign agency agreement', sign_vip: 'Sign VIP Offer',
  sign_reservation: 'Sign Reservation', sign_contract: 'Sign Contract', sign_transfer: 'Sign documents for Transfer Ownership',
  sign_other: 'Sign other Documents', collect_docs: 'Collect Signed Documents', meet_management: 'Meet Management',
  collect_cheque: 'Collect Cheque', submit_commission_docs: 'Submit Documents for Commission',
  make_media_project: 'Make Photo/Video for Project', collect_receipt: 'Collect Receipt',
  walk_in_viewing: 'Walk-in: just viewing units, not buying yet',
};
export const PURPOSE_KEYS = Object.keys(PURPOSE_LABELS);

export const MAX_PROJECTS = 3;
export const REASON_MAX = 1000;
export const DEFAULT_MINUTES = 60;

/** Statuses in which an appointment is still ahead of us and can be edited, postponed or cancelled. */
export const OPEN_STATUSES = ['pending', 'confirmed'];

export interface GalleryInput {
  meetingMode?: string;
  source?: string;
  agencyId?: string | null;
  directChannel?: string | null;
  onlineChannel?: string | null;
  leadId?: string | null;
  customerName?: string | null;
  contactPerson?: string | null;
  contactPhone?: string | null;
  bringsCustomer?: string | null;
  customerKind?: string | null;
  purposes?: string[];
  projectIds?: string[];
  apptDate?: string; // YYYY-MM-DD, Bangkok
  startTime?: string; // HH:mm, Bangkok
  endTime?: string | null; // HH:mm, Bangkok — defaults to start + 60 min
  saleId?: string | null;
  closerId?: string | null;
  coSaleIds?: string[];
  notes?: string | null;
}

/** What is written to the row — every field the form owns, with hidden ones cleared to null. */
export interface GalleryFields {
  meetingMode: MeetingMode;
  source: 'agency' | 'direct';
  agencyId: string | null;
  directChannel: string | null;
  onlineChannel: string | null;
  leadId: string | null;
  customerName: string | null;
  contactPerson: string | null;
  contactPhone: string | null;
  bringsCustomer: string | null;
  customerKind: string | null;
  purposes: string[];
  projectIds: string[];
  saleId: string;
  closerId: string | null;
  coSaleIds: string[];
  notes: string | null;
}

export interface GalleryTimes {
  apptDate: Date; // midnight UTC of the Bangkok date (the column is @db.Date)
  startTime: Date;
  endTime: Date;
}

const str = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t : null;
};
const ids = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()))] : [];

/**
 * Validate the booking fields and clear everything the chosen answers hide. Returns the error
 * message for the first problem, or the clean fields. Times are handled by `parseTimes`.
 */
export function cleanFields(raw: GalleryInput): { error: string } | { fields: GalleryFields } {
  const meetingMode = raw.meetingMode as MeetingMode;
  if (!MEETING_MODES.includes(meetingMode)) return { error: 'Choose the kind of meeting: Visit Marina Office, Online Meeting or Project Visit.' };
  const source = raw.source as 'agency' | 'direct';
  if (!SOURCES.includes(source)) return { error: 'Choose who is coming: an Agency or a Direct Customer.' };

  const f: GalleryFields = {
    meetingMode, source,
    agencyId: null, directChannel: null, onlineChannel: null, leadId: str(raw.leadId),
    customerName: str(raw.customerName), contactPerson: str(raw.contactPerson), contactPhone: str(raw.contactPhone),
    bringsCustomer: null, customerKind: null,
    purposes: [], projectIds: [],
    saleId: '', closerId: str(raw.closerId), coSaleIds: [],
    notes: str(raw.notes),
  };

  if (source === 'agency') {
    f.agencyId = str(raw.agencyId);
    if (!f.agencyId) return { error: 'Choose the agency.' };
    const brings = raw.bringsCustomer;
    if (brings !== 'yes' && brings !== 'no') return { error: 'Say whether the agency is bringing a customer.' };
    f.bringsCustomer = brings;
    if (brings === 'yes') {
      if (raw.customerKind !== 'new' && raw.customerKind !== 'existing') return { error: 'Say whether the customer they are bringing is new or existing.' };
      f.customerKind = raw.customerKind;
    } else {
      f.customerName = null; // no customer, nothing to name
    }
  } else {
    const channel = raw.directChannel;
    if (channel !== 'online' && channel !== 'call') return { error: 'Choose how the customer reached us: Online or Call.' };
    f.directChannel = channel;
    if (channel === 'online') {
      const oc = str(raw.onlineChannel);
      if (!oc) return { error: 'Choose the online channel.' };
      if (oc === LEGACY_CALL_CHANNEL) return { error: 'Direct Call is not an online channel any more. Choose Direct Customer → Call instead.' };
      f.onlineChannel = oc; // a known key, or the text typed for "Other"
    }
    if (!f.leadId && !f.customerName) return { error: "Pick the lead, or type the customer's name." };
    if (raw.customerKind !== 'new' && raw.customerKind !== 'existing') return { error: 'Say whether this is a new or an existing customer.' };
    f.customerKind = raw.customerKind;
  }

  f.purposes = ids(raw.purposes);
  if (!f.purposes.length) return { error: 'Choose at least one purpose.' };
  const unknown = f.purposes.find((p) => !(PURPOSE_KEYS as readonly string[]).includes(p));
  if (unknown) return { error: `Unknown purpose: ${unknown}` };

  if (meetingMode === 'project_visit') {
    f.projectIds = ids(raw.projectIds);
    if (!f.projectIds.length) return { error: 'Choose at least one project to visit.' };
    if (f.projectIds.length > MAX_PROJECTS) return { error: `Choose at most ${MAX_PROJECTS} projects.` };
  }

  const saleId = str(raw.saleId);
  if (!saleId) return { error: 'Choose the salesperson taking care of this appointment.' };
  f.saleId = saleId;
  if (f.closerId === saleId) f.closerId = null;
  f.coSaleIds = ids(raw.coSaleIds).filter((u) => u !== saleId && u !== f.closerId);

  if (f.notes && f.notes.length > 2000) return { error: 'The note is too long (2,000 characters at most).' };
  return { fields: f };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Bangkok wall-clock date + time → the instant. */
export function bangkokInstant(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+07:00`);
}

/** Today's date in Bangkok, YYYY-MM-DD. */
export function bangkokDate(now = new Date()): string {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
}

/**
 * Date and time of the appointment. `notBefore` rejects anything earlier: today for a new booking
 * (a meeting earlier today can still be entered), now for a postpone (it has to move forward).
 */
export function parseTimes(
  raw: { apptDate?: string; startTime?: string; endTime?: string | null },
  opts: { now?: Date; mustBeFuture?: boolean } = {},
): { error: string } | { times: GalleryTimes } {
  const now = opts.now ?? new Date();
  const date = raw.apptDate ?? '';
  const start = raw.startTime ?? '';
  if (!DATE_RE.test(date) || isNaN(new Date(`${date}T00:00:00.000Z`).getTime())) return { error: 'Choose the date.' };
  if (!TIME_RE.test(start)) return { error: 'Choose the time.' };
  const startAt = bangkokInstant(date, start);
  let endAt: Date;
  if (raw.endTime) {
    if (!TIME_RE.test(raw.endTime)) return { error: 'The end time is not a valid time.' };
    endAt = bangkokInstant(date, raw.endTime);
    if (endAt <= startAt) return { error: 'The end time must be after the start time.' };
  } else {
    endAt = new Date(startAt.getTime() + DEFAULT_MINUTES * 60_000);
  }
  if (opts.mustBeFuture) {
    if (startAt <= now) return { error: 'The new time has to be later than now.' };
  } else if (date < bangkokDate(now)) {
    return { error: 'The date is in the past.' };
  }
  return { times: { apptDate: new Date(`${date}T00:00:00.000Z`), startTime: startAt, endTime: endAt } };
}

/** A required free-text reason (postpone, cancel). */
export function cleanReason(v: unknown, what: string): { error: string } | { reason: string } {
  const r = str(v);
  if (!r) return { error: `Give a reason for the ${what}.` };
  if (r.length > REASON_MAX) return { error: `The reason is too long (${REASON_MAX} characters at most).` };
  return { reason: r };
}

type Comparable = string | number | boolean | null | undefined | Date | string[];
const norm = (v: Comparable): string | number | boolean | null | string[] => {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return [...v].sort();
  return v === undefined ? null : v;
};

/** What changed, as { field: [before, after] } — only fields whose value actually differs. */
export function diff(
  before: Record<string, Comparable>,
  after: Record<string, Comparable>,
): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of Object.keys(after)) {
    const b = norm(before[k]);
    const a = norm(after[k]);
    if (JSON.stringify(b) !== JSON.stringify(a)) out[k] = [b, a];
  }
  return out;
}

/** Everyone who works the appointment: the salesperson, the closer and the co-sales, each once. */
export function assignees(a: { saleId?: string | null; closerId?: string | null; coSaleIds?: string[] | null }): string[] {
  return [...new Set([a.saleId, a.closerId, ...(a.coSaleIds ?? [])].filter((x): x is string => !!x))];
}

/** "Existing" means the customer has already bought from us — a Sold Deal on the lead. */
export function defaultCustomerKind(hasSoldDeal: boolean): 'new' | 'existing' {
  return hasSoldDeal ? 'existing' : 'new';
}

/** Why an action is not allowed in the appointment's current state, or null. */
export function stateError(status: string, action: 'edit' | 'postpone' | 'cancel' | 'no_show'): string | null {
  if (OPEN_STATUSES.includes(status)) return null;
  const label: Record<string, string> = {
    cancelled: 'cancelled', no_show: 'marked as a no-show', checked_in: 'already arrived', completed: 'already completed',
  };
  const verb = { edit: 'edited', postpone: 'postponed', cancel: 'cancelled', no_show: 'marked as a no-show' }[action];
  return `This appointment was ${label[status] ?? status}, so it cannot be ${verb}.`;
}

// ── Arrival ──────────────────────────────────────────────────────────────────────

/**
 * The office-visit entry type an arrival is recorded under — the first token of `office_visits.purpose`,
 * which is what CRM 360 sorts visits by: Agency → "with appointment"; Direct → Online or Call.
 */
export function arrivalEntryType(a: { source: string | null; directChannel: string | null }): string {
  if (a.source === 'agency') return 'agency_appointment';
  return a.directChannel === 'call' ? 'direct_call' : 'online';
}

/** What the "Arrived" button says, by meeting type. */
export const ARRIVAL_LABEL: Record<MeetingMode, string> = {
  marina_office: 'Customer arrived',
  online_meeting: 'Meeting started',
  project_visit: 'Visit started',
};

export interface ArrivalInput { bringsCustomer?: string | null; customerName?: string | null; customerKind?: string | null }
export interface ArrivalConfirmed { bringsCustomer: string | null; customerName: string | null; customerKind: string | null }

/**
 * What actually happened, confirmed at the door. The booking says what was expected; the visit records
 * what happened — an agency that said "no customer" and turned up with one is counted with one.
 * Anything not sent keeps the booked answer.
 */
export function cleanArrival(
  a: { source: string | null; bringsCustomer: string | null; customerName: string | null; customerKind: string | null },
  raw: ArrivalInput,
): { error: string } | { confirmed: ArrivalConfirmed } {
  const name = raw.customerName !== undefined ? str(raw.customerName) : a.customerName;
  const kind = raw.customerKind !== undefined ? raw.customerKind : a.customerKind;
  if (a.source === 'agency') {
    const brings = raw.bringsCustomer !== undefined ? raw.bringsCustomer : a.bringsCustomer;
    if (brings !== 'yes' && brings !== 'no') return { error: 'Say whether the agency brought a customer.' };
    if (brings === 'no') return { confirmed: { bringsCustomer: 'no', customerName: null, customerKind: null } };
    if (kind !== 'new' && kind !== 'existing') return { error: 'Say whether the customer they brought is new or existing.' };
    return { confirmed: { bringsCustomer: 'yes', customerName: name, customerKind: kind } };
  }
  if (kind !== 'new' && kind !== 'existing') return { error: 'Say whether this is a new or an existing customer.' };
  return { confirmed: { bringsCustomer: null, customerName: name, customerKind: kind } };
}

export interface ArrivalSource {
  id: string;
  source: string | null;
  directChannel: string | null;
  onlineChannel: string | null;
  meetingMode: string | null;
  agencyId: string | null;
  leadId: string | null;
  contactPerson: string | null;
  contactPhone: string | null;
  purposes: string[];
  projectIds: string[];
  saleId: string | null;
  closerId: string | null;
  coSaleIds: string[];
}

/**
 * The office visit an arrival creates — pre-filled so the salesperson only writes Discussion Topics
 * and Result on My Day. `saleIds` is everyone who works the appointment, so the one shared report
 * shows on each of their My Days.
 */
export function visitFromArrival(
  a: ArrivalSource,
  c: ArrivalConfirmed,
  ctx: { agencyName: string | null; leadName: string | null; projectNames: string[]; arrivedById: string; now: Date },
) {
  const isAgency = a.source === 'agency';
  const customerName = isAgency
    ? (c.bringsCustomer === 'yes' ? c.customerName ?? 'Agency customer' : a.contactPerson ?? ctx.agencyName ?? 'Agency')
    : c.customerName ?? ctx.leadName ?? 'Customer';
  const saleIds = assignees(a);
  const project = a.meetingMode === 'project_visit';
  return {
    visitAt: ctx.now,
    customerName,
    customerPhone: a.contactPhone,
    leadId: a.leadId,
    agencyId: isAgency ? a.agencyId : null,
    saleId: saleIds[0] ?? ctx.arrivedById,
    saleIds: saleIds.length ? saleIds : [ctx.arrivedById],
    createdById: ctx.arrivedById,
    purpose: [arrivalEntryType(a), ...a.purposes].join(','),
    location: project ? 'project' : 'office',
    locationDetail: project ? ctx.projectNames.join(', ') || null : null,
    status: 'checked_in', // the report is still to be written — it shows as pending on My Day
    customerKind: c.customerKind,
    broughtCustomer: isAgency ? c.bringsCustomer : null,
    onlineChannel: !isAgency && a.directChannel === 'online' ? a.onlineChannel : null,
    appointmentId: a.id,
    meetingMode: a.meetingMode,
    visitProjectIds: project ? a.projectIds : [],
  };
}

/**
 * Why the customer cannot be marked as arrived now, or null. The appointment has to be open and for
 * today — a customer who comes on another day is postponed to today first, so the record says so.
 */
export function arrivalError(a: { status: string; startTime: Date }, now = new Date()): string | null {
  if (a.status === 'checked_in' || a.status === 'completed') return 'This arrival is already recorded.';
  const blocked = stateError(a.status, 'edit');
  if (blocked) return blocked.replace('cannot be edited', 'cannot be marked as arrived');
  if (bangkokDate(a.startTime) !== bangkokDate(now)) {
    return `This appointment is for ${bangkokDate(a.startTime)}. If the customer came on another day, postpone it to today first.`;
  }
  return null;
}

export const UNDO_ARRIVAL_ROLES = ['manager', 'admin', 'super_admin'];

/** Undoing an arrival: managers and above, the same day, and only while the report is still empty. */
export function undoArrivalError(
  role: string | undefined,
  visit: { visitAt: Date; note: string | null; result: string | null } | null,
  now = new Date(),
): string | null {
  if (!role || !UNDO_ARRIVAL_ROLES.includes(role)) return 'Only a manager or an administrator can undo an arrival.';
  if (!visit) return 'There is no visit recorded for this arrival.';
  if (bangkokDate(visit.visitAt) !== bangkokDate(now)) return 'An arrival can only be undone on the same day.';
  if ((visit.note ?? '').trim() || (visit.result ?? '').trim()) {
    return 'The visit report has already been started, so the arrival cannot be undone.';
  }
  return null;
}

/** Roles that may create or change appointments: every internal account except read-only. */
export function canWrite(role: string | undefined): boolean {
  return !!role && role !== 'agency_user' && role !== 'read_only';
}
