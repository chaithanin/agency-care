/**
 * The rooms of Booking (booking.chaithanin.com) as Agency Care reports them (owner, 2026-12-08:
 * "connect it to Mango and to the booking system to show which unit we sold, holding, cancel
 * reservation, and by which seller, show project name and room number, size, price").
 *
 * Booking knows what Mango does not: which rooms are on hold or reserved today, the size of every
 * room, and the agency on it. Mango stays the record of a SALE (the same rule as CRM 360), so nothing
 * here is counted as sold by the Manager Report.
 *
 * Booking names five steps; its own screen words are in brackets:
 *   HOLDING (Pending) -> RESERVED (Reserved) -> BOOKED (Waiting Payment) -> SOLD (Booked)
 * and a room given up goes back to AVAILABLE. A room's `note` may hold a customer's details, so it is
 * never read here.
 *
 * No I/O in this file.
 */
import { buildingKey, normaliseKey, projectsAgree, dealUnitKeysIn } from '../mango-re/deal-match.rules';
import { bookingRoomUrl } from './booking-quotations.rules';

/** One room as `GET /api/integration/v1/units` sends it, the fields we read. */
export interface BookingUnitIn {
  project?: string | null; building?: string | null; floor?: string | null; unit?: string | null;
  status?: string | null; statusCode?: string | null; type?: string | null; size?: number | string | null;
  price?: unknown; quota?: string | null; agency?: string | null; sale?: string | null;
  bookingRef?: string | null; bookingTime?: string | null; updatedAt?: string | null;
}

/** One status change as `GET /api/integration/v1/events` sends it. */
export interface BookingEventIn {
  id?: string | null; occurredAt?: string | null; project?: string | null;
  room?: { code?: string | null; building?: string | null; floor?: string | null; type?: string | null; size?: unknown; sizeValue?: unknown } | string | null;
  fromStatusCode?: string | null; toStatusCode?: string | null;
  quota?: string | null; price?: unknown; agency?: string | null; sale?: string | null;
}

export type RoomState = 'available' | 'on_hold' | 'reserved' | 'sold' | 'other';

export interface BookingRoom {
  project: string; building: string | null; floor: string | null; room: string;
  state: RoomState; status: string | null; type: string | null;
  /** Square metres. Null when Booking has none. */
  size: number | null; price: number | null; quota: string | null;
  agency: string | null; seller: string | null;
  /** When it was booked, else when it last changed. */
  since: string | null;
  url: string;
}

const text = (v: unknown) => { const t = String(v ?? '').trim(); return t && t !== '-' ? t : null; };
const positive = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[, ]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

export function roomState(code: unknown): RoomState {
  switch (String(code ?? '').trim().toUpperCase()) {
    case 'AVAILABLE': return 'available';
    case 'HOLDING': return 'on_hold';
    // "Waiting Payment" is a reservation whose money has not arrived
    case 'RESERVED': case 'BOOKED': return 'reserved';
    case 'SOLD': return 'sold';
    default: return 'other';
  }
}

/** The price for the room's quota (Thai company / foreign / Thai), or the one price it has. */
export function roomPrice(price: unknown, quota: unknown): number | null {
  if (price && typeof price === 'object') {
    const p = price as Record<string, unknown>;
    const q = String(quota ?? '').trim().toLowerCase();
    return positive(p[q]) ?? positive(p.tc) ?? positive(p.fq) ?? positive(p.tq);
  }
  return positive(price);
}

export function roomOf(u: BookingUnitIn, base: string): BookingRoom | null {
  const room = text(u.unit);
  if (!room) return null;
  return {
    project: text(u.project) ?? '—', building: text(u.building), floor: text(u.floor), room,
    state: roomState(u.statusCode), status: text(u.status), type: text(u.type),
    size: positive(u.size), price: roomPrice(u.price, u.quota), quota: text(u.quota),
    agency: text(u.agency), seller: text(u.sale),
    since: text(u.bookingTime) ?? text(u.updatedAt),
    url: bookingRoomUrl(base, u.project, u.unit),
  };
}

/** What a status change means. A change that is none of these (a price, a block) is left out. */
export type RoomMove = 'held' | 'reserved' | 'hold_released' | 'reservation_cancelled' | 'sold' | 'sale_cancelled';

export function roomMove(fromCode: unknown, toCode: unknown): RoomMove | null {
  const from = roomState(fromCode);
  const to = roomState(toCode);
  if (from === to) return null;
  if (to === 'sold') return 'sold';
  if (from === 'sold') return 'sale_cancelled';
  // from "waiting payment" back to a short hold: the reservation itself was given up
  if (from === 'reserved') return 'reservation_cancelled';
  if (to === 'reserved') return 'reserved';
  if (to === 'on_hold') return 'held';
  if (from === 'on_hold') return 'hold_released';
  return null;
}

