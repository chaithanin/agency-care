import { BadRequestException } from '@nestjs/common';
import { SPENDING_MOVES } from '../material-request/material-request.rules';
import { RESERVING_STAGES } from './requisition.rules';

/**
 * Flow-2 promises, as the OLD spenders must see them.
 *
 * An approved flow-2 request holds `approved − issued` of each item at its project's warehouse. The old
 * code that decides what is free (the old request screens' form and approval, and every move that takes
 * stock out of the ledger) knew only the old requests' promises. Without this, a leaflet promised to an
 * agency's approved requisition could be handed to somebody else through the Inventory page, and the
 * agency's request would then fail at hand-over.
 *
 * Every function here is safe on a database where the migration has not run: `to_regclass` answers NULL
 * for a table that is not there, where a failed query would also have aborted the surrounding transaction.
 */
type Db = { $queryRaw: (q: TemplateStringsArray, ...v: unknown[]) => Promise<unknown> };

const TABLE_THERE = async (db: Db): Promise<boolean> => {
  const r = (await db.$queryRaw`SELECT to_regclass('public.material_request_items') IS NOT NULL AS "there"`) as { there: boolean }[];
  return r[0]?.there === true;
};

/** What flow-2 requests hold, per item, across every warehouse. */
export async function flow2HeldByItem(db: Db): Promise<Record<string, number>> {
  // a reader without raw SQL (a test double) has no flow-2 requests to ask about
  if (typeof db?.$queryRaw !== 'function' || !(await TABLE_THERE(db))) return {};
  const rows = (await db.$queryRaw`
    SELECT i."item_id" AS "itemId", COALESCE(SUM(i."approved_qty" - i."issued_qty"), 0)::int AS "held"
    FROM "material_request_items" i JOIN "material_requests" r ON r."id" = i."request_id"
    WHERE r."stage" = ANY(${[...RESERVING_STAGES]}::text[]) GROUP BY i."item_id"`) as { itemId: string; held: number }[];
  return Object.fromEntries(rows.map((r) => [r.itemId, r.held]));
}

export interface SpendingMove { itemId: string; locationId: string; type: string; qty: number; refType?: string; refId?: string }

/**
 * A spend at one warehouse may not eat into what flow-2 requests hold THERE. Called inside the
 * move's transaction, after the promise lock is taken. The hand-over of a request is not refused for
 * its own promise (its issue record is written first, and names it).
 */
export async function assertFlow2PromisesKept(tx: Db, dto: SpendingMove): Promise<void> {
  if (!SPENDING_MOVES.includes(dto.type)) return;
  if (typeof tx?.$queryRaw !== 'function' || !(await TABLE_THERE(tx))) return;
  const own = dto.refType === 'mr_issue' && dto.refId
    ? ((await tx.$queryRaw`SELECT "request_id" AS "id" FROM "material_request_issues" WHERE "id" = ${dto.refId}`) as { id: string }[])[0]?.id ?? null
    : null;
  const held = (await tx.$queryRaw`
    SELECT r."request_no" AS "requestNo", SUM(i."approved_qty" - i."issued_qty")::int AS "qty"
    FROM "material_request_items" i JOIN "material_requests" r ON r."id" = i."request_id"
    WHERE i."item_id" = ${dto.itemId} AND r."location_id" = ${dto.locationId} AND r."stage" = ANY(${[...RESERVING_STAGES]}::text[])
      AND (${own}::text IS NULL OR r."id" <> ${own})
    GROUP BY r."request_no" HAVING SUM(i."approved_qty" - i."issued_qty") > 0`) as { requestNo: string; qty: number }[];
  if (!held.length) return;
  const promised = held.reduce((n, h) => n + h.qty, 0);
  const bal = (await tx.$queryRaw`SELECT "qty" FROM "stock_balances" WHERE "item_id" = ${dto.itemId} AND "location_id" = ${dto.locationId}`) as { qty: number }[];
  const free = Math.max(0, (bal[0]?.qty ?? 0) - promised);
  if (Math.abs(dto.qty) <= free) return;
  const list = held.map((h) => h.requestNo).slice(0, 5).join(', ') + (held.length > 5 ? ` and ${held.length - 5} more` : '');
  throw new BadRequestException(`Only ${free} free at this location — ${promised} promised to approved marketing requisitions (${list}). Hand those over or cancel one first, or receive more stock.`);
}
