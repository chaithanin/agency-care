import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { bangkokToday } from '../common/day-range';
import { ReadTally } from '../common/partial-read';
import { contractValueOf } from '../deals/deal-kind';
import { SellerLinkService } from '../deals/seller-link.service';
import { BookingUnitsService, type BookingRead } from '../integrations/booking/booking-units.service';
import { BookingWebhookService } from '../integrations/booking/booking-webhook.service';
import { latestPerRoom, roomFinder, type BookingMove, type BookingRoom } from '../integrations/booking/booking-units.rules';
import { indexMango, matchDeal, type MangoRowToMatch } from '../integrations/mango-re/deal-match.rules';
import { mangoConnected } from '../integrations/mango-re/mango-re.client';
import { cancelledIn, sellerKeyOf, soldIn, type MangoSaleRow } from '../integrations/mango-re/mango-sales.rules';
import { mangoSellerUsers } from '../manager-report/manager-report.rules';
import { dealsNear, madeAgain, type RoomRow, type RoomRowState } from './room-sales.rules';

/** A guard on the reads that are summed in memory, not a working limit. */
const READ_GUARD = 50_000;
/** How many of the last sales to carry, so a period without one can still say when the last one was. */
const LATEST = 10;

export interface RoomSales {
  /** Mango is connected. Without it nothing is sold or cancelled here; the caller falls back to the deal board. */
  mangoOn: boolean;
  mangoSyncedAt: string | null;
  booking: Omit<BookingRead<unknown>, 'rows'>;
  sold: RoomRow[];
  cancelled: RoomRow[];
  /** What Booking recorded in the period: put on hold, reserved, given up. */
  moves: RoomRow[];
  /** The rooms on hold and reserved in Booking as it stands now. */
  now: RoomRow[];
  /** The rooms an agency is on, held, reserved or sold, with that agency in our list when it is one. */
  taken: (BookingRoom & { agencyId: string | null })[];
  /** The newest sales whatever the period, for a period that has none. */
  latest: RoomRow[];
  /** Every Mango row, for a caller that also counts another period. */
  mango: MangoSaleRow[];
  /** The account behind a Mango row, or null. */
  userOf: (r: MangoSaleRow) => string | null;
  sellerOf: (r: MangoSaleRow) => string;
  findRoom: ReturnType<typeof roomFinder>;
}

/** What a Mango room's seller reads when Mango names none: the dashboard gives these one bar of their own. */
export const NO_MANGO_SELLER = 'No seller on the record';

const MOVE_STATE: Partial<Record<BookingMove['move'], RoomRowState>> = {
  held: 'on_hold', reserved: 'reserved', hold_released: 'hold_released', reservation_cancelled: 'reservation_cancelled',
};

/**
 * The rooms of a period from Mango and Booking, each with its seller, agency, size and price
 * (room-sales.rules.ts). The Manager Report and the work ledger both read this, so the rooms one
 * lists are the rooms the other counts.
 */
