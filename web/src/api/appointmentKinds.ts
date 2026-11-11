/**
 * What kind of appointment a row is — shared by every list that shows BOTH kinds.
 *
 * The `appointments` table holds two kinds of row, told apart by `meetingMode`:
 *
 *   meetingMode set   a gallery appointment (Marina Office / Online Meeting / Project Visit)
 *   meetingMode NULL  an appointment from the old U/V/C/B form, described by meetingType
 *
 * `meetingModeLabel(null)` is the empty string, so a list that shows both and labels rows by
 * meeting mode alone prints a coloured chip with no word in it. That is what these are for.
 *
 * This module imports nothing on purpose: a list of labels pulled into api/client.ts cannot be
 * imported by a test (it reads `import.meta.env`) — see web/src/api/todayTiles.ts for the same rule.
 */

export const MEETING_TYPES = [
  { key: 'project_presentation', label: 'Project Presentation', color: '#2563EB' },
  { key: 'training', label: 'Training', color: '#D97706' },
  { key: 'follow_up', label: 'Follow-up', color: '#EA580C' },
  { key: 'contract', label: 'Contract', color: '#DC2626' },
  { key: 'marketing', label: 'Marketing', color: '#7C3AED' },
  { key: 'campaign', label: 'Campaign', color: '#9333EA' },
  { key: 'complaint', label: 'Complaint', color: '#BE123C' },
  { key: 'orientation', label: 'Orientation', color: '#0891B2' },
  { key: 'make_payment', label: 'Make a Payment', color: '#059669' },
  { key: 'sign_reservation', label: 'Sign Reservation', color: '#0D9488' },
  { key: 'sign_contract', label: 'Sign Contract', color: '#B91C1C' },
  { key: 'submit_document', label: 'Submit Document', color: '#4F46E5' },
  { key: 'getting_information', label: 'Getting Information', color: '#0284C7' },
  // ── Same items as /plans (Add a plan → Job Type) so selections match ──
  { key: 'AG Bring Customer', label: 'AG Bring Customer', color: '#475569' },
  { key: 'Agency Sign VIP', label: 'Agency Sign VIP', color: '#475569' },
  { key: 'Call Agency', label: 'Call Agency', color: '#475569' },
  { key: 'Call for NEW PROJECT', label: 'Call for NEW PROJECT', color: '#475569' },
  { key: 'Come Open house', label: 'Come Open house', color: '#475569' },
  { key: 'Come to Party', label: 'Come to Party', color: '#475569' },
  { key: 'Customer Registration by Agency Record', label: 'Customer Registration by Agency Record', color: '#475569' },
  { key: 'Follow-up Deposit', label: 'Follow-up Deposit', color: '#475569' },
  { key: 'Follow-up Holding Unit', label: 'Follow-up Holding Unit', color: '#475569' },
  { key: 'Follow-up Reservation', label: 'Follow-up Reservation', color: '#475569' },
  { key: 'Found New Agency', label: 'Found New Agency', color: '#475569' },
  { key: 'Impress Villa', label: 'Impress Villa', color: '#475569' },
  { key: 'Internal Training', label: 'Internal Training', color: '#475569' },
  { key: 'Invitation to opening house', label: 'Invitation to opening house', color: '#475569' },
  { key: 'Invitation to Party', label: 'Invitation to Party', color: '#475569' },
  { key: 'Make Photo&VDO', label: 'Make Photo&VDO', color: '#475569' },
  { key: 'Managment Internal Meeting', label: 'Managment Internal Meeting', color: '#475569' },
  { key: 'Meet Management', label: 'Meet Management', color: '#475569' },
  { key: 'Meeting for new Projects', label: 'Meeting for new Projects', color: '#475569' },
  { key: 'Old Customer', label: 'Old Customer', color: '#475569' },
  { key: 'Online Customer', label: 'Online Customer', color: '#475569' },
  { key: 'Orientation New Agency Only', label: 'Orientation New Agency Only', color: '#475569' },
  { key: 'Pick up-Drop Customer', label: 'Pick up-Drop Customer', color: '#475569' },
  { key: 'Repeat Customer', label: 'Repeat Customer', color: '#475569' },
  { key: 'Sale Support - Admin', label: 'Sale Support - Admin', color: '#475569' },
  { key: 'Sales Team Morning Meetings Points', label: 'Sales Team Morning Meetings Points', color: '#475569' },
  { key: 'Show units', label: 'Show units', color: '#475569' },
  { key: 'Sign Agency Agreement', label: 'Sign Agency Agreement', color: '#475569' },
  { key: 'VDO Call / Meeting', label: 'VDO Call / Meeting', color: '#475569' },
  { key: 'Visit Agency Office', label: 'Visit Agency Office', color: '#475569' },
  { key: 'Visit Booth', label: 'Visit Booth', color: '#475569' },
  { key: 'Walk In Agency', label: 'Walk In Agency', color: '#475569' },
  { key: 'Walk In Customer', label: 'Walk In Customer', color: '#475569' },
  { key: 'other', label: 'Other', color: '#64748B' },
];

/** True for a gallery appointment. Every /gallery-appointments action refuses the other kind. */
export function isGalleryAppointment(a: { meetingMode?: string | null }): boolean {
  return !!a.meetingMode;
}

/**
 * The words for an old-form row's kind chip.
 *
 * Never the empty string: a row whose meetingType is missing or unknown still says "Appointment",
 * because a blank chip reads as a rendering fault rather than as a kind of meeting. The gallery
 * half of this pairing lives with MEETING_MODES in galleryAppointments.ts — see `apptKindLabel`
 * there, which is what a list showing both kinds calls.
 */
export function meetingTypeLabel(meetingType?: string | null): string {
  return MEETING_TYPES.find((m) => m.key === meetingType)?.label ?? meetingType ?? 'Appointment';
}

/** The colour for that chip. The two kinds keep their own palettes, so a row is never mislabelled by colour. */
export function meetingTypeColor(meetingType?: string | null): string {
  return MEETING_TYPES.find((m) => m.key === meetingType)?.color ?? '#2563EB';
}

/**
 * Who the appointment is with, for either kind of row.
 *
 * ── Why `source === 'agency'` is not the test on its own ────────────────────
 *
 * `source` is a gallery column and is NULL on a row from the old U/V/C/B form. Both lists used to
 * branch on it alone, so an old-form row fell to the customer branch and — those rows carry an
 * agency and usually no customerName — printed "Direct customer" for an agency's appointment. A
 * confidently wrong name is worse than a blank one, so the agency is read first when there is no
 * source to go by. The old form always has an agency; appointment.controller enforces it.
 */
export function apptWho(a: {
  source?: string | null;
  agency?: { name: string } | null;
  customerName?: string | null;
  contactPerson?: string | null;
  lead?: { name: string | null } | null;
  bringsCustomer?: string | null;
}): string {
  const agency = a.agency?.name;
  if (a.source === 'agency' || (!a.source && agency)) {
    // `bringsCustomer` is a gallery column too, so an old-form row never adds the "+ customer" part.
    return `${agency ?? 'Agency'}${a.bringsCustomer === 'yes' ? ` + ${a.customerName ?? 'customer'}` : ''}`;
  }
  return a.customerName ?? a.lead?.name ?? a.contactPerson ?? 'Direct customer';
}

/**
 * Where an appointment from the old form opens: the Appointments page, which resolves the kind from
 * the id and opens the right dialog. The gallery dialog would refuse it with
 * "This is an appointment from the old form." — which is what the server says to do.
 */
export function oldAppointmentLink(id: string): string {
  return `/appointments?appointment=${encodeURIComponent(id)}`;
}
