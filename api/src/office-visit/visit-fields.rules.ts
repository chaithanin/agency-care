/**
 * Phase 4 · Visit — which fields a visit type asks for, and which it must forget.
 *
 * The sheet's rule, in one sentence: **a hidden field must also be CLEARED, not merely hidden.**
 * A field that disappears from the form but keeps its value is how a Site Visit ends up filed
 * against an agency nobody met — invisible on screen and perfectly visible in the reports.
 *
 * So the clearing happens here, on the server, for every create and every update. The form uses the
 * same table to decide what to show, but the form is not what makes it true.
 */

/**
 * Somebody came to us. The first five are what Add Visit offers (owner, 2026-12-08: "or call or text
 * or new customer by agency, we visit the agency office, or old customer, agency visit, orientation,
 * new agency"); Call, Text and We Visit the Agency Office are visit PLANS and are never stored here.
 * The last three are the types Add Visit offered before: the visits that have them keep them.
 */
export const VISIT_TYPES = [
  'new_customer_by_agency', 'old_customer', 'agency_visit', 'orientation', 'new_agency',
  'site_visit', 'customer_visit', 'other',
] as const;
export type VisitType = (typeof VISIT_TYPES)[number];

export const VISIT_TYPE_LABEL: Record<VisitType, string> = {
  new_customer_by_agency: 'New Customer by Agency',
  old_customer: 'Old Customer',
  orientation: 'Orientation',
  new_agency: 'New Agency',
  agency_visit: 'Agency Visits Us',
  site_visit: 'Site Visit',
  customer_visit: 'Customer Visit',
  other: 'Other',
};

/** The fields that follow the type. Anything not named here is asked for on every type. */
export type VisitField = 'agencyId' | 'agencyStaffId' | 'customerName' | 'projectId' | 'unitNo' | 'discussionTopics' | 'newAgencyName';

export const FIELD_LABEL: Record<VisitField, string> = {
  agencyId: 'Agency',
  agencyStaffId: 'Agent',
  customerName: 'Customer',
  projectId: 'Project',
  unitNo: 'Unit',
  discussionTopics: 'Discussion topic',
  newAgencyName: 'New agency name',
};

/**
 *   New Customer by Agency  requires Agency, Customer
 *   Old Customer            requires Customer
 *   Orientation             requires Agency            hides Customer · Unit
 *   New Agency              requires New agency name   hides Customer · Unit
 *
 * Straight from the sheet:
 *
 *   Agency Visit   requires Agency            hides Customer · Unit
 *   Site Visit     requires Customer, Project hides Agent
 *   Customer Visit requires Customer          hides Unit
 *   Other          requires Discussion topic  hides Agency · Customer · Project
 */
export const TYPE_RULES: Record<VisitType, { required: VisitField[]; hidden: VisitField[] }> = {
  new_customer_by_agency: { required: ['agencyId', 'customerName'], hidden: [] },
  old_customer: { required: ['customerName'], hidden: [] },
  orientation: { required: ['agencyId'], hidden: ['customerName', 'unitNo'] },
  new_agency: { required: ['newAgencyName'], hidden: ['customerName', 'unitNo'] },
  agency_visit: { required: ['agencyId'], hidden: ['customerName', 'unitNo'] },
  site_visit: { required: ['customerName', 'projectId'], hidden: ['agencyStaffId'] },
  customer_visit: { required: ['customerName'], hidden: ['unitNo'] },
  other: { required: ['discussionTopics'], hidden: ['agencyId', 'customerName', 'projectId'] },
};

export function isVisitType(v: unknown): v is VisitType {
  return typeof v === 'string' && (VISIT_TYPES as readonly string[]).includes(v);
}

/** A hidden Agency also takes its Agent with it — an agent without an agency means nothing. */
function hiddenFields(type: VisitType): VisitField[] {
  const hidden = [...TYPE_RULES[type].hidden];
  if (hidden.includes('agencyId') && !hidden.includes('agencyStaffId')) hidden.push('agencyStaffId');
  return hidden;
}

export type VisitInput = Record<string, unknown>;

function isEmpty(v: unknown): boolean {
  if (v == null) return true;
  if (Array.isArray(v)) return v.length === 0;
  return String(v).trim() === '';
}

/**
 * Apply the type's rules to one visit: clear what this type hides, and report what it still needs.
 * `cleared` names the fields that were emptied, so the caller can say so in the audit entry rather
 * than a value quietly vanishing.
 */
export function applyTypeRules(type: VisitType, input: VisitInput): {
  patch: Record<string, null>;
  cleared: VisitField[];
  missing: VisitField[];
} {
  const patch: Record<string, null> = {};
  const cleared: VisitField[] = [];
  for (const field of hiddenFields(type)) {
    if (!isEmpty(input[field])) cleared.push(field);
    // always written, so an UPDATE that switches type clears a value the form no longer shows
    patch[field] = null;
  }
  const missing = TYPE_RULES[type].required.filter((f) => isEmpty(input[f]));
  return { patch, cleared, missing };
}

/** The sentence shown when a type's own fields are missing — never "Something went wrong". */
export function missingFieldsError(type: VisitType, missing: VisitField[]): string | null {
  if (!missing.length) return null;
  const names = missing.map((f) => FIELD_LABEL[f]);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `${VISIT_TYPE_LABEL[type]} needs ${list}.`;
}

// ── The type of a visit the Office Visit form recorded ───────────────────────

/** An agency that is in our list came to us, with or without an appointment; old keys included. */
const AGENCY_ENTRIES = ['agency_appointment', 'agency_no_appointment', 'agency_brings', 'agency'];

export type TypedVisit = {
  visitType?: string | null; purpose?: string | null; customerKind?: string | null; broughtCustomer?: string | null;
};

