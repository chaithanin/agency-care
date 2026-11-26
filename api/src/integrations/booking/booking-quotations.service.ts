import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingWebhookService } from './booking-webhook.service';
import {
  BookingQuotation, MAX_PAGES, QuotationRow, inRange, quotationRow,
} from './booking-quotations.rules';

/**
 * Reads the quotations issued in Booking (see booking-quotations.rules.ts for why Booking, and
 * what "print again / make a booking" opens).
 *
 * The key is `BOOKING_API_KEY` — a `bk_live_…` key made in Booking → Integrations, kept in Secret
 * Manager as `agency-booking-api-key` (optional in deploy.ps1). Without it the report says "not
 * connected" and nothing else changes. Agency Care never writes to Booking.
 */
@Injectable()
export class BookingQuotationsService {
  private readonly logger = new Logger(BookingQuotationsService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly bookings: BookingWebhookService,
  ) {}

  private get base(): string {
    return (this.config.get<string>('BOOKING_API_URL') || 'https://booking.chaithanin.com').trim().replace(/\/+$/, '');
  }

  private get key(): string {
    return (this.config.get<string>('BOOKING_API_KEY') || '').trim();
  }

  /**
   * Quotations created in [from, toExcl), newest first.
   *
   * Booking filters by `since` only, newest first, so pages are read until one reaches back past
   * `from` — never more than MAX_PAGES × 500 rows for one request. A failure is reported as such,
   * never as an empty period: "no quotations" and "could not ask" are different facts.
   */
  async list(from: Date, toExcl: Date): Promise<{
    connected: boolean; error?: string; truncated?: boolean; customerNames: boolean; rows: QuotationRow[];
  }> {
    if (!this.key) return { connected: false, customerNames: false, rows: [] };

    const got: BookingQuotation[] = [];
    let truncated = false;
    try {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const url = `${this.base}/api/integration/v1/quotations?since=${encodeURIComponent(from.toISOString())}&limit=500&page=${page}`;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15_000);
        let res: Response;
        try {
          res = await fetch(url, { headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json' }, signal: ctl.signal });
        } finally {
          clearTimeout(timer);
        }
        if (!res.ok) {
          const why = res.status === 401 ? 'the Booking API key was refused (revoked or wrong)'
            : res.status === 403 ? 'the Booking API key lacks the read:quotations scope'
            : `Booking answered ${res.status}`;
          return { connected: true, error: why, customerNames: false, rows: [] };
        }
        const body = await res.json() as { data?: BookingQuotation[]; pages?: number };
        const data = Array.isArray(body.data) ? body.data : [];
        got.push(...data);
        if (page >= (body.pages ?? 1) || !data.length) break;
        if (page === MAX_PAGES) truncated = true;
      }
    } catch (e) {
      this.logger.warn(`Booking quotations: ${String(e)}`);
      return { connected: true, error: 'Booking could not be reached', customerNames: false, rows: [] };
    }

    const rows = inRange(got, from, toExcl);
    const agencies = await this.bookings.matchAgencies(rows.map((q) => q.agency));
    return {
      connected: true,
      truncated,
      // the customer's name only arrives when the key has read:quotations:pii
      customerNames: rows.some((q) => q.customer !== undefined),
      rows: rows.map((q) => quotationRow(q, this.base, agencies.get(String(q.agency ?? '').trim().toLowerCase()) ?? null)),
    };
  }
}
