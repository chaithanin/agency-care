/**
 * Which of these user ids can still be sent a notification (2027-01-01).
 *
 * A deal keeps its seller's id after that account is deleted: `Booking.saleId` is a plain column
 * with no foreign key, and deleting a user (Users page, or deleting an employee with a login) does
 * not touch the deals that name them. `in_app_notifications.user_id` DOES have a foreign key, so a
 * reminder addressed to that id fails in the database. The 09:10 deal-info nudge hit this every
 * morning from at least 2026-12-02 to 2026-12-31: one seller's message failed with
 * `in_app_notifications_user_id_fkey` and the job carried on as if it had been sent.
 *
 * A deactivated account still exists, so the insert would succeed, but nobody can sign in to read
 * it, and the phone of somebody who has left may still hold a push subscription. Deal names should
 * not reach that phone, so a deactivated account is skipped too.
 *
 * Pure, so the rule is tested without a database. The caller reads `{ id, isActive }` for the ids
 * and hands the rows in.
 */
export interface RecipientSplit {
  /** Ids that name an active account — send to these. */
  live: Set<string>;
  /** Ids that name no account at all (deleted, or never a user id). */
  missing: string[];
  /** Ids whose account exists but is deactivated. */
  inactive: string[];
}

export function splitRecipients(
  ids: Iterable<string>,
  accounts: { id: string; isActive: boolean }[],
): RecipientSplit {
  const active = new Map(accounts.map((a) => [a.id, a.isActive]));
  const live = new Set<string>();
  const missing: string[] = [];
  const inactive: string[] = [];
  for (const id of new Set(ids)) {
    if (!active.has(id)) missing.push(id);
    else if (!active.get(id)) inactive.push(id);
    else live.add(id);
  }
  return { live, missing, inactive };
}
