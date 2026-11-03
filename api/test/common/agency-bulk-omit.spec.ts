import 'reflect-metadata';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import { AGENCY_BULK_OMIT, AGENCY_FILES_OMIT } from '../../src/common/agency-bulk-omit';

/**
 * A bulk read of Agency must not pull the three wide columns (owner's decision, 3 Nov 2026:
 * "trim the fields /api/agencies returns").
 *
 * The decision was about one endpoint. The same query shape turned out to be in six places, three
 * of them crons, so the fix is one shared constant and this file is what keeps the seventh honest.
 *
 * Two things are worth testing and one is not. Not worth testing: that `omit` works — that is
 * Prisma's job. Worth testing: that every bulk read is covered, because the failure mode of a
 * missing one is invisible (it is slow, not wrong); and that `lastVisitAt` is never in the omitted
 * set, because the failure mode of getting that wrong is a blank line on every phone with nothing
 * logged anywhere. Both are checked below.
 */

const SRC = join(__dirname, '..', '..', 'src');

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (entry.endsWith('.ts')) out.push(p);
  }
  return out;
}

/** Comments stripped: a guard must not be satisfied by the note that explains it. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/**
 * The top-level keys of a call's argument object.
 *
 * Nested keys have to be excluded, or a `select` inside an included relation would pass for a
 * `select` on Agency itself — which is how a first version of this scan reported six call sites
 * that were already fine.
 */
export function topLevelArgKeys(src: string, callIndex: number): string[] {
  const open = src.indexOf('{', callIndex);
  if (open < 0) return [];
  let depth = 0;
  let end = open;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '{' || ch === '[' || ch === '(') depth += 1;
    else if (ch === '}' || ch === ']' || ch === ')') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  let d = 0;
  let flat = '';
  for (const ch of src.slice(open + 1, end)) {
    if (ch === '{' || ch === '[' || ch === '(') d += 1;
    else if (ch === '}' || ch === ']' || ch === ')') d -= 1;
    else if (d === 0) flat += ch;
  }
  return [...flat.matchAll(/([A-Za-z_$][\w$]*)\s*[:,]/g)].map((m) => m[1]);
}

type Site = { file: string; line: number; keys: string[] };

function bulkAgencyReads(): Site[] {
  const sites: Site[] = [];
  for (const file of tsFiles(SRC)) {
    if (file.endsWith('.spec.ts')) continue;
    const src = code(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/prisma\.agency\.findMany\s*\(/g)) {
      sites.push({
        file: file.slice(SRC.length + 1).replace(/\\/g, '/'),
        line: src.slice(0, m.index).split('\n').length,
        keys: topLevelArgKeys(src, m.index!),
      });
    }
  }
  return sites;
}

describe('every bulk read of Agency says which columns it wants', () => {
  const sites = bulkAgencyReads();

  it('finds the call sites at all', () => {
    // Without this the next test passes on an empty list, which is the usual way a scan like this
    // rots: a rename makes it find nothing and nothing fails.
    expect(sites.length).toBeGreaterThanOrEqual(7);
  });

  it('no `findMany` on Agency reads every column', () => {
    const uncovered = sites.filter((s) => !s.keys.includes('select') && !s.keys.includes('omit'));
    expect(uncovered.map((s) => `${s.file}:${s.line}`)).toEqual([]);
  });

  it('and none carries BOTH, which Prisma refuses', () => {
    /**
     * `omit` and `select` are mutually exclusive — the client runtime throws
     * `MutuallyExclusiveFields { firstField: "omit", secondField: "select" }`.
     *
     * `tsc` catches it too, which was checked by writing one and watching it fail: the args type
     * collapses to the string `"Please either choose `select` or `include`."`. So this test is not
     * the only thing standing between a reader and that mistake — it is here to NAME the rule,
     * because that TS error says nothing about `omit` and reads like a different problem entirely.
     *
     * `omit` with `include` is fine, which is the combination every site here uses.
     */
    const both = sites.filter((s) => s.keys.includes('select') && s.keys.includes('omit'));
    expect(both.map((s) => `${s.file}:${s.line}`)).toEqual([]);
  });

  it('CONTROL — the scan flags a call that has neither', () => {
    // `not.toEqual([])` above passes for a scan that cannot see anything, so the reader is given
    // the three shapes directly and has to sort them correctly.
    const bare = 'prisma.agency.findMany({ where: { status: 1 }, orderBy: { code: 1 } })';
    const included = 'prisma.agency.findMany({ where: {}, include: { assignments: { select: { id: 1 } } } })';
    const omitted = 'prisma.agency.findMany({ where: {}, omit: AGENCY_BULK_OMIT, include: { x: 1 } })';
    const keys = (s: string) => topLevelArgKeys(s, s.indexOf('findMany'));

    expect(keys(bare)).not.toContain('omit');
    expect(keys(bare)).not.toContain('select');
    // The `select` here belongs to an included relation, not to Agency.
    expect(keys(included)).not.toContain('select');
    expect(keys(omitted)).toContain('omit');

    // CONTROL for the both-at-once guard: the scan must be able to see both keys on one call.
    const illegal = 'prisma.agency.findMany({ where: {}, select: { id: 1 }, omit: AGENCY_BULK_OMIT })';
    expect(keys(illegal)).toEqual(expect.arrayContaining(['select', 'omit']));
  });
});

