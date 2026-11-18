/**
 * Whose an advertising support request is - pure, and shared.
 *
 * Two services ask this: AdvertisingService, before it lets somebody add a budget line or an
 * evaluation, and AttachmentsService, before it lets somebody read or attach a file. For five
 * weeks the second one did not ask at all. `advertising_request` was on the list of records that
 * can carry files (FR16, 2026-10-13) with no rule saying whose they were, so it fell through to
 * "only a manager can work with files on this record" - and the person who had written the
 * request was refused on their own request, by the control the form showed them.
 *
 * Management is not decided here. Each service already knows its own managers and lets them
 * through before asking; this is only the half that was missing.
 */
export function ownsAdRequest(
  userId: string | null | undefined,
  request: { createdById?: string | null } | null | undefined,
): boolean {
  // Both sides must be present: an imported request with no creator must not match a caller with
  // no id, which would open every ownerless request to anybody.
  return !!userId && !!request?.createdById && request.createdById === userId;
}
