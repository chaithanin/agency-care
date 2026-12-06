/**
 * Quotations issued in Booking (booking.chaithanin.com), as Agency Care reports them (owner,
 * 2026-11-26: "show the quotations we are making for agencies or customers ... which agency or
 * customer, with which seller ... click them to see the data, print again or send it to make a
 * booking").
 *
 * ── Where they come from ─────────────────────────────────────────────────────────
 *
 * Booking keeps every quotation in its own database and already serves them to other systems:
 * `GET /api/integration/v1/quotations` with a revocable `bk_live_…` key (scope `read:quotations`;
 * the customer's name needs `read:quotations:pii`, chaithanin/booking#116). Agency Care only reads.
 * Mango has no quotation table we can read, so Booking is the one source.
 *
 * ── "Print again" and "make a booking" ───────────────────────────────────────────
 *
 * Neither is an action Booking offers on a saved quotation: its quotation list only displays, and a
 * quotation is printed when it is made, from the room. What Booking DOES offer is a link straight to a
 * room — `/?project=<id>&room=<code>` — and the room is where a quotation is issued (printed) and
 * where the room is booked. So each row opens its room in Booking. The project id there is Booking's
 * own short id, not the project's name, hence the table below.
 *
 * No I/O here.
 */

/** Booking's project ids (src/constants.ts PROJECTS there), matched from the names quotations carry. */
const BOOKING_PROJECTS: { id: string; match: RegExp }[] = [
  { id: 'loveit', match: /love\s*it/i },
  { id: 'lumina', match: /lumina/i },
  { id: 'marina', match: /marina/i },
  { id: 'olympus', match: /olympus/i },
  { id: 'harmonia', match: /harmonia/i },
  { id: 'cgt', match: /city\s*garden\s*tower|^cgt$/i },
];

export function bookingProjectId(name: string | null | undefined): string | null {
  const n = String(name ?? '').trim();
  if (!n) return null;
  return BOOKING_PROJECTS.find((p) => p.match.test(n))?.id ?? null;
}

/**
 * The room in Booking, or the project, or just Booking — the most specific link the row supports.
 * A project Booking does not know would make its page ignore the link, so it is left out rather
 * than sent and silently dropped.
 */
export function bookingRoomUrl(base: string, project: string | null | undefined, unit: string | null | undefined): string {
  const root = base.replace(/\/+$/, '');
  const id = bookingProjectId(project);
  const room = String(unit ?? '').trim();
  if (!id) return `${root}/`;
  const q = new URLSearchParams({ project: id });
  if (room) q.set('room', room);
  return `${root}/?${q.toString()}`;
}

/** One quotation as Booking's integration API sends it. */
export interface BookingQuotation {
  quotationNo: string;
  project?: string | null;
  unit?: string | null;
  date?: string | null;
  expireDate?: string | null;
  status?: string | null;
  quota?: string | null;
  agency?: string | null;
  agencyId?: string | null;
  salesPerson?: string | null;
  createdBy?: string | null;
  createdAt: string;
  /** Only with the read:quotations:pii scope. */
  customer?: string | null;
}

export interface QuotationRow {
  quotationNo: string;
  createdAt: string;
  date: string | null;
  expireDate: string | null;
  project: string;
  unit: string;
  quota: string | null;
  status: string;
  /** What Booking has in its Agency field — a code or a name, as the seller typed it. */
  agencyRef: string | null;
  /** The Agency Care agency it matched, when it did. */
  agencyId: string | null;
  agencyName: string | null;
  customer: string | null;
  seller: string | null;
  createdBy: string | null;
  bookingUrl: string;
}

export function quotationRow(
  q: BookingQuotation,
  base: string,
  agency: { id: string; name: string } | null,
): QuotationRow {
  const s = (v: unknown) => { const t = String(v ?? '').trim(); return t || null; };
  return {
    quotationNo: q.quotationNo,
    createdAt: issuedAt(q as never)?.toISOString() ?? q.createdAt,
    date: s(q.date),
    expireDate: s(q.expireDate),
    project: s(q.project) ?? '—',
    unit: s(q.unit) ?? '—',
    quota: s(q.quota),
    status: s(q.status) ?? 'Issued',
    agencyRef: s(q.agency),
    agencyId: agency?.id ?? null,
    agencyName: agency?.name ?? null,
    customer: s(q.customer),
    seller: s(q.salesPerson),
    createdBy: s(q.createdBy),
    bookingUrl: bookingRoomUrl(base, q.project, q.unit),
  };
}

/**
 * When a quotation was issued. `createdAt` is the field Booking documents; `created_at` and the
 * quotation's own `date` are read when it is missing, because a row with no readable time was
 * dropped without a word and the panel then said "no quotation was issued" (2026-12-05).
 */
export function issuedAt(r: { createdAt?: unknown; created_at?: unknown; date?: unknown }): Date | null {
  for (const v of [r.createdAt, r.created_at, r.date]) {
    if (v == null || v === '') continue;
    const t = new Date(String(v));
    if (!Number.isNaN(t.getTime())) return t;
  }
  return null;
}

/** Rows newest first (the API's own order), kept to the half-open instant range [from, toExcl). */
export function inRange<T extends { createdAt: string }>(rows: T[], from: Date, toExcl: Date): T[] {
  return rows.filter((r) => {
    const t = issuedAt(r as never);
    return !!t && t >= from && t < toExcl;
  });
}

/** Booking pages at most 500 rows; this many pages is the ceiling one report request will read. */
export const MAX_PAGES = 10;