export interface BookingMove {
  id: string; at: string; move: RoomMove;
  project: string; building: string | null; room: string; type: string | null; size: number | null; price: number | null;
  agency: string | null; seller: string | null; url: string;
}

/**
 * The moves in time order. Giving a room up clears the agency and the seller from it, so a
 * cancellation without names takes the names the room carried at the step before.
 */
export function movesOf(events: readonly BookingEventIn[], base: string): BookingMove[] {
  const carried = new Map<string, { agency: string | null; seller: string | null }>();
  const out: BookingMove[] = [];
  const sorted = [...events].sort((a, b) => String(a.occurredAt ?? '').localeCompare(String(b.occurredAt ?? '')));
  for (const e of sorted) {
    const r = typeof e.room === 'string' ? { code: e.room } : (e.room ?? {});
    const room = text(r.code);
    const at = e.occurredAt ? new Date(e.occurredAt) : null;
    if (!room || !at || Number.isNaN(at.getTime())) continue;
    const key = `${normaliseKey(e.project)}|${normaliseKey(room)}`;
    const before = carried.get(key);
    const own = { agency: text(e.agency), seller: text(e.sale) };
    const move = roomMove(e.fromStatusCode, e.toStatusCode);
    const givenUp = move === 'hold_released' || move === 'reservation_cancelled' || move === 'sale_cancelled';
    const who = givenUp ? { agency: own.agency ?? before?.agency ?? null, seller: own.seller ?? before?.seller ?? null } : own;
    carried.set(key, givenUp ? { agency: null, seller: null } : { agency: own.agency ?? before?.agency ?? null, seller: own.seller ?? before?.seller ?? null });
    if (!move) continue;
    out.push({
      id: text(e.id) ?? `${key}|${at.toISOString()}`, at: at.toISOString(), move,
      project: text(e.project) ?? '—', building: text((r as { building?: unknown }).building), room,
      type: text((r as { type?: unknown }).type),
      size: positive((r as { sizeValue?: unknown }).sizeValue) ?? positive((r as { size?: unknown }).size),
      price: roomPrice(e.price, e.quota), ...who, url: bookingRoomUrl(base, e.project, room),
    });
  }
  return out;
}

/**
 * The last thing that happened to each room and kind of move. A room held, released and held again
 * in the week is one room on hold, as a deal is one deal on the board (latestMovePerDeal).
 */
export function latestPerRoom(moves: readonly BookingMove[]): BookingMove[] {
  const best = new Map<string, BookingMove>();
  for (const m of moves) {
    const k = `${normaliseKey(m.project)}|${normaliseKey(m.building)}|${normaliseKey(m.room)}|${m.move}`;
    const had = best.get(k);
    if (!had || m.at > had.at) best.set(k, m);
  }
  return [...best.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * Finds the Booking room another system is talking about: Mango keeps "B" and "320" apart, a deal is
 * typed "B320", Booking has either. The project must agree, and the key must name ONE room there - a
 * size taken from the wrong building would be a wrong fact on a sale.
 */
export function roomFinder(rooms: readonly BookingRoom[]) {
  const byKey = new Map<string, BookingRoom[]>();
  for (const r of rooms) {
    for (const k of roomKeys(r.building, r.room)) byKey.set(k, [...(byKey.get(k) ?? []), r]);
  }
  const one = (key: string, project: unknown) => {
    const hits = (byKey.get(key) ?? []).filter((r) => projectsAgree(project, r.project));
    return hits.length === 1 ? hits[0] : null;
  };
  return {
    /** A Mango row: its building and room number. */
    of(project: unknown, building: unknown, room: unknown): BookingRoom | null {
      const b = buildingKey(building);
      const n = normaliseKey(room);
      if (!n) return null;
      return (b ? one(`${b}${n}`, project) : null) ?? one(n, project);
    },
    /** A deal's unit as it was typed, when it names one room. */
    typed(project: unknown, unit: unknown): BookingRoom | null {
      const found = new Set<BookingRoom>();
      for (const k of dealUnitKeysIn(unit, project)) { const r = one(k, project); if (r) found.add(r); }
      return found.size === 1 ? [...found][0] : null;
    },
  };
}

function roomKeys(building: unknown, room: unknown): string[] {
  const n = normaliseKey(room);
  const b = buildingKey(building);
  return [...new Set([n, b && !n.startsWith(b) ? `${b}${n}` : n].filter(Boolean))];
}