@Injectable()
export class RoomSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sellerLinks: SellerLinkService,
    private readonly units: BookingUnitsService,
    private readonly agencies: BookingWebhookService,
  ) {}

  /** `moves: false` for a page that needs the rooms as they stand, not what happened to them. */
  async load(instants: { gte: Date; lt: Date }, reads: ReadTally, opt: { moves?: boolean } = {}): Promise<RoomSales> {
    const mangoOn = mangoConnected();
    const [stored, names, users, rooms, moves] = await Promise.all([
      (mangoOn ? this.prisma.mangoSale.findMany({ take: READ_GUARD }) : Promise.resolve([])).catch(reads.emptyOn('the Mango sales')),
      reads.of('the seller names of Mango and Booking', this.sellerLinks.resolver(), null),
      this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true } }).catch(reads.emptyOn('staff names')),
      this.units.rooms(),
      opt.moves === false ? { connected: true, error: null, readAt: null, rows: [] as BookingMove[] } : this.units.moves(instants.gte, instants.lt),
    ]);
    const mango = stored as unknown as MangoSaleRow[];
    const resolve = (name: string | null) => ({ userId: names ? this.sellerLinks.resolve(name, names).userId : null, userName: null });
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const mangoUsers = mangoSellerUsers(mango, resolve);
    const userOf = (r: MangoSaleRow) => mangoUsers.get(sellerKeyOf(r)) ?? null;
    const sellerOf = (r: MangoSaleRow) => userName.get(userOf(r) ?? '') || r.saleName || r.saleCode || NO_MANGO_SELLER;

    const sold = soldIn(mango, 'book', instants.gte, instants.lt);
    const cancelled = cancelledIn(mango, instants.gte, instants.lt);
    const latest = sold.length ? [] : mango.filter((r) => !r.cancelled && r.bookDate && r.bookDate < instants.lt)
      .sort((a, b) => b.bookDate!.getTime() - a.bookDate!.getTime()).slice(0, LATEST);

    const findRoom = roomFinder(rooms.rows);
    const changed = latestPerRoom(moves.rows.filter((m) => MOVE_STATE[m.move]));
    const held = rooms.rows.filter((r) => r.state === 'on_hold' || r.state === 'reserved');
    const taken = rooms.rows.filter((r) => r.agency && r.state !== 'available' && r.state !== 'other');
    const listed = [...sold, ...cancelled, ...latest];
    const inBooking = new Map(listed.map((r) => [r, findRoom.of(r.projectName, r.building, r.room)]));
    const [deals, agencyByRef] = await Promise.all([
      this.dealsOf(mango, listed, reads),
      this.agencies.matchAgencies([...changed, ...taken].map((r) => r.agency))
        .catch((e) => { reads.emptyOn('the agencies of Booking')(e); return new Map<string, { id: string; name: string }>(); }),
    ]);
    const agencyOf = (ref: string | null) => {
      const hit = ref ? agencyByRef.get(ref.trim().toLowerCase()) : undefined;
      return { agencyId: hit?.id ?? null, agency: hit?.name ?? ref };
    };
    const again = madeAgain(mango);
    // the closers of those deals, by name; a closer who has since left still has a name
    const closerIds = [...new Set([...deals.values()].map((d) => d.closerId).filter(Boolean))] as string[];
    const closerName = new Map((closerIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: closerIds } }, select: { id: true, name: true } }).catch(reads.emptyOn('the closers of the rooms sold'))
      : []).map((u) => [u.id, u.name]));

    const mangoRow = (r: MangoSaleRow, state: 'sold' | 'cancelled'): RoomRow => {
      const when = state === 'sold' ? r.bookDate : r.cancelDate;
      const room = inBooking.get(r) ?? null;
      const deal = deals.get(`${r.maincode}|${r.docno}`);
      const own = deal?.agencyId ? { agencyId: deal.agencyId, agency: deal.agency } : null;
      return {
        id: `${r.maincode}:${r.docno}`, state, date: when ? bangkokToday(when) : null,
        project: r.projectName || r.projectCode || '—', room: [r.building, r.room].filter(Boolean).join(' · ') || r.unitCode || '—', building: r.building, roomNo: r.room,
        size: room?.size ?? null, type: r.roomType ?? room?.type ?? null, value: r.netAmount,
        userId: userOf(r), seller: sellerOf(r),
        closerUserId: deal?.closerId ?? null, closer: deal?.closerId ? closerName.get(deal.closerId) ?? null : null,
        ...(own ?? agencyOf(room?.agency ?? null)),
        customer: r.customerName, number: r.contractNumber || r.bookNumber || null,
        source: 'mango', bookingId: deal?.id ?? null, url: room?.url ?? null, again: again.has(`${r.maincode}|${r.docno}`), units: 1,
      };
    };
    const bookingRow = (r: BookingRoom | BookingMove, state: RoomRowState, id: string, at: string | null): RoomRow => {
      const userId = resolve(r.seller).userId;
      const known = findRoom.of(r.project, r.building, r.room);
      return {
        id, state, date: at && !Number.isNaN(Date.parse(at)) ? bangkokToday(new Date(at)) : null,
        project: r.project, room: [r.building, r.room].filter(Boolean).join(' · '), building: r.building, roomNo: r.room,
        size: r.size ?? known?.size ?? null, type: r.type ?? known?.type ?? null, value: r.price ?? known?.price ?? null,
        userId, seller: userName.get(userId ?? '') || r.seller || 'No seller on the room', closerUserId: null, closer: null, ...agencyOf(r.agency),
        customer: null, number: null, source: 'booking', bookingId: null, url: r.url, again: false, units: 1,
      };
    };
    return {
      mangoOn,
      mangoSyncedAt: mango.length ? new Date(Math.max(...mango.map((r) => new Date((r as unknown as { syncedAt?: Date }).syncedAt ?? 0).getTime()))).toISOString() : null,
      booking: rooms.error || !rooms.connected ? { connected: rooms.connected, error: rooms.error, readAt: rooms.readAt }
        : { connected: true, error: moves.error, readAt: rooms.readAt },
      sold: sold.map((r) => mangoRow(r, 'sold')),
      cancelled: cancelled.map((r) => mangoRow(r, 'cancelled')),
      latest: latest.map((r) => mangoRow(r, 'sold')),
      moves: changed.map((m) => bookingRow(m, MOVE_STATE[m.move]!, `move:${m.id}`, m.at)),
      now: held.map((r) => bookingRow(r, r.state as RoomRowState, `room:${r.project}|${r.building ?? ''}|${r.room}`, r.since)),
      taken: taken.map((r) => ({ ...r, agencyId: agencyOf(r.agency).agencyId })),
      mango, userOf, sellerOf, findRoom,
    };
  }

  /** Our own deal on each of these Mango rooms - see `dealsOfMangoRooms`. */
  private dealsOf(mango: MangoSaleRow[], listed: MangoSaleRow[], reads: ReadTally) {
    return dealsOfMangoRooms(this.prisma, mango, listed, reads);
  }
}

