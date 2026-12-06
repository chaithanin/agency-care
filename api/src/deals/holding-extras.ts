import { HOLDING_STAGE_KEYS } from './holding-bucket.rules';

/**
 * What the holding rows need beyond the deal itself (owner, 2026-12-05: "Holding / Reservation -
 * not updated, wrong data"):
 *
 *   - the project, room and type of a deal whose rooms were picked with the unit picker. The rows
 *     read the deal's text columns (`projectName`, `unit`, `roomType`, `sellingPrice`), which the
 *     deal editor never writes - it writes `projectId` and `unitIds` - so those deals showed "—"
 *     and ฿0
 *   - when the deal really entered the bucket. `stageChangedAt` is re-stamped by paths that did not
 *     change the stage (saving an office visit) and left stale by others (the Booking page), so the
 *     stage history wins when it has the answer
 *   - whether the room is already booked or sold in the unit master, which means the deal was not
 *     moved on when the room went
 *
 * Every read fails soft: a holding row with a blank room is better than no CRM 360 page.
 */
export interface HoldingUnitInfo { project: string; room: string; roomType: string | null; status: string; price: number | null }
export interface HoldingExtras {
  project: Map<string, string>;
  unit: Map<string, HoldingUnitInfo>;
  enteredAt: Map<string, Date>;
}

type Db = {
  project: { findMany: (a: any) => Promise<Array<{ id: string; name: string }>> };
  unit: { findMany: (a: any) => Promise<Array<{ id: string; project: string; room: string; roomType: string | null; status: string; priceTC: number | null; priceFQ: number | null; priceTQ: number | null }>> };
  leadStatusHistory: { findMany: (a: any) => Promise<Array<{ bookingId: string; oldStage: string | null; newStage: string; changedAt: Date }>> };
};

const HOLD = new Set(HOLDING_STAGE_KEYS);

/** A read that cannot take the page down: a rejected query, or a client without that table. */
async function soft<T>(run: () => Promise<T[]>): Promise<T[]> {
  try { return await run(); } catch { return []; }
}

/** When a deal's current stay in the bucket began, from its stage history (newest first). */
export function enteredBucketAt(history: Array<{ oldStage: string | null; newStage: string; changedAt: Date }>): Date | null {
  let since: Date | null = null;
  for (const r of history) {
    if (!HOLD.has(r.newStage)) break;
    since = r.changedAt;
    // holding -> reservation is a move inside the bucket: keep walking back to the way in
    if (!r.oldStage || !HOLD.has(r.oldStage)) break;
  }
  return since;
}

export async function loadHoldingExtras(
  db: Db,
  deals: Array<{ id: string; projectId?: string | null; unitIds?: string[] | null; unitId?: string | null }>,
): Promise<HoldingExtras> {
  const projectIds = [...new Set(deals.map((d) => d.projectId).filter(Boolean))] as string[];
  const unitIds = [...new Set(deals.flatMap((d) => [d.unitId, ...(d.unitIds ?? [])]).filter(Boolean))] as string[];
  const ids = deals.map((d) => d.id);
  const [projects, units, history] = await Promise.all([
    projectIds.length ? soft(() => db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })) : [],
    unitIds.length
      ? soft(() => db.unit.findMany({
        where: { id: { in: unitIds } },
        select: { id: true, project: true, room: true, roomType: true, status: true, priceTC: true, priceFQ: true, priceTQ: true },
      }))
      : [],
    ids.length
      ? soft(() => db.leadStatusHistory.findMany({
        where: { bookingId: { in: ids } },
        orderBy: { changedAt: 'desc' },
        select: { bookingId: true, oldStage: true, newStage: true, changedAt: true },
      }))
      : [],
  ]);
  const byDeal = new Map<string, typeof history>();
  for (const h of history) {
    const list = byDeal.get(h.bookingId) ?? [];
    list.push(h);
    byDeal.set(h.bookingId, list);
  }
  const enteredAt = new Map<string, Date>();
  for (const [id, list] of byDeal) {
    const at = enteredBucketAt(list);
    if (at) enteredAt.set(id, at);
  }
  return {
    project: new Map(projects.map((p) => [p.id, p.name])),
    unit: new Map(units.map((u) => [u.id, {
      project: u.project, room: u.room, roomType: u.roomType, status: u.status,
      price: u.priceTC ?? u.priceFQ ?? u.priceTQ ?? null,
    }])),
    enteredAt,
  };
}
