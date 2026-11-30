/**
 * Who is on an approval request, and what each of them may do (owner, 2026-11-18: "attach files,
 * and tag other people so they get notified").
 *
 * Three kinds of person are on a request:
 *   requester  wrote it
 *   approver   decides it - the one person it is addressed to
 *   tagged     told about it, and told the outcome; they do not decide
 *
 * A request is between those people. It is not management data: an administrator who is none of
 * the three does not see it in a queue, so they do not see its files either.
 */

/** At most this many people tagged on one request. */
export const MAX_TAGGED = 10;

export interface RequestPeople {
  requesterId: string;
  approverId: string;
  ccUserIds?: string[] | null;
}

/**
 * The tagged list as given, cleaned: blanks dropped, each person once, and neither the requester
 * nor the approver - they are on the request already, and tagging them would notify them twice.
 */
export function cleanTagged(raw: unknown, people: { requesterId: string; approverId: string }): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const id = v.trim();
    if (!id || id === people.requesterId || id === people.approverId || out.includes(id)) continue;
    out.push(id);
    if (out.length === MAX_TAGGED) break;
  }
  return out;
}

/** Everybody on the request. */
export function involved(r: RequestPeople): string[] {
  return [...new Set([r.requesterId, r.approverId, ...(r.ccUserIds ?? [])])];
}

/** Reading the request and its files: anybody on it. */
export function canSeeRequest(userId: string | null | undefined, r: RequestPeople): boolean {
  return !!userId && involved(r).includes(userId);
}

/**
 * Adding a file: the requester (the quote, the photo) and the approver (a marked-up copy).
 * Somebody tagged is told about the request; it is not theirs to add to.
 */
export function canAttachToRequest(userId: string | null | undefined, r: RequestPeople): boolean {
  return !!userId && (userId === r.requesterId || userId === r.approverId);
}

/**
 * Deciding it: the approver, and only the approver - the one person it is addressed to. The rule the
 * Approval Center has always applied, now in one place, because a request can also be decided from
 * the Management task it opened (owner, 2026-11-30). Not the requester (nobody approves their own
 * request), not somebody tagged, and not an administrator who happens to see the task.
 */
export function canDecideRequest(userId: string | null | undefined, r: { approverId: string }): boolean {
  return !!userId && userId === r.approverId;
}
