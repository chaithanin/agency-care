/**
 * Who took part in an onboarding, and how one with several people is counted (FR13, 2026-10-12).
 *
 * THE RULE, which is the same one visits already follow:
 *
 *   An onboarding run by three sellers is ONE onboarding with three participants.
 *   It is never three onboardings.
 *
 * So the two questions have different answers, exactly as they do for visits:
 *
 *   "What did Anna do this month?"        -> onboardings she leads + onboardings she joined.
 *   "How many agencies did we onboard?"   -> count each onboarding once, however many took part.
 *
 * Adding up the first to answer the second triples a three-person session, and the number would
 * look entirely plausible. That is why it is written down rather than left to the query.
 *
 * ── Why this mirrors visit-attendees.rules.ts rather than importing it ───────
 *
 * The two rules are the same today and may not stay that way: a visit has a report and an
 * owner-attendee distinction that an onboarding has no concept of. Importing would couple two
 * modules that merely happen to agree. Instead the shapes are kept deliberately identical and a
 * test asserts the two behave the same on the same input, so they cannot drift apart unnoticed.
 */

export interface ParticipantRow {
  employeeId: string;
  role?: string | null;
}

/** A guard against a paste, not a policy. Matches MAX_ATTENDEES on visits. */
export const MAX_PARTICIPANTS = 20;

/**
 * Clean a submitted list: drop blanks, drop the PRIMARY responsible seller (they lead it, they are
 * not a participant), and drop repeats. Order is kept, so the first mention of somebody wins their
 * role.
 *
 * `primaryEmployeeId` may be null - an onboarding can exist before a seller is assigned - and in
 * that case nobody is excluded.
 */
export function normaliseParticipants(
  rows: ParticipantRow[] | undefined,
  primaryEmployeeId: string | null | undefined,
): ParticipantRow[] {
  const seen = new Set<string>();
  if (primaryEmployeeId) seen.add(primaryEmployeeId);
  const out: ParticipantRow[] = [];
  for (const r of rows ?? []) {
    const id = (r?.employeeId ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ employeeId: id, role: (r.role ?? '').trim() || null });
  }
  return out;
}

export function participantCountError(rows: ParticipantRow[]): string | null {
  return rows.length > MAX_PARTICIPANTS
    ? `Up to ${MAX_PARTICIPANTS} other people on one onboarding`
    : null;
}

/**
 * Everyone whose schedule and history this onboarding should appear in: the primary seller, plus
 * whoever else took part. The primary is always first and never listed twice.
 */
export function involvedIn(
  primaryEmployeeId: string | null | undefined,
  participants: ParticipantRow[],
): string[] {
  const others = normaliseParticipants(participants, primaryEmployeeId).map((p) => p.employeeId);
  return primaryEmployeeId ? [primaryEmployeeId, ...others] : others;
}

/**
 * The company's figure: one per onboarding, however many people took part.
 *
 * Takes whatever rows a per-person query produced - which legitimately contains the same
 * onboarding more than once, once for each person it belongs to - and counts the distinct ones.
 */
export function countOnboardingsOnce(rows: { onboardingId: string }[]): number {
  return new Set(rows.map((r) => r.onboardingId)).size;
}

/**
 * Whether this onboarding belongs in this person's schedule and history. True for the primary
 * seller and for anyone recorded as having taken part; false for everybody else.
 */
export function appearsInHistoryOf(
  employeeId: string,
  onboarding: { employeeId?: string | null; participants?: { employeeId: string }[] },
): boolean {
  if (onboarding.employeeId && onboarding.employeeId === employeeId) return true;
  return (onboarding.participants ?? []).some((p) => p.employeeId === employeeId);
}