/** Our deal on a Mango room, as `dealsOfMangoRooms` finds it. */
export interface DealOfRoom { id: string; agencyId: string | null; agency: string | null; closerId: string | null; leadId: string | null }

/**
 * Our own deal on each of these Mango rooms, by the rule of the Mango comparison (deal-match.rules),
 * keyed `maincode|docno`. `mango` is every Mango row (a unit alone matches only when exactly one row
 * anywhere carries it); `listed` is the rooms asked about. Sold and cancelled rows are matched apart:
 * a room that was cancelled and sold again is two rows, and looked up together neither would be the
 * only one. A function, so the Manager Report's rooms and the Sold tab's sales report
 * (deals/sold-report.service.ts) find the same deal for the same room.
 */
export async function dealsOfMangoRooms(
  prisma: PrismaService, mango: readonly MangoRowToMatch[], listed: readonly MangoRowToMatch[], reads: ReadTally,
): Promise<Map<string, DealOfRoom>> {
  const out = new Map<string, DealOfRoom>();
  if (!listed.length) return out;
  const [stored, projects] = await Promise.all([prisma.booking.findMany({
    where: { deletedAt: null, dataScope: { not: 'legacy' } },
    select: {
      id: true, bookingNo: true, projectName: true, projectId: true, interestedProjects: true, unit: true, customerName: true, agencyId: true, agentName: true,
      closerId: true, dealType: true, sellingPrice: true, discount: true, rentMonthly: true, rentMonths: true, leadId: true,
    },
    take: READ_GUARD,
  }).catch(reads.emptyOn('the deals of the rooms sold')),
  prisma.project.findMany({ select: { id: true, name: true } }).catch(reads.emptyOn('the project names'))]);
  // the project typed on the deal, or the one picked from the list, as Sold Deals reads it
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const deals = dealsNear(stored.map((d) => ({ ...d, projectName: d.projectName || (d.projectId ? projectName.get(d.projectId) ?? null : null) || d.interestedProjects?.[0] || null })), listed);
  if (!deals.length) return out;
  const ids = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
  const names = new Map((ids.length
    ? await prisma.agency.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }).catch(reads.emptyOn('deal agencies'))
    : []).map((a) => [a.id, a.name]));
  for (const rows of [mango.filter((r) => !r.cancelled), listed.filter((r) => r.cancelled)]) {
    if (!rows.length) continue;
    const index = indexMango(rows);
    for (const d of deals) {
      const m = matchDeal(
        { id: d.id, bookingNo: d.bookingNo, projectName: d.projectName, unit: d.unit, customerName: d.customerName, value: contractValueOf(d as never) },
        index, { connected: true, rows: rows.length },
      );
      if (!m.docno) continue;
      const key = `${m.maincode}|${m.docno}`;
      if (!out.get(key)?.agencyId) {
        out.set(key, { id: d.id, agencyId: d.agencyId, agency: d.agencyId ? names.get(d.agencyId) ?? d.agentName : null, closerId: d.closerId ?? null, leadId: d.leadId ?? null });
      }
    }
  }
  return out;
}
