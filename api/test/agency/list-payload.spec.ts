import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The agency list answered with five megabytes (2026-10-07).
 *
 * MEASURED, NOT GUESSED, and it corrected an earlier diagnosis of mine. Production logs for
 * `GET /api/agencies`, grouped by exact path and split on response size:
 *
 *   slow calls (>= 0.3s)   responseSize averaged 4,970–4,973 KB   on THREE different revisions
 *   fast calls (< 0.3s)    responseSize averaged 37–49 KB         0.01s
 *
 * What is heavy: `Agency` has 102 scalar columns and Prisma's `include` returns every one of them
 * per row. `profileData` is the entire Agency Information Form, and `agreementFiles` and `photos`
 * are file lists. Nine list consumers were checked, and not one reads any of the three.
 *
 * ── "The time tracks the PAYLOAD" — that sentence was here, and it was wrong ──
 *
 * It was re-measured on 31 Oct. Dropping the three from the response did exactly what it was meant
 * to — 4,970 KB down to 262 KB, nineteen-fold — and the latency did not move: p50 0.92s, p95 1.08s
 * over 69 samples in 24h. So the wire was never the cost, and the same endpoint with `?limit=30`
 * answers in 0.04–0.07s, 25x faster for 26x fewer rows. The cost is in rows and columns READ.
 *
 * Which is why the three are no longer deleted in the mapper (3 Nov 2026). They are dropped by an
 * `omit` on the query, so they leave the SELECT list and Postgres stops reading them. The response
 * is identical — deleting a key and never fetching it serialise the same — and the reasoning,
 * including why `omit` and not `select`, is in src/common/agency-bulk-omit.ts. The six other bulk
 * reads of Agency, three of them crons, went the same way; test/common/agency-bulk-omit.spec.ts
 * holds the guard that keeps the seventh honest.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const listBody = /async list\(user: RequestUser[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';

describe('what the list leaves out', () => {
  it('captured the right method', () => {
    expect(listBody).toContain('prisma.agency.findMany');
    expect(listBody).toContain('ownerNames');
  });

  it('drops the three heavy columns on the QUERY, not afterwards', () => {
    expect(listBody).toContain('omit: AGENCY_BULK_OMIT');
    // The old mapper deletions are gone. Keeping both would be two rules for one thing, and a
    // reader could not tell which of them was doing the work.
    for (const f of ['profileData', 'agreementFiles', 'photos']) {
      expect(listBody).not.toContain(`${f}: undefined,`);
    }
  });

  it('still drops visitPlans, which it always did', () => {
    expect(listBody).toContain('visitPlans: undefined,');
  });

  it('keeps everything the screens do use', () => {
    for (const f of ['ownership', 'ownerNames', 'lastVisitDate', 'completedVisits', 'callCount',
      'appointmentCount', 'totalCommission', 'totalBonus']) {
      expect(listBody).toContain(f);
    }
  });
});

describe('nobody reads the dropped fields from the list', () => {
  /**
   * Callers that render the agency list itself. These see the whole row, so the check is that they
   * never touch the dropped fields.
   */
  const fullListPages: string[][] = [
    ['pages', 'AgenciesPage.tsx'],
    ['pages', 'SalesAgencyListPage.tsx'],
    ['pages', 'ModelsPage.tsx'],
    ['pages', 'PlansPage.tsx'],
  ];

  it.each(fullListPages.map((p) => [p[p.length - 1], p] as [string, string[]]))(
    '%s does not read profileData or photos', (_name, parts) => {
      const src = WEB(...parts);
      expect(src).not.toMatch(/\.profileData\b/);
      expect(src).not.toMatch(/\.photos\b/);
    },
  );

  /**
   * The rest use the list only to fill a picker, and they TYPE the response narrowly. That type is
   * the real guarantee — they cannot read a field they have not declared — and it is a better test
   * than searching the file for a field name.
   *
   * Searching was in fact wrong: my first version flagged `VisitsPage` for `.photos`, which is a
   * VISIT's photos in a lightbox and has nothing to do with an agency.
   */
  const pickerConsumers: [string[], string][] = [
    [['pages', 'VisitsPage.tsx'], "api.get<Opt[]>('/agencies'"],
    [['components', 'AddVisitDialog.tsx'], "api.get<Opt[]>('/agencies'"],
  ];

  it.each(pickerConsumers.map(([p, n]) => [p[p.length - 1], p, n] as [string, string[], string]))(
    '%s asks for a narrow shape, so it cannot read the dropped fields', (_name, parts, needle) => {
      expect(WEB(...parts)).toContain(needle);
    },
  );

  /**
   * Three callers left the list endpoint entirely rather than typing their way around it.
   *
   * `GET /agencies/picker` returns id, code and name under the same visibility rule, so they get
   * the two fields they render without the 121-column row and the assignments join behind it.
   * They were the three passing `params: { take: 5000 }`, which the controller never read — it
   * takes `limit` — so they had been asking for every row and receiving it by accident.
   *
   * Pinned here because the guarantee this file is about — "it cannot read a dropped field" — now
   * holds for a stronger reason: the field is not in the response at all. Listing them keeps that
   * visible instead of their simply disappearing from the file.
   */
  const movedToPicker: [string[], string][] = [
    [['pages', 'VenioDealPage.tsx'], "api.get<AgencyPicker>('/agencies/picker')"],
    [['components', 'inventory', 'DistributionTab.tsx'], "api.get<{ items: Agency[] }>('/agencies/picker')"],
    [['components', 'broadcast', 'BroadcastWizard.tsx'], "'/agencies/picker'"],
  ];

  it.each(movedToPicker.map(([p, n]) => [p[p.length - 1], p, n] as [string, string[], string]))(
    '%s uses the picker endpoint, not the full list', (_name, parts, needle) => {
      const src = WEB(...parts);
      expect(src).toContain(needle);
      // and no longer asks the list endpoint for a capped page it never got.
      // Comments stripped first: the call sites explain the old `take: 5000` in prose directly
      // above the new call, and a plain `toContain` matches that explanation and fails on it.
      const code = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .filter((l) => !l.trim().startsWith('//'))
        .join('\n');
      expect(code).not.toContain('take: 5000');
    },
  );

  it('the one page that reads agreementFiles gets them from the DETAIL endpoint', () => {
    // `GET /agencies/:id` and the upload/delete responses — none of which this change touches.
    const src = WEB('pages', 'AgenciesPage.tsx');
    expect(src).toContain('api.get(`/agencies/${agencyId}`)');
    expect(src).toContain('/agreement-file');
  });
});

describe('the detail endpoints are untouched', () => {
  const get = /async get\(id: string[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';

  it('captured the right method', () => {
    expect(get).toContain('prisma.agency.findUnique');
  });

  it('get() still returns the whole record', () => {
    // This is where AgencyInfoFormPage, AgencyDocumentsTab and the AddAgencyDialog edit form get
    // the form, the files and the photos. An omit here empties all three with nothing logged.
    expect(get).not.toContain('omit');
    expect(get).not.toContain('profileData: undefined');
  });

  it('the list is the only place in this service that omits', () => {
    expect((SRC.match(/omit: AGENCY_BULK_OMIT/g) ?? []).length).toBe(1);
  });

  it('CONTROL — the guard above matches the expression it looks for', () => {
    expect('      omit: AGENCY_BULK_OMIT,').toContain('omit: AGENCY_BULK_OMIT');
  });
});
