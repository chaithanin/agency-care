import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingEventIn, BookingMove, BookingRoom, BookingUnitIn, movesOf, roomOf } from './booking-units.rules';

/**
 * Reads the rooms and their status changes from Booking, with the key the quotations use
 * (`BOOKING_API_KEY`; booking-quotations.service.ts). Nothing is stored and nothing is written to
 * Booking.
 *
 * The rooms are kept in memory for ten minutes: a report asks for them on every open, and the whole
 * list is a few pages. A failed read is reported as such and the last good list is NOT shown as if it
 * were current: "no room on hold" and "could not ask Booking" are different facts.
 */

export interface BookingRead<T> {
  connected: boolean;
  /** Why it could not be read, in words for the page. Null when it was read. */
  error: string | null;
  /** When Booking was asked. */
  readAt: string | null;
  rows: T[];
}

const ROOMS_MS = 10 * 60_000;
const MOVES_MS = 5 * 60_000;
/** After a failure the next open waits this long before asking again, so a page is not slowed each time. */
const RETRY_MS = 60_000;
/** 500 rows a page. */
const MAX_PAGES = 40;

@Injectable()
export class BookingUnitsService {
  private readonly logger = new Logger(BookingUnitsService.name);
  private roomsAt: { until: number; read: Promise<BookingRead<BookingRoom>> } | null = null;
  private movesAt = new Map<string, { until: number; read: Promise<BookingRead<BookingMove>> }>();

  constructor(private readonly config: ConfigService) {}

  private get base(): string {
    return (this.config.get<string>('BOOKING_API_URL') || 'https://booking.chaithanin.com').trim().replace(/\/+$/, '');
  }

  private get key(): string {
    return (this.config.get<string>('BOOKING_API_KEY') || '').trim();
  }

  /** Every room Booking has, as it stands now. */
  async rooms(): Promise<BookingRead<BookingRoom>> {
    if (!this.key) return { connected: false, error: null, readAt: null, rows: [] };
    if (this.roomsAt && this.roomsAt.until > Date.now()) return this.roomsAt.read;
    const read = this.readRooms();
    const slot = { until: Date.now() + ROOMS_MS, read };
    this.roomsAt = slot;
    const done = await read;
    if (done.error) slot.until = Date.now() + RETRY_MS;
    return done;
  }

  /** The status changes in [from, toExcl), oldest first. */
  async moves(from: Date, toExcl: Date): Promise<BookingRead<BookingMove>> {
    if (!this.key) return { connected: false, error: null, readAt: null, rows: [] };
    const k = `${from.toISOString()}|${toExcl.toISOString()}`;
    const had = this.movesAt.get(k);
    if (had && had.until > Date.now()) return had.read;
    for (const [key, v] of this.movesAt) if (v.until <= Date.now()) this.movesAt.delete(key);
    const read = this.readMoves(from, toExcl);
    const slot = { until: Date.now() + MOVES_MS, read };
    this.movesAt.set(k, slot);
    const done = await read;
    if (done.error) slot.until = Date.now() + RETRY_MS;
    return done;
  }

  private async readRooms(): Promise<BookingRead<BookingRoom>> {
    const readAt = new Date().toISOString();
    const got: BookingUnitIn[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await this.get<{ data?: BookingUnitIn[]; pages?: number }>(`units?limit=500&page=${page}`, 'read:units');
      if ('error' in r) return { connected: true, error: r.error, readAt, rows: [] };
      const data = Array.isArray(r.body.data) ? r.body.data : [];
      got.push(...data);
      if (!data.length || page >= (r.body.pages ?? 1)) break;
    }
    return { connected: true, error: null, readAt, rows: got.map((u) => roomOf(u, this.base)).filter((x): x is BookingRoom => !!x) };
  }

  private async readMoves(from: Date, toExcl: Date): Promise<BookingRead<BookingMove>> {
    const readAt = new Date().toISOString();
    const got: BookingEventIn[] = [];
    let cursor = '';
    for (let page = 1; page <= MAX_PAGES; page++) {
      const q = `since=${encodeURIComponent(from.toISOString())}&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const r = await this.get<{ data?: BookingEventIn[]; hasMore?: boolean; nextCursor?: string | null }>(`events?${q}`, 'read:events');
      if ('error' in r) return { connected: true, error: r.error, readAt, rows: [] };
      const data = Array.isArray(r.body.data) ? r.body.data : [];
      got.push(...data);
      const last = data[data.length - 1]?.occurredAt;
      if (!r.body.hasMore || !r.body.nextCursor || r.body.nextCursor === cursor || (last && new Date(last) >= toExcl)) break;
      cursor = r.body.nextCursor;
      if (page === MAX_PAGES) return { connected: true, error: 'the period has too many Booking changes to read at once; choose a shorter one', readAt, rows: [] };
    }
    const rows = movesOf(got, this.base).filter((m) => m.at >= from.toISOString() && m.at < toExcl.toISOString());
    return { connected: true, error: null, readAt, rows };
  }

  private async get<T>(path: string, scope: string): Promise<{ body: T } | { error: string }> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    try {
      const res = await fetch(`${this.base}/api/integration/v1/${path}`, {
        headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json' }, signal: ctl.signal,
      });
      if (!res.ok) {
        return {
          error: res.status === 401 ? 'the Booking API key was refused (revoked or wrong)'
            : res.status === 403 ? `the Booking API key may not read this (it lacks ${scope}; add it in Booking, Menu, Integrations)`
            : `Booking answered ${res.status}`,
        };
      }
      return { body: await res.json() as T };
    } catch (e) {
      this.logger.warn(`Booking ${path.split('?')[0]}: ${String(e)}`);
      return { error: 'Booking could not be reached' };
    } finally {
      clearTimeout(timer);
    }
  }
}
