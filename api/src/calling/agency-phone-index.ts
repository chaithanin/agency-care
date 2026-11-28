import type { PrismaService } from '../prisma/prisma.service';
import {
  type AgencyNumber,
  type AgencyPhoneIndex,
  buildAgencyPhoneIndex,
  matchCallToAgency,
  otherPartyNumber,
  ourSideNumber,
  phoneKey,
} from './agency-phone-match.rules';

/**
 * Reads every number the schema stores for an agency and builds the index the rule matches with
 * (agency-phone-match.rules.ts).
 *
 *   agencies.phone, agencies.whatsapp       the agency's own record
 *   agency_staff.phone                      current staff (a former staff member's number is
 *                                           passed as `formerStaff`, see the rule)
 *   bookings.agent_phone                    the agency salesperson on a live deal
 *   holding_units.agent_phone               the agency salesperson on a held unit
 *   agency_promotions.contact_phone         the agency's contact on an offer
 *
 * The schema has no phone for an agency's owner or manager (only `owner_name` / `manager_name`),
 * and `agency_leads.phone` belongs to a prospect with no agency id, so neither is read.
 * `employees.phone` is read as OUR numbers - never an agency's.
 *
 * No query here swallows its error. An index built from some of the sources would see a number
 * two agencies share as belonging to one of them - the exact guess the rule exists to refuse.
 */
export async function loadAgencyPhoneIndex(
  db: PrismaService,
  ourExtra: readonly (string | null | undefined)[] = [],
): Promise<AgencyPhoneIndex> {
  return buildAgencyPhoneIndex(await loadAgencyNumbers(db, ourExtra));
}

/** Every agency number with the field it came from, and the numbers the index must leave out. */
export async function loadAgencyNumbers(
  db: PrismaService,
  ourExtra: readonly (string | null | undefined)[] = [],
): Promise<{ numbers: AgencyNumber[]; formerStaff: { agencyId: string; raw: string | null }[]; ourNumbers: (string | null | undefined)[]; inactive: string[] }> {
  const [agencies, staff, deals, holdings, promotions, employees] = await Promise.all([
    db.agency.findMany({ select: { id: true, phone: true, whatsapp: true, status: true } }),
    db.agencyStaff.findMany({ where: { phone: { not: null } }, select: { agencyId: true, phone: true, isActive: true } }),
    db.booking.findMany({
      where: { agencyId: { not: null }, agentPhone: { not: null }, deletedAt: null },
      select: { agencyId: true, agentPhone: true },
    }),
    db.holdingUnit.findMany({
      where: { agencyId: { not: null }, agentPhone: { not: null } },
      select: { agencyId: true, agentPhone: true },
    }),
    db.agencyPromotion.findMany({ where: { contactPhone: { not: null } }, select: { agencyId: true, contactPhone: true } }),
    db.employee.findMany({ where: { phone: { not: null } }, select: { phone: true } }),
  ]);

  const numbers: AgencyNumber[] = [
    ...agencies.flatMap((a) => [
      { agencyId: a.id, raw: a.phone, source: 'agency_phone' as const },
      { agencyId: a.id, raw: a.whatsapp, source: 'agency_whatsapp' as const },
    ]),
    ...staff.filter((s) => s.isActive).map((s) => ({ agencyId: s.agencyId, raw: s.phone, source: 'staff_phone' as const })),
    ...deals.map((d) => ({ agencyId: d.agencyId as string, raw: d.agentPhone, source: 'deal_agent_phone' as const })),
    ...holdings.map((h) => ({ agencyId: h.agencyId as string, raw: h.agentPhone, source: 'holding_agent_phone' as const })),
    ...promotions.map((p) => ({ agencyId: p.agencyId, raw: p.contactPhone, source: 'promotion_contact_phone' as const })),
  ];
  return {
    numbers,
    formerStaff: staff.filter((s) => !s.isActive).map((s) => ({ agencyId: s.agencyId, raw: s.phone })),
    ourNumbers: [...employees.map((e) => e.phone), ...ourExtra],
    // Only an explicit `inactive` closes an agency for the rule; a row that does not say stays open.
    inactive: agencies.filter((a) => (a as { status?: string }).status === 'inactive').map((a) => a.id),
  };
}

export interface CallLinkResult {
  /** Rows read: every call with no agency. */
  scanned: number;
  /** Rows this run set an agency on. */
  linked: number;
  /** Rows whose number is on more than one agency - left unlinked on purpose. */
  shared: number;
  /** Rows whose number is on no agency, or is not a whole number. */
  unmatched: number;
}

const CHUNK = 500;

/**
 * Link every call that has no agency yet, by the rule. Never touches a call that already has one:
 * the rows are read with `agencyId: null` AND every update repeats `agencyId: null`, so a link made
 * between the read and the write (the sync, a person) is never overwritten. Running it twice links
 * nothing the second time.
 *
 * `onLinked` receives the ids actually linked to each agency (re-read after the write), so the
 * caller can keep a record that undoes exactly this run.
 */
