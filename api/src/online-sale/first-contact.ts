/**
 * Online Sale (2026-11-27): the moment an online lead was first answered — the 1-hour target is
 * measured by it and the reminders stop on it. EVERY way of reaching the customer calls this
 * (review, 2026-11-27: only the Contacted button did, so a seller who answered in the WhatsApp
 * Inbox was still chased and the manager still told):
 *   - Contacted (except a note)            customer-lead.service.ts recordContact
 *   - a reply on WhatsApp, from either inbox  meta-whatsapp.service.ts
 *   - a Facebook, Instagram or LINE reply  inbox.service.ts (and from Meta's own inbox, meta-messaging.service.ts)
 *   - an activity logged (call, LINE, …)   automation.service.ts onActivityLogged
 *   - the customer checked in at the gallery  gallery-appointment.service.ts
 *   - a customer brought by an agency      agency-matrix.service.ts
 *   - an answer sent from respond.io       respondio-sync.service.ts
 * Not here: the Call Log. Calls are matched to leads only when the list is shown, and arrive hourly.
 *
 * One conditional UPDATE: only a lead still waiting, only a contact made after the lead arrived (by
 * the customer's own date when the record was copied in later, 2026-12-08), and two saves at once
 * cannot both write (the first wins).
 */
export interface FirstContactDb {
  $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number>;
}

export async function markFirstContact(db: FirstContactDb, leadId: string | null | undefined, at: Date = new Date()): Promise<boolean> {
  if (!leadId) return false;
  // never throws (not even synchronously): it runs AFTER the contact itself — a WhatsApp reply
  // already sent, a check-in already saved — and must not turn that into an error
  const n = await Promise.resolve()
    .then(() => db.$executeRawUnsafe(
      `UPDATE "customer_leads" SET "first_contacted_at" = $2
        WHERE "id" = $1 AND "first_contacted_at" IS NULL
          AND ("created_at" <= $2 + interval '1 minute' OR "original_created_at" <= $2 + interval '1 minute')`,
      leadId, at,
    ))
    .catch(() => 0);
  return n > 0;
}