describe('what the two constants name', () => {
  it('the bulk set is the three wide columns', () => {
    expect(AGENCY_BULK_OMIT).toEqual({ profileData: true, agreementFiles: true, photos: true });
  });

  it('the files set is the same, minus the form', () => {
    expect(AGENCY_FILES_OMIT).toEqual({ agreementFiles: true, photos: true });
    const bulk = Object.keys(AGENCY_BULK_OMIT).sort();
    const files = Object.keys(AGENCY_FILES_OMIT).sort();
    expect(bulk.filter((k) => !files.includes(k))).toEqual(['profileData']);
  });

  it('every name is a real Agency column', () => {
    // A typo would be a runtime error from Prisma rather than a wrong answer, but it would be a
    // runtime error on a cron at 07:00. The schema is readable here for free.
    const agency = Prisma.dmmf.datamodel.models.find((m) => m.name === 'Agency')!;
    const columns = agency.fields.filter((f) => f.kind !== 'object').map((f) => f.name);
    for (const name of Object.keys(AGENCY_BULK_OMIT)) expect(columns).toContain(name);
  });

  it('they are exactly the Json columns — the bytes are all in these three', () => {
    const agency = Prisma.dmmf.datamodel.models.find((m) => m.name === 'Agency')!;
    const json = agency.fields.filter((f) => f.type === 'Json').map((f) => f.name).sort();
    expect(json).toEqual(Object.keys(AGENCY_BULK_OMIT).sort());
  });
});

describe('THE COLUMN A PHONE READS MUST NOT BE OMITTED', () => {
  /**
   * `agency-mobile/app/(tabs)/agencies.tsx` reads `lastVisitAt` off the list. It is a real column —
   * legacy "visited before the system" — and nothing in `web/` declares it, so it would not appear
   * in any field list drawn from the web screens. Omitting it blanks that line on every phone, and
   * nothing in this repository would fail.
   */
  it('lastVisitAt is a column, and is not in either set', () => {
    const agency = Prisma.dmmf.datamodel.models.find((m) => m.name === 'Agency')!;
    expect(agency.fields.map((f) => f.name)).toContain('lastVisitAt');
    expect(Object.keys(AGENCY_BULK_OMIT)).not.toContain('lastVisitAt');
    expect(Object.keys(AGENCY_FILES_OMIT)).not.toContain('lastVisitAt');
  });
});

describe('THE REPORT MUST KEEP THE FORM', () => {
  /**
   * `agencyActivity` builds nine of its columns out of `profileData` — staffCount, bringCustomers,
   * lastSaleDate, hadOrientation, hasOrganicSocial, hasPaidSocial, organicPlatforms, paidPlatforms,
   * socialProjects. Sharing one constant across every call site would have emptied all nine, and
   * the report would have rendered with nine blank columns rather than failing.
   */
  const report = code(readFileSync(join(SRC, 'report', 'report.service.ts'), 'utf8'));

  it('still reads profileData', () => {
    expect(report).toContain('a.profileData');
  });

  it('so it omits the file lists only', () => {
    expect(report).toContain('AGENCY_FILES_OMIT');
    expect(report).not.toContain('AGENCY_BULK_OMIT');
  });
});

describe('the agency list', () => {
  const list = readFileSync(join(SRC, 'agency', 'agency.service.ts'), 'utf8');

  it('omits on the query', () => {
    expect(code(list)).toContain('omit: AGENCY_BULK_OMIT');
  });

  it('no longer deletes the same three from the response afterwards', () => {
    // Two rules deciding one thing is the bug class this repository keeps meeting. The `omit` is
    // the rule now; leaving the `undefined`s behind would mean a reader cannot tell which one acts.
    expect(code(list)).not.toContain('profileData: undefined');
    expect(code(list)).not.toContain('agreementFiles: undefined');
    expect(code(list)).not.toContain('photos: undefined');
  });

  it('CONTROL — the guard above matches the expressions it replaced', () => {
    expect('        profileData: undefined,').toContain('profileData: undefined');
  });

  it('still removes visitPlans, which omit cannot do', () => {
    // `visitPlans` is a relation, included only to date the last completed visit. `omit` takes
    // scalar columns, so this one stays a mapper `undefined` and the note says why.
    expect(code(list)).toContain('visitPlans: undefined');
  });
});

describe('the preview feature the omit needs is enabled', () => {
  it('schema.prisma asks for omitApi', () => {
    // `omit` is accepted by the types only because the client was generated with this flag. Without
    // it the build fails, so this is belt-and-braces — but it also records WHY the flag is there.
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    expect(schema).toMatch(/previewFeatures\s*=\s*\[[^\]]*"omitApi"/);
  });
});