export async function linkUnlinkedCalls(
  db: PrismaService,
  onLinked?: (agencyId: string, callIds: string[]) => Promise<void>,
): Promise<CallLinkResult> {
  const rows = await db.callHistory.findMany({
    where: { agencyId: null },
    select: { id: true, direction: true, fromNumber: true, toNumber: true },
  });
  const result: CallLinkResult = { scanned: rows.length, linked: 0, shared: 0, unmatched: 0 };
  if (!rows.length) return result;

  const index = await loadAgencyPhoneIndex(db, rows.map(ourSideNumber));
  const byAgency = new Map<string, string[]>();
  for (const r of rows) {
    const agencyId = matchCallToAgency(index, r);
    if (agencyId) {
      const list = byAgency.get(agencyId) ?? [];
      list.push(r.id);
      byAgency.set(agencyId, list);
      continue;
    }
    // Why it stayed unlinked, for the log: a number on several agencies, or on none.
    if (index.contested.has(phoneKey(otherPartyNumber(r)) ?? '')) result.shared++;
    else result.unmatched++;
  }

  for (const [agencyId, ids] of byAgency) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const res = await db.callHistory.updateMany({
        where: { id: { in: chunk }, agencyId: null },
        data: { agencyId },
      });
      result.linked += res.count;
      if (onLinked && res.count) {
        const now = await db.callHistory.findMany({ where: { id: { in: chunk }, agencyId }, select: { id: true } });
        await onLinked(agencyId, now.map((x) => x.id));
      }
    }
  }
  return result;
}

export const CALL_AGENCY_BACKFILL_KEY = 'call-agency-phone-link-v1';
export const CALL_AGENCY_BACKFILL_TABLE = 'call_agency_backfill';

/**
 * Record links this system made, so they can be undone (the SQL is on runCallAgencyBackfill).
 * The boot back-fill and the hourly job (calling.scheduler.ts) both write here; `linked_at` tells them apart.
 */
export async function recordCallLinks(db: PrismaService, agencyId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.$executeRawUnsafe(
    `INSERT INTO "${CALL_AGENCY_BACKFILL_TABLE}" ("call_id", "agency_id")
     SELECT unnest($1::text[]), $2 ON CONFLICT ("call_id") DO NOTHING`,
    ids, agencyId,
  );
}

/**
 * The one-time back-fill run at boot (prisma.service.ts): link the calls already in `call_history`
 * that have no agency, by the same rule the sync now applies to new ones.
 *
 * - Runs once, marked in `data_fixups` like the other one-time data changes. Nothing is marked on
 *   failure, so the next start retries; a retry is harmless because only `agency_id IS NULL` rows
 *   are ever written.
 * - Never overwrites a non-null `agency_id`, never clears one.
 * - Records every call it linked in `call_agency_backfill` (call id, agency id), so this run alone
 *   can be undone:
 *     UPDATE "call_history" c SET "agency_id" = NULL FROM "call_agency_backfill" b
 *      WHERE c."id" = b."call_id" AND c."agency_id" = b."agency_id";
 *     DELETE FROM "data_fixups" WHERE "key" = 'call-agency-phone-link-v1';
 * - Logs how many rows it linked, and how many it left alone and why.
 */
export async function runCallAgencyBackfill(
  db: PrismaService,
  logger: { log: (m: string) => void; warn: (m: string) => void },
): Promise<CallLinkResult | null> {
  try {
    await db.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "data_fixups" ("key" TEXT PRIMARY KEY, "ran_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "note" TEXT)`,
    );
    await db.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${CALL_AGENCY_BACKFILL_TABLE}" (
         "call_id" TEXT PRIMARY KEY, "agency_id" TEXT NOT NULL, "linked_at" TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    const done = await db.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "data_fixups" WHERE "key" = $1`, CALL_AGENCY_BACKFILL_KEY);
    if (done.length) { logger.log('Calls linked to agencies by phone number (linked earlier)'); return null; }

    const r = await linkUnlinkedCalls(db, (agencyId, ids) => recordCallLinks(db, agencyId, ids));
    const note = `linked ${r.linked} of ${r.scanned} unlinked call(s); ${r.shared} left unlinked because the number is on more than one agency; ${r.unmatched} on no agency`;
    await db.$executeRawUnsafe(
      `INSERT INTO "data_fixups" ("key", "note") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING`,
      CALL_AGENCY_BACKFILL_KEY, note,
    );
    logger.log(`Calls linked to agencies by phone number (${note})`);
    return r;
  } catch (e) {
    logger.warn(`call agency back-fill: ${(e as Error).message}`);
    return null;
  }
}
