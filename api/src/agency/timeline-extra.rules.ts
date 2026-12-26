/**
 * Three things the agency's history did not show — pure rules (owner, 2026-11-17: "here show all
 * data from venio, and show all photos and history from venio, all visit photos of customer photo
 * or leads, need to show here").
 *
 * ── What "from Venio" can honestly mean ─────────────────────────────────────
 *
 * Three kinds of Venio data are held here, and my first account of this named only one of them:
 *
 *   the DEAL table      `venio_deals`, synced from Venio's DealTable API. Not on the timeline
 *                       at all until now.
 *   imported LEADS      customer leads created from Venio and marked `dataScope: legacy`. These
 *                       were ALREADY on the timeline as ordinary "Lead" entries, with nothing to
 *                       say where they came from - found by measuring one agency, whose history
 *                       showed 50 leads while its customer list showed 8.
 *   the agencies        imported from Venio's customers; they are the page itself.
 *
 * What is NOT held: Venio photos, and Venio conversation or activity history. Venio's own API
 * answers 200-empty for conversations and 204 for activities, a scope their side has not opened.
 * So every Venio deal and every Venio lead an agency has can be shown, and pictures or chats that
 * were never received cannot. That is stated on the page rather than left for somebody to wonder.
 *
 * ── The photos that WERE here and not shown ─────────────────────────────────
 *
 * Visit photos were already on the timeline. Two kinds were not:
 *
 *   customer / lead photos   uploaded on a lead ("Photo report"), kept in the PRIVATE bucket.
 *                            The timeline listed the lead and never its pictures.
 *   office-visit photos      present in the event's metadata but without ids, so the page keyed
 *                            every thumbnail with `undefined`.
 *
 * No Prisma here: the service reads rows and these decide what the timeline says about them.
 */

export interface ExtraEvent {
  type: string;
  date: string;
  actor?: string;
  description: string;
  icon?: string;
  metadata?: Record<string, unknown>;
  /** Not happened yet: listed under Upcoming, apart from the history (timeline-activity.rules). */
  upcoming?: boolean;
  /** Where it came in and what was keyed in (timeline-facts.rules), filled in by the service. */
  from?: string | null;
  facts?: { label: string; value: string }[];
}

export interface VenioDealRow {
  id: string;
  dealNo: string;
  name?: string | null;
  value?: number | null;
  seller?: string | null;
  stage?: string | null;
  expectedCloseDate?: Date | null;
  probability?: number | null;
  notes?: string | null;
  createdAt: Date;
}

/**
 * One Venio deal as a timeline entry.
 *
 * WHICH DATE. A Venio deal arrives with no "created" or "closed" date of its own — `createdAt`
 * here is the moment THIS system first synced it, not anything that happened at the agency. The
 * one business date Venio does send is the expected close date. So an entry is placed on that when
 * it exists, and on the sync date when it does not, and `dateBasis` says which: a timeline that
 * silently mixed the two would show a deal "happening" on the day somebody pressed Sync.
 */
export function venioDealEvent(d: VenioDealRow): ExtraEvent {
  const basis: 'expected_close' | 'synced' = d.expectedCloseDate ? 'expected_close' : 'synced';
  const when = d.expectedCloseDate ?? d.createdAt;
  const value = Number(d.value ?? 0);
  return {
    type: 'venio_deal',
    date: when.toISOString(),
    actor: d.seller ?? undefined,
    icon: 'venio_deal',
    description: [
      `Venio deal ${d.dealNo}`, d.name, d.stage,
      value > 0 ? `THB ${value.toLocaleString('en-US')}` : null,
    ].filter(Boolean).join(' · '),
    metadata: {
      dealNo: d.dealNo, name: d.name ?? null, stage: d.stage ?? null, value,
      seller: d.seller ?? null, probability: d.probability ?? null, notes: d.notes ?? null,
      dateBasis: basis,
    },
  };
}

export interface LeadPhotoRow {
  id: string;
  customerLeadId: string;
  createdAt: Date;
  data?: unknown;
}

