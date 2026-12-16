/**
 * Agency request types, and who to contact about a request (owner, 2026-12-15, Agency Requests: "more
 * categories; the opened date; urgent / normal; custom types; details; the contact person and
 * phone"). Pure rules: no Prisma client, no Nest.
 *
 * ── What a type is ───────────────────────────────────────────────────────────
 *
 * The five kinds of Agency Requests (agency-requests.rules.ts REQUEST_KINDS) are fixed and stay as
 * they are: each has its own table, page and buttons. A TYPE is something a manager adds for the
 * requests that are none of those - General Request Support - so "Signboard", "Key handover" or
 * "Photo shoot" can be chosen, counted and searched instead of all reading "General support".
 *
 *   add      a manager names it; the name is unique whatever its capitals
 *   retire   a manager takes it out of the form; the requests made with it keep its name
 *   restore  adding a retired name again, or Restore, brings the same row back
 *
 * A type is never deleted, so a request never points at nothing.
 *
 * ── Urgency, details, the opened date ────────────────────────────────────────
 *
 * Already on every General Request Support request: `priority` (low, normal, high, urgent),
 * `description`, `createdAt`. Nothing new is stored for them; the pages show them.
 *
 * ── The contact person and phone ─────────────────────────────────────────────
 *
 * Stored on the request (`contactName`, `contactPhone`), because the person to call about one
 * request is not always the agency's main contact. The form starts from the agency record
 * (`agencyContactDefault`) and the requester may change it.
 */
import { ADMIN_ROLES } from '../common/role-access';

/** The help request category a type belongs to: General Request Support. */
export const TYPED_CATEGORY = 'general_support';

export const TYPE_NAME_MAX = 60;
export const CONTACT_NAME_MAX = 120;
export const CONTACT_PHONE_MAX = 40;

/**
 * Only managers add and retire types. Read from the PERMANENT role, the one RolesGuard reads, so
 * the page never offers a button the route would refuse.
 */
export function canManageRequestTypes(user: { role?: string | null } | null | undefined): boolean {
  return !!user?.role && (ADMIN_ROLES as readonly string[]).includes(user.role);
}

/** A name as typed, tidied: trimmed, inner spaces made single. */
export function cleanTypeName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

/** Why a name cannot be used - or null when it can. */
export function typeNameProblem(name: string): string | null {
  if (!name) return 'Give the request type a name.';
  if (name.length > TYPE_NAME_MAX) return `Keep the name to ${TYPE_NAME_MAX} characters.`;
  return null;
}

/** "Signboard" and "signboard" are the same type. */
export const sameTypeName = (a: string, b: string) => a.toLocaleLowerCase('en') === b.toLocaleLowerCase('en');

export interface RequestTypeRow {
  id: string;
  name: string;
  createdAt: Date;
  retiredAt: Date | null;
}

export interface RequestTypeView {
  id: string;
  name: string;
  /** Offered on the form. A retired type still names the requests made with it. */
  active: boolean;
  createdAt: Date;
  retiredAt: Date | null;
}

export const typeView = (t: RequestTypeRow): RequestTypeView => ({
  id: t.id, name: t.name, active: !t.retiredAt, createdAt: t.createdAt, retiredAt: t.retiredAt,
});

/** In use first, then by name - the order the manager's list and the form show them in. */
export function sortTypes<T extends Pick<RequestTypeRow, 'name' | 'retiredAt'>>(types: T[]): T[] {
  return [...types].sort((a, b) => (a.retiredAt ? 1 : 0) - (b.retiredAt ? 1 : 0)
    || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * Can a request be made with this type? `type` is the row the id points at, or null when there is
 * none. Null when the request may go ahead.
 */
export function requestTypeProblem(category: string, requestTypeId: unknown, type: Pick<RequestTypeRow, 'retiredAt' | 'name'> | null): string | null {
  if (requestTypeId === undefined || requestTypeId === null || requestTypeId === '') return null;
  if (typeof requestTypeId !== 'string') return 'The request type is not valid.';
  if (category !== TYPED_CATEGORY) return 'A request type is only for General Request Support.';
  if (!type) return 'That request type does not exist. Reload the page and choose again.';
  if (type.retiredAt) return `"${type.name}" has been retired. Choose another type.`;
  return null;
}

const oneLine = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

/** The contact as it is stored: trimmed, on one line, cut to length; empty is null. */
export function cleanContact(input: { contactName?: unknown; contactPhone?: unknown } | null | undefined) {
  return {
    contactName: oneLine(input?.contactName, CONTACT_NAME_MAX),
    contactPhone: oneLine(input?.contactPhone, CONTACT_PHONE_MAX),
  };
}

/** A phone has to have a digit in it: "ask the owner" is a note, not a number. Null when fine. */
export function contactPhoneProblem(phone: string | null): string | null {
  if (!phone) return null;
  return /\d/.test(phone) ? null : 'The contact phone needs a number in it.';
}

export interface AgencyContactFields {
  contactName?: string | null;
  managerName?: string | null;
  ownerName?: string | null;
  phone?: string | null;
}

/**
 * Who to contact at an agency, from its record: the main contact, else its manager, else its
 * owner; and its phone. What the request form starts from, and what a request without its own
 * contact shows (to somebody who may see the agency).
 */
export function agencyContactDefault(a: AgencyContactFields | null | undefined): { name: string | null; phone: string | null } {
  const pick = (...v: (string | null | undefined)[]) => v.map((x) => (x ?? '').trim()).find(Boolean) || null;
  return { name: pick(a?.contactName, a?.managerName, a?.ownerName), phone: pick(a?.phone) };
}
