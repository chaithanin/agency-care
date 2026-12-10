/**
 * Booking → Agency Care: which agency logins should exist here (Marketing Materials, phase P2) — pure rules.
 *
 * ── Who is master of what (owner, 2026-12-10) ────────────────────────────────
 *
 *   Agency Care : the register of agencies (`agencies.code`).
 *   Booking     : the agency LOGIN accounts and the projects.
 *
 * So this only ever creates or changes an ACCOUNT, and only for an agency that already exists here.
 * It never creates an agency. A Booking account whose code matches no agency, or matches more than one,
 * is reported for a person to settle — creating the agency from the code would be the duplicate record
 * the project exists to prevent.
 *
 * ── What it never does ───────────────────────────────────────────────────────
 *
 *   - touch an account that is not linked to Booking (`booking_user_id` empty): staff are not ours;
 *   - change a linked account's role, e-mail or password;
 *   - turn an account back ON. Booking says who is gone; whether somebody who was switched off here
 *     comes back is for a person to decide, so it is reported (`presentButOff`), not done;
 *   - deactivate anybody when Booking's list is empty or the read was partial — an outage, a
 *     revoked key or a wrong scope all look like "nobody is in Booking any more".
 */

/** A project Booking says this login may work in. `code` is Booking's Project.code, null when Booking could not match one. */
export interface BookingProject { key: string; code: string | null; name: string; status: string }

export interface BookingAgencyUser {
  userId: string;
  name: string;
  agencyCode: string;
  active: boolean;
  projects?: BookingProject[];
}

export interface AgencyRef { id: string; code: string }

/** A user row here that is linked to Booking (only those; the sync never reads or writes anyone else). */
export interface LinkedUser {
  id: string;
  bookingUserId: string;
  name: string;
  isActive: boolean;
  role: string;
  agencyId: string | null;
}

export type MatchResult =
  | { kind: 'one'; agency: AgencyRef }
  | { kind: 'none' }
  | { kind: 'many'; agencies: AgencyRef[] };

const trim = (s: string) => s.trim();

/** What Booking sent, kept only if it is usable: a key and a name; duplicates by key collapse to the first. */
export function cleanProjects(raw: unknown): BookingProject[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: BookingProject[] = [];
  for (const p of raw) {
    const key = typeof p?.key === 'string' ? p.key.trim().toLowerCase() : '';
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    if (!key || !name || seen.has(key)) continue;
    seen.add(key);
    const code = typeof p?.code === 'string' && p.code.trim() ? p.code.trim() : null;
    out.push({ key, code, name, status: typeof p?.status === 'string' ? p.status : 'unknown' });
  }
  return out;
}

/**
 * The agency a Booking code points at. Exact match first. Otherwise a match ignoring case — accepted
 * only if it is unambiguous, because `AG-1` and `ag-1` being two different agencies is exactly the
 * kind of thing this must not guess at.
 */
export function matchAgencyCode(code: string, agencies: AgencyRef[]): MatchResult {
  const c = trim(code);
  if (!c) return { kind: 'none' };
  const exact = agencies.filter((a) => trim(a.code) === c);
  if (exact.length === 1) return { kind: 'one', agency: exact[0] };
  if (exact.length > 1) return { kind: 'many', agencies: exact };
  const loose = agencies.filter((a) => trim(a.code).toLowerCase() === c.toLowerCase());
  if (loose.length === 1) return { kind: 'one', agency: loose[0] };
  if (loose.length > 1) return { kind: 'many', agencies: loose };
  return { kind: 'none' };
}

/** E-mail is required and unique here; an account that signs in through Booking has none of its own. */
export const placeholderEmail = (bookingUserId: string): string =>
  `booking+${encodeURIComponent(bookingUserId.trim().toLowerCase())}@agency.invalid`;

export interface SyncCreate { bookingUserId: string; name: string; agencyId: string; email: string }
export interface SyncUpdate { id: string; bookingUserId: string; set: { name?: string; agencyId?: string } }
export interface SyncIssue { bookingUserId: string; agencyCode: string; reason: string }

export interface SyncPlan {
  create: SyncCreate[];
  update: SyncUpdate[];
  deactivate: { id: string; bookingUserId: string }[];
  /** switched off here, still in Booking — left alone, reported */
  presentButOff: { id: string; bookingUserId: string }[];
  unmatched: SyncIssue[];
  ambiguous: SyncIssue[];
  /** a linked row that is not an agency account, or two Booking accounts that collide — never touched */
  conflicts: SyncIssue[];
  unchanged: number;
  /**
   * The projects each account that exists here (or is being created) may work in, as Booking says.
   * Replaces the stored set for that account; an account not listed here keeps whatever it had.
   */
  projectSets: { bookingUserId: string; projects: BookingProject[] }[];
  /** why deactivation was skipped, when it was */
  deactivationSkipped: string | null;
}