const BKK_OFFSET_MS = 7 * 3600_000;
/** The Bangkok calendar day of an instant. Photos taken at 01:00 belong to that morning. */
const bangkokDay = (d: Date) => new Date(d.getTime() + BKK_OFFSET_MS).toISOString().slice(0, 10);

/**
 * A lead's photos, as ONE entry per lead per day.
 *
 * Thirty pictures from one site visit are one thing that happened, not thirty. Grouped by the
 * Bangkok day they were uploaded on, newest first inside the group, with the entry dated at the
 * newest of them.
 *
 * The pictures are named, not linked: they live in the private bucket and are served only through
 * `GET /customer-leads/records/:id/photo`, which checks the reader may see that LEAD. So the
 * timeline can say photos exist — it already names the lead — while the bytes keep the rule of the
 * record they belong to. A `url` here would be a way round that rule.
 */
export function leadPhotoEvents(rows: LeadPhotoRow[], leadNames: ReadonlyMap<string, string>): ExtraEvent[] {
  const groups = new Map<string, LeadPhotoRow[]>();
  for (const r of rows) {
    const key = `${r.customerLeadId}|${bangkokDay(r.createdAt)}`;
    const g = groups.get(key);
    if (g) g.push(r); else groups.set(key, [r]);
  }
  const out: ExtraEvent[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const leadId = g[0].customerLeadId;
    const name = leadNames.get(leadId) ?? 'a customer';
    const uploader = (g.map((r) => (r.data as { uploadedByName?: unknown } | null)?.uploadedByName)
      .find((n) => typeof n === 'string' && n.trim()) as string | undefined);
    out.push({
      type: 'photo',
      date: g[0].createdAt.toISOString(),
      actor: uploader,
      icon: 'photo',
      description: `${g.length} ${g.length === 1 ? 'photo' : 'photos'} · ${name}`,
      metadata: {
        leadId, leadName: name, photoCount: g.length,
        // Record ids only. The page asks the auth-gated proxy for each one.
        privatePhotos: g.map((r) => ({
          id: r.id,
          name: typeof (r.data as { name?: unknown } | null)?.name === 'string' ? (r.data as { name: string }).name : null,
        })),
      },
    });
  }
  return out;
}

/**
 * An office visit's photos in the shape the page renders: `{ id, url, caption }`.
 *
 * They are stored as `[{ url, name }]` with no id, and were passed through as they were — so the
 * page keyed every thumbnail `undefined`, which React reports and which can show the wrong
 * picture after a re-render. The id is the visit plus the position: stable for a given record.
 * Anything without a usable url is dropped rather than rendered as a broken image.
 */
export function officeVisitPhotos(visitId: string, photos: unknown): { id: string; url: string; caption: string | null }[] {
  if (!Array.isArray(photos)) return [];
  const out: { id: string; url: string; caption: string | null }[] = [];
  photos.forEach((p, i) => {
    const url = typeof p === 'string' ? p : (p as { url?: unknown } | null)?.url;
    if (typeof url !== 'string' || !url.trim()) return;
    const name = typeof p === 'object' && p ? (p as { name?: unknown }).name : null;
    out.push({ id: `${visitId}:${i}`, url: url.trim(), caption: typeof name === 'string' && name.trim() ? name.trim() : null });
  });
  return out;
}

/**
 * Was this lead carried over from Venio?
 *
 * `dataScope: legacy` is what the Venio import stamps, and it is the same test the customer list
 * uses to keep imported rows out ("legacy data lives on /venio"). A Venio deal number counts too:
 * a lead can be re-scoped to operational by hand and still be one that arrived from Venio.
 */
export function leadIsFromVenio(l: { dataScope?: string | null; venioDealNo?: string | null }): boolean {
  return l.dataScope === 'legacy' || !!(l.venioDealNo && String(l.venioDealNo).trim());
}

/**
 * What the page says about Venio beside the timeline, so an empty result is not read as "this
 * agency did nothing in Venio". The wording is fixed here so the page and any export agree.
 */
export const VENIO_TIMELINE_BASIS =
  'Venio deals are shown from the deal table synced from Venio, and leads imported from Venio are '
  + 'marked as such. Venio photos, conversations and activity history are not in this system: '
  + 'Venio has not opened that data to the integration.';
