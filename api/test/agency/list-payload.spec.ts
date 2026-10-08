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
 * The time tracks the PAYLOAD. The 5 MB call took the same 0.7–1.0s before and after the commission
 * `groupBy` I shipped as a performance fix — so the rows I stopped reading were never the
 * bottleneck, and I said so rather than letting the earlier claim stand. (Nor did the response
 * shrink: the old code fetched the commission rows and then dropped them from the output, so only
 * the database ever carried them.)
 *
 * What is actually heavy: `Agency` has 121 columns and Prisma's `include` returns every one of them
 * per row. `profileData` is the entire Agency Information Form, and `agreementFiles` and `photos`
 * are file lists. Nine list consumers were checked, and not one reads any of the three.
 *
 * Dropped in the mapper rather than through `select`, which would mean naming 118 fields and would
 * silently drop whatever column someone adds next; Prisma 5.20's `omit` is still a preview feature.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const listBody = /async list\(user: RequestUser[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';

describe('what the list leaves out', () => {
  it('captured the right method', () => {
    expect(listBody).toContain('prisma.agency.findMany');
    expect(listBody).toContain('ownerNames');
  });

  it('drops the three heavy columns', () => {
    for (const f of ['profileData', 'agreementFiles', 'photos']) {
      expect(listBody).toContain(`${f}: undefined,`);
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
    [['pages', 'VenioDealPage.tsx'], "api.get<{ id: string; code: string }[]>('/agencies'"],
    [['components', 'AddVisitDialog.tsx'], "api.get<Opt[]>('/agencies'"],
    [['components', 'broadcast', 'BroadcastWizard.tsx'], "api.get<{ id: string; code: string; name?: string }[]>('/agencies'"],
  ];

  it.each(pickerConsumers.map(([p, n]) => [p[p.length - 1], p, n] as [string, string[], string]))(
    '%s asks for a narrow shape, so it cannot read the dropped fields', (_name, parts, needle) => {
      expect(WEB(...parts)).toContain(needle);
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
  it('get() still returns the whole record', () => {
    const get = /async get\(id: string[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';
    expect(get).not.toContain('profileData: undefined');
  });

  it('only the list mapper drops anything', () => {
    const drops = (SRC.match(/profileData: undefined/g) ?? []).length;
    expect(drops).toBe(1);
  });
});