export function planAgencyUserSync(
  fromBooking: BookingAgencyUser[],
  agencies: AgencyRef[],
  linked: LinkedUser[],
  opts: { fullList: boolean },
): SyncPlan {
  const plan: SyncPlan = { create: [], update: [], deactivate: [], presentButOff: [], unmatched: [], ambiguous: [], conflicts: [], unchanged: 0, projectSets: [], deactivationSkipped: null };
  const byBooking = new Map(linked.map((l) => [l.bookingUserId.toLowerCase(), l]));
  const seen = new Set<string>();

  for (const b of fromBooking) {
    const key = b.userId.trim().toLowerCase();
    if (!key) continue;
    if (seen.has(key)) { plan.conflicts.push({ bookingUserId: b.userId, agencyCode: b.agencyCode, reason: 'listed twice by Booking' }); continue; }
    seen.add(key);

    const m = matchAgencyCode(b.agencyCode, agencies);
    if (m.kind === 'none') { plan.unmatched.push({ bookingUserId: b.userId, agencyCode: b.agencyCode, reason: 'no agency here has this code' }); continue; }
    if (m.kind === 'many') { plan.ambiguous.push({ bookingUserId: b.userId, agencyCode: b.agencyCode, reason: `${m.agencies.length} agencies share this code` }); continue; }

    const have = byBooking.get(key);
    if (!have) {
      if (b.active) {
        plan.create.push({ bookingUserId: b.userId.trim(), name: b.name.trim() || b.userId.trim(), agencyId: m.agency.id, email: placeholderEmail(b.userId) });
        plan.projectSets.push({ bookingUserId: b.userId.trim(), projects: cleanProjects(b.projects) });
      }
      continue;
    }
    if (have.role !== 'agency_user') { plan.conflicts.push({ bookingUserId: b.userId, agencyCode: b.agencyCode, reason: `linked account has role ${have.role}, not agency_user` }); continue; }
    if (!have.isActive) { plan.presentButOff.push({ id: have.id, bookingUserId: have.bookingUserId }); continue; }

    plan.projectSets.push({ bookingUserId: have.bookingUserId, projects: cleanProjects(b.projects) });
    const set: SyncUpdate['set'] = {};
    const name = b.name.trim();
    if (name && name !== have.name) set.name = name;
    if (m.agency.id !== have.agencyId) set.agencyId = m.agency.id;
    if (Object.keys(set).length) plan.update.push({ id: have.id, bookingUserId: have.bookingUserId, set });
    else plan.unchanged++;
  }

  // Who is gone: only on a full, non-empty list.
  const gone = linked.filter((l) => l.isActive && l.role === 'agency_user' && !seen.has(l.bookingUserId.toLowerCase()));
  if (!opts.fullList) plan.deactivationSkipped = 'not a full list (updatedSince was used)';
  else if (fromBooking.length === 0 && linked.some((l) => l.isActive)) plan.deactivationSkipped = 'Booking returned no accounts — treated as an outage, not as everybody leaving';
  else plan.deactivate = gone.map((l) => ({ id: l.id, bookingUserId: l.bookingUserId }));
  return plan;
}

// ── Projects: suggestions only ───────────────────────────────────────────────

export interface BookingProjectRef { code: string; name: string }
export interface ProjectRefHere { id: string; name: string; bookingCode: string | null }

export interface ProjectLinkReport {
  linked: number;
  /** Booking projects no project here is linked to, with a candidate when the names match exactly */
  unlinked: { code: string; name: string; candidate: { id: string; name: string } | null }[];
  /** linked here to a code Booking no longer has */
  orphaned: { id: string; name: string; bookingCode: string }[];
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Linking a project to Booking's code is a person's decision — a name match is offered as a CANDIDATE
 * (only when exactly one project here has that name and is not already linked), never applied.
 */
export function reportProjectLinks(fromBooking: BookingProjectRef[], here: ProjectRefHere[]): ProjectLinkReport {
  const codes = new Set(fromBooking.map((p) => p.code.trim()));
  const linkedCodes = new Set(here.filter((p) => p.bookingCode).map((p) => p.bookingCode!.trim()));
  const free = here.filter((p) => !p.bookingCode);
  const report: ProjectLinkReport = { linked: 0, unlinked: [], orphaned: [] };
  for (const p of fromBooking) {
    const code = p.code.trim();
    if (!code) continue;
    if (linkedCodes.has(code)) { report.linked++; continue; }
    const sameName = free.filter((h) => norm(h.name) === norm(p.name));
    report.unlinked.push({ code, name: p.name, candidate: sameName.length === 1 ? { id: sameName[0].id, name: sameName[0].name } : null });
  }
  for (const h of here) if (h.bookingCode && !codes.has(h.bookingCode.trim())) report.orphaned.push({ id: h.id, name: h.name, bookingCode: h.bookingCode });
  return report;
}

/** What the admin screen may write to `projects.booking_code`. */
export function checkBookingCode(raw: unknown): { ok: true; code: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'code must be text' };
  const code = raw.trim();
  if (!code) return { ok: false, error: 'code is required' };
  if (code.length > 64) return { ok: false, error: 'code is too long' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(code)) return { ok: false, error: 'code has control characters' };
  return { ok: true, code };
}
