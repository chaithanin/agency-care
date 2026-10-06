import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Each report must look its photos up in the RIGHT half of the directory (owner, 2026-10-05).
 *
 * `/reports/staff-photos` returns two maps — `byEmployee` and `byUser` — because the reports do not
 * agree on which id they carry. The visit and KPI reports carry employee ids; the office-visit
 * reports resolve their sales through `user.findMany`, so those rows carry user ids.
 *
 * Using the wrong map is the worst kind of wrong available here: the lookup simply misses, the chip
 * falls back to initials, and nothing throws, nothing logs, no test fails and the page looks
 * finished. It would read as "these staff have not uploaded a photo yet".
 *
 * So the pairing is pinned per report. Each row below says: in this file, this id expression must be
 * read out of this map. Swap a map, or re-point a lookup at an id of the other kind, and this fails.
 */

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const read = (rel: string) => readFileSync(join(WEB, rel), 'utf8').replace(/\s+/g, ' ');

interface Pairing {
  file: string;
  /** What the id in that lookup is, in the server's terms. */
  idKind: 'employee' | 'user';
  /** The exact lookup as the file spells it. */
  lookup: string;
  /** Why the id is of that kind — the server-side reason, not a guess. */
  because: string;
}

const PAIRINGS: Pairing[] = [
  {
    file: 'pages/KpiPage.tsx',
    idKind: 'employee',
    lookup: 'photos.byEmployee[r.employeeId]',
    because: 'TeamKpiRow.employeeId comes straight off the KPI rows, which are keyed by employee',
  },
  {
    file: 'pages/SiteVisitReportPage.tsx',
    idKind: 'employee',
    lookup: 'photos.byEmployee[r.employee.id]',
    because: 'the visit report includes `employee: { select: { id, code, name } }`',
  },
  {
    file: 'pages/SalesDashboardTab.tsx',
    idKind: 'employee',
    lookup: 'photos.byEmployee[s.id]',
    because: 'report.service seeds sellerMap from salesEmployees, so SellerRow.id is an employee id',
  },
  {
    file: 'pages/LeadsRegistrationReportPage.tsx',
    idKind: 'employee',
    lookup: 'photos.byEmployee[ids[i]]',
    because: 'customer-lead matches ownerIds against params.employeeId',
  },
  {
    file: 'components/OfficeVisitReportsTab.tsx',
    idKind: 'user',
    lookup: 'photos.byUser[pp.id]',
    because: 'office-visit.service resolves saleIds through this.db.user.findMany',
  },
  {
    file: 'pages/Crm360FlowPage.tsx',
    idKind: 'user',
    lookup: 'photos.byUser[ids[i]!]',
    because: 'the same office-visit payload, so the same user ids',
  },
];

describe('every report reads the half of the photo directory its ids belong to', () => {
  for (const p of PAIRINGS) {
    it(`${p.file} uses by${p.idKind === 'employee' ? 'Employee' : 'User'} — ${p.because}`, () => {
      const src = read(p.file);
      expect(src).toContain(p.lookup.replace(/\s+/g, ' '));
    });
  }

  it('no report reaches for a map with an id of the other kind', () => {
    // The office-visit payload has no employee id in it at all, and the KPI/visit rows have no user
    // id. A lookup of the other kind in these files could therefore only ever miss.
    const officeVisitFiles = ['components/OfficeVisitReportsTab.tsx', 'pages/Crm360FlowPage.tsx'];
    for (const f of officeVisitFiles) {
      expect(read(f)).not.toContain('photos.byEmployee[');
    }
    const employeeFiles = ['pages/KpiPage.tsx', 'pages/SiteVisitReportPage.tsx', 'pages/SalesDashboardTab.tsx'];
    for (const f of employeeFiles) {
      expect(read(f)).not.toContain('photos.byUser[');
    }
  });
});

/**
 * The Leads report pairs names to ids by position, and may only do so when that is safe.
 *
 * `ownerName` arrives as ONE comma-joined string the server builds from `ownerIds` — but it drops
 * any id with no matching employee, and falls back to a legacy free-text owner when there are no
 * ids. Position-pairing a dropped entry would put one person's face against another person's name,
 * which the reader cannot detect. So it pairs only when the counts agree.
 */
function pairOwners(ownerName: string | undefined, ownerIds: string[] | undefined) {
  const names = (ownerName ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  const ids = ownerIds ?? [];
  if (!names.length) return { mode: 'nothing' as const, names: [] as string[] };
  if (ids.length !== names.length) return { mode: 'text' as const, names };
  return { mode: 'faces' as const, names, ids };
}

describe('pairing a lead owner name to an owner id', () => {
  it('pairs when every name has an id', () => {
    const r = pairOwners('Anna Chen, Bob Jones', ['e1', 'e2']);
    expect(r.mode).toBe('faces');
    expect(r.names).toEqual(['Anna Chen', 'Bob Jones']);
  });

  it('falls back to plain text when an id was dropped', () => {
    // Two names, one id — the server resolved only one of them. Which name is which is unknowable.
    expect(pairOwners('Anna Chen, Bob Jones', ['e1']).mode).toBe('text');
  });

  it('falls back to plain text for a legacy free-text owner with no ids at all', () => {
    expect(pairOwners('Someone typed this years ago', []).mode).toBe('text');
    expect(pairOwners('Someone typed this years ago', undefined).mode).toBe('text');
  });

  it('shows nothing when there is no owner', () => {
    expect(pairOwners(undefined, ['e1']).mode).toBe('nothing');
    expect(pairOwners('', []).mode).toBe('nothing');
    expect(pairOwners('  ,  ', ['e1']).mode).toBe('nothing');
  });

  it('pairs a single owner, the common case', () => {
    const r = pairOwners('Anna Chen', ['e1']);
    expect(r.mode).toBe('faces');
    expect(r.names).toEqual(['Anna Chen']);
  });
});
