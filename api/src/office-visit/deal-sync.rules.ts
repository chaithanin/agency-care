/**
 * Which deal an office visit moves (owner, 2026-10-26): "sync /plans?tab=office into the deals
 * pipeline".
 *
 * A visit that records a Follow-up / Report Status already moved the customer's Kanban card. What
 * it did was move EVERY non-deleted deal that customer has, with one `updateMany` keyed on the lead
 * — so a visit about one unit dragged the other unit's deal to the same stage, and nothing on
 * either card said why. A customer buying two units is ordinary here, and so was the bug.
 *
 * The visit already carries `bookingId` when somebody said which deal it was about. That is the
 * answer when it exists. When it does not, one deal is unambiguous and can be moved; more than one
 * is a question, and guessing it is how the wrong card moves. So it is reported instead, which is
 * also what makes somebody link the visit.
 */

export type SyncTarget =
  | { kind: 'named'; dealId: string }
  | { kind: 'only'; dealId: string }
  | { kind: 'ambiguous'; dealIds: string[] }
  | { kind: 'none' };

/**
 * `visitBookingId` is what the visit says about itself; `leadDealIds` is every live deal of its
 * customer. A named deal is honoured even if it is not in the lead's list — the visit is the
 * record of what happened, and a deal moved to another customer is somebody else's problem to fix,
 * not a reason to silently move a different card.
 */
export function dealToSync(visitBookingId: string | null | undefined, leadDealIds: string[]): SyncTarget {
  if (visitBookingId) return { kind: 'named', dealId: visitBookingId };
  const ids = [...new Set(leadDealIds.filter(Boolean))];
  if (ids.length === 1) return { kind: 'only', dealId: ids[0] };
  if (ids.length > 1) return { kind: 'ambiguous', dealIds: ids };
  return { kind: 'none' };
}

/** The line written into the deal's timeline, so a card that moved on its own says what moved it. */
export function syncAuditNote(visitNo: string | null | undefined, reportStatus: string): string {
  return `Moved by office visit ${visitNo ?? '(unnumbered)'} — report status "${reportStatus}"`;
}

/** What a visit shows when it could not tell which of a customer's deals it was about. */
export function ambiguityMessage(count: number): string {
  return `This customer has ${count} open deals and this visit does not say which one it was about, `
    + 'so no card was moved. Link the visit to a deal to move it.';
}
