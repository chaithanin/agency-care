/**
 * The Agency columns a bulk read must not pull, in one place.
 *
 * `Agency` has 102 scalar columns and three of them carry almost all of the bytes: `profileData`
 * is the entire Agency Information Form as JSON, and `agreementFiles` and `photos` are file and
 * photo lists. Those three are also, exactly, every `Json` column the model has. (A note here used
 * to say 121 columns; 121 is the field count including the 19 relations, which `include` does not
 * fetch unless asked. The figures below were measured and stand; only the count was loose.)
 *
 * A query written with `include` and no `select` reads every column, so
 * each of those three is fetched, de-TOASTed and shipped to this process for every row — about
 * 5 MB per load of the agency list, across all ~790 agencies, over one Prisma connection.
 *
 * ── What was measured, and what it ruled out ─────────────────────────────────
 *
 * The list's mapper used to delete these three from the RESPONSE (`profileData: undefined`), which
 * worked on the response and did nothing for the query:
 *
 *     responseSize   4,970 KB  ->  262 KB          (19x smaller)
 *     latency        0.7-1.0s  ->  p50 0.92s, p95 1.08s   (69 samples in 24h, unchanged)
 *
 * A nineteen-fold cut in bytes sent moved the time not at all, so the wire was never the cost. The
 * same endpoint with `?limit=30` answers in 0.04-0.07s — 25x faster for 26x fewer rows. The cost
 * is in the rows and columns READ, which is the half those `undefined`s never touched. That is
 * what `omit` changes: the columns leave the SELECT list, so Postgres never reads them.
 *
 * Whether it moves p95 will be read off production, the same way the measurement above was. The
 * claim being made here is narrower and does not depend on that: the same answer, with three wide
 * columns no longer read per row.
 *
 * ── Why `omit` and not `select` ──────────────────────────────────────────────
 *
 * A `select` would mean naming the other hundred-odd fields, and would silently drop the next
 * column anybody adds. That is not hypothetical: `agency-mobile/app/(tabs)/agencies.tsx` reads
 * `lastVisitAt` off the list — a real column, legacy "visited before the system" — and nothing in
 * `web/` declares it. A select built from the web list's own field list would blank that line on
 * every phone, with no test failing and no error logged. `omit` names only what goes, so a column
 * added tomorrow keeps arriving. `omitApi` is enabled in prisma/schema.prisma for this.
 *
 * ── Read this before adding a call site ──────────────────────────────────────
 *
 * Omitting a column a caller reads returns `undefined`, not an error. One caller does read the
 * form in bulk — `report.service.ts` builds nine columns of the Agency Activity Report out of
 * `profileData` — which is why {@link AGENCY_FILES_OMIT} exists beside the full set rather than
 * every site sharing one constant. Check what the mapper touches, then pick.
 */

/** Every bulk read where nothing downstream touches the form, the files or the photos. */
export const AGENCY_BULK_OMIT = {
  profileData: true,
  agreementFiles: true,
  photos: true,
} as const;

/**
 * For a bulk read that does need the Agency Information Form.
 *
 * The file and photo lists are still dropped — no report or reminder has ever read them — so this
 * is the full set minus `profileData`, not a different idea.
 */
export const AGENCY_FILES_OMIT = {
  agreementFiles: true,
  photos: true,
} as const;
