import { ATTACHABLE, type Attachable } from './attachments.rules';

/**
 * How long a customer's papers are kept (owner, 2026-10-07 — question A11).
 *
 * The answer was "2 ปี", counted FROM THE UPLOAD DATE, and when the two years are up the system
 * REPORTS the file and a person decides. It does not delete anything, on a schedule or otherwise.
 *
 * That split is the whole design. A retention rule that deletes by itself is one bad date
 * calculation away from destroying a contract nobody can get back, and the failure is silent — the
 * file is simply gone, and the log says it worked. Reporting is reversible, inspectable, and makes
 * the same facts available to whoever is accountable for the deletion.
 *
 * WHICH FILES. Only the kinds that actually hold a customer's own documents. `attachments.rules`
 * describes `booking` as "a deal: the reservation form, the contract, the customer's papers" — that
 * is the customer-bearing kind. The rest (`expense`, `task`, `document`, `promotion_template`,
 * `notification_template`, `visit_plan`, `agency_promotion`, `conversation_log`) are internal
 * company records: a staff expense receipt is not a customer's personal document, and sweeping them
 * into a PDPA retention clock would start proposing the deletion of the company's own books.
 *
 * NOT COVERED, and worth saying rather than implying otherwise: photo arrays stored as JSON (an
 * agency's `photos`, a visit report's `photos`) carry no per-item upload date, so there is nothing
 * honest to measure two years from. They need a timestamp per photo before they can be included.
 */

/** Years kept, counted from the upload date. */
export const RETENTION_YEARS = 2;

/** The attachment kinds that hold a customer's own documents. */
export const CUSTOMER_DOCUMENT_ENTITIES: readonly Attachable[] = ['booking'];

/** Everything else is an internal company record and has no customer-retention clock. */
export const INTERNAL_ENTITIES: readonly string[] = ATTACHABLE
  .filter((e) => !(CUSTOMER_DOCUMENT_ENTITIES as readonly string[]).includes(e));

export function isCustomerDocument(entity: string): boolean {
  return (CUSTOMER_DOCUMENT_ENTITIES as readonly string[]).includes(entity);
}

/**
 * The day a file stops being covered by the retention period.
 *
 * Calendar years, not 730 days, so a leap year does not shift the date by one. 29 February has no
 * counterpart two years later; JavaScript rolls it to 1 March, which is a day LATER than the
 * nearest real date, and later is the safe direction — a retention period must never be reported as
 * finished before it truly is. Pinned by a test so a future "fix" cannot quietly shorten it.
 */
export function retentionDueAt(uploadedAt: Date, years = RETENTION_YEARS): Date {
  const due = new Date(uploadedAt.getTime());
  due.setUTCFullYear(due.getUTCFullYear() + years);
  return due;
}

/** Has this file passed its retention period? Exactly on the due date it has NOT. */
export function isPastRetention(uploadedAt: Date, now = new Date(), years = RETENTION_YEARS): boolean {
  return now.getTime() > retentionDueAt(uploadedAt, years).getTime();
}

/** Whole days remaining, negative once overdue — what a reviewer wants in the row. */
export function daysUntilDue(uploadedAt: Date, now = new Date(), years = RETENTION_YEARS): number {
  const ms = retentionDueAt(uploadedAt, years).getTime() - now.getTime();
  return Math.ceil(ms / 86_400_000);
}