/**
 * Which of the types a visit is. One recorded with a type has it. The Office Visit form asks the
 * same facts in other words - how they arrived, new or old customer, did the agency bring one - so a
 * visit from there is read from those answers rather than shown as "Not set". Nothing is guessed: a
 * visit whose answers do not say (a new walk-in, an online enquiry) has no type.
 */
export function visitTypeOf(v: TypedVisit): VisitType | null {
  if (isVisitType(v.visitType)) return v.visitType;
  const parts = String(v.purpose ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const entry = parts[0] ?? '';
  if (entry === 'new_agency') return 'new_agency';
  if (entry === 'old_customer') return v.customerKind === 'existing' ? 'old_customer' : null;
  if (!AGENCY_ENTRIES.includes(entry)) return null;
  if (v.broughtCustomer === 'yes' && v.customerKind === 'new') return 'new_customer_by_agency';
  return parts.includes('orientation') ? 'orientation' : 'agency_visit';
}

/**
 * The Office Visit form edits a visit that Add Visit gave a type. That form has no type: it asks how
 * they arrived, new or old, did the agency bring somebody. When one of those answers changes, the
 * stored type is dropped and the visit is read from its answers (`visitTypeOf`) - otherwise it would
 * go on saying "Agency Visit" for a customer who walked in. The three earlier types are not answers
 * to those questions, so they stay.
 */
const FROM_ANSWERS: VisitType[] = ['new_customer_by_agency', 'old_customer', 'agency_visit', 'orientation', 'new_agency'];
/**
 * `purpose` holds the arrival first and then what was ticked ("agency_appointment,catalogue"). Only the
 * arrival and Orientation say what type a visit is, so ticking any other purpose leaves the type alone.
 */
const answersOf = (v: TypedVisit) => {
  const parts = String(v.purpose ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return [parts[0] ?? '', parts.slice(1).includes('orientation'), v.customerKind || '', v.broughtCustomer || ''].join('|');
};
export function answersChangedType(row: TypedVisit, next: TypedVisit): boolean {
  if (!isVisitType(row.visitType) || !FROM_ANSWERS.includes(row.visitType)) return false;
  return answersOf(row) !== answersOf(next);
}

/**
 * The Prisma `where` for one type: exactly the visits `visitTypeOf` gives it. Written with its own
 * NULL branches, because in SQL "not yes" does not match a visit nobody answered.
 */
export function visitTypeWhere(type: string): Record<string, unknown> {
  const stored = { visitType: type };
  const untyped = { visitType: null };
  const agency = { OR: AGENCY_ENTRIES.flatMap((e) => [{ purpose: e }, { purpose: { startsWith: `${e},` } }]) };
  const broughtNew = { broughtCustomer: 'yes', customerKind: 'new' };
  const notBroughtNew = {
    OR: [{ broughtCustomer: null }, { broughtCustomer: { not: 'yes' } }, { customerKind: null }, { customerKind: { not: 'new' } }],
  };
  const orientation = { OR: [{ purpose: { contains: ',orientation,' } }, { purpose: { endsWith: ',orientation' } }] };
  const entryIs = (e: string) => ({ OR: [{ purpose: e }, { purpose: { startsWith: `${e},` } }] });
  switch (type) {
    case 'new_agency': return { OR: [stored, { AND: [untyped, entryIs('new_agency')] }] };
    case 'old_customer': return { OR: [stored, { AND: [untyped, entryIs('old_customer'), { customerKind: 'existing' }] }] };
    case 'new_customer_by_agency': return { OR: [stored, { AND: [untyped, agency, broughtNew] }] };
    case 'orientation': return { OR: [stored, { AND: [untyped, agency, notBroughtNew, orientation] }] };
    case 'agency_visit': return { OR: [stored, { AND: [untyped, agency, notBroughtNew, { NOT: orientation }] }] };
    default: return stored;
  }
}

// ── Last Visit — computed, with no field to type it into ────────────────────

export type LastVisitSource = 'office_visit' | 'checkin' | 'recorded_before_the_system';

export type LastVisitCandidate = {
  at: Date | string | null | undefined;
  source: LastVisitSource;
  by?: string | null;
  discussed?: string | null;
  feedback?: string | null;
  nextAction?: string | null;
  followUpAt?: Date | string | null;
  visitId?: string | null;
};

/**
 * Last Visit = MAX(office_visits.visit_at, visit_checkins.checkin_at).
 *
 * `agencies.last_visit_at` is NOT part of that maximum. It is a date somebody typed in before the
 * system existed, so it is used only when there is no record at all — and it comes back labelled as
 * such, so nobody reads it as a visit that was logged.
 */
export function pickLastVisit(candidates: LastVisitCandidate[]): LastVisitCandidate | null {
  const live = candidates
    .filter((c) => c.at && c.source !== 'recorded_before_the_system')
    .sort((a, b) => new Date(b.at as string).getTime() - new Date(a.at as string).getTime());
  if (live.length) return live[0];
  return candidates.find((c) => c.at && c.source === 'recorded_before_the_system') ?? null;
}

// ── Files ───────────────────────────────────────────────────────────────────

/**
 * Non-ASCII file names have broken the Cloud Run build before, so a name is reduced to ASCII
 * before it ever reaches storage. An empty result still gets a name — never an empty string.
 */
export function asciiFileName(name: string, fallback = 'file'): string {
  const cleaned = String(name ?? '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '_')
    .trim();
  const safe = cleaned.replace(/^[-_]+/, '');
  if (!safe.length) return fallback;
  // a name that is nothing but an extension ("ใบเสร็จ.pdf" once stripped) keeps the extension
  return (safe.startsWith('.') ? `${fallback}${safe}` : safe).slice(0, 120);
}
