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

export const VISIT_TYPES = ['agency_visit', 'site_visit', 'customer_visit', 'other'] as const;
export type VisitType = (typeof VISIT_TYPES)[number];

export const VISIT_TYPE_LABEL: Record<VisitType, string> = {
  agency_visit: 'Agency Visit',
  site_visit: 'Site Visit',
  customer_visit: 'Customer Visit',
  other: 'Other',
};

/** The fields that follow the type. Anything not named here is asked for on every type. */
export type VisitField = 'agencyId' | 'agencyStaffId' | 'customerName' | 'projectId' | 'unitNo' | 'discussionTopics';

export const FIELD_LABEL: Record<VisitField, string> = {
  agencyId: 'Agency',
  agencyStaffId: 'Agent',
  customerName: 'Customer',
  projectId: 'Project',
  unitNo: 'Unit',
  discussionTopics: 'Discussion topic',
};

/**
 * Straight from the sheet:
 *
 *   Agency Visit   requires Agency            hides Customer · Unit
 *   Site Visit     requires Customer, Project hides Agent
 *   Customer Visit requires Customer          hides Unit
 *   Other          requires Discussion topic  hides Agency · Customer · Project
 */
export const TYPE_RULES: Record<VisitType, { required: VisitField[]; hidden: VisitField[] }> = {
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
