import { readFileSync } from 'fs';
import { join } from 'path';
import {
  QUOTA_BASIS, provenanceOf, quotaBucket, quotaTotals, rollUpQuota,
} from '../../src/booking/quota-report.rules';

/**
 * AC-04 - units by project and building, split by ownership quota (2026-10-13).
 *
 * Acceptance: "A user can filter the report by each specified field and see matching units only.
 * The report displays Thai and Foreign quota counts by project/building. Users can switch between
 * list, matrix and master-plan views without losing the active filters where technically feasible.
 * Integration failures or stale sync data are surfaced rather than silently presented as current."
 *
 * ── A name collision worth knowing about ──────────────────────────────────────
 *
 * There is already a `selling-quota` module. It is about PROMOTION quota - which units belong to a
 * campaign - and has nothing to do with Thai/Foreign ownership quota. Nothing in it was touched,
 * and this is a new report rather than an extension of it.
 *
 * ── What the words mean in THIS database ──────────────────────────────────────
 *
 * No column says which quota a unit belongs to, and inventing one would be guessing. What `Unit`
 * holds is three prices - `priceTQ`, `priceFQ`, `priceTC` - and a unit carries a price for a quota
 * when it can be sold under that quota. So availability is counted from the price list, a unit can
 * be offerable under more than one quota, and the quota counts DO NOT sum to the unit total.
 *
 * What a unit was actually sold under is a different fact, from `Booking.quotaCategory`, counted
 * separately. One is what we can offer; the other is what happened.
 *
 * The basis is returned with the numbers because the source of truth is Mango, which is not
 * connected - and a quota count with no stated basis is one somebody reconciles against Mango and
 * concludes the system is wrong.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const unit = (over: Partial<Parameters<typeof rollUpQuota>[0][number]> = {}) => ({
  id: 'u1', project: 'Sky', building: 'A', floor: '5', room: '0501', size: '35', status: 'available',
  priceTQ: 1_000_000, priceFQ: 1_200_000, priceTC: null, source: 'system', externalId: null,
  updatedAt: new Date('2026-10-01T00:00:00Z'),
  ...over,
});

describe('units roll up to project and building', () => {
  it('two buildings in one project are two rows', () => {
    const rows = rollUpQuota([unit({ building: 'A' }), unit({ id: 'u2', building: 'B' })]);
    expect(rows.map((r) => [r.project, r.building])).toEqual([['Sky', 'A'], ['Sky', 'B']]);
  });

  it('a blank building is its own group, not folded into another', () => {
    // Missing data, not a building called "".
    const rows = rollUpQuota([unit({ building: 'A' }), unit({ id: 'u2', building: '   ' })]);
    expect(rows.length).toBe(2);
    expect(rows.some((r) => r.building === null)).toBe(true);
  });

  it('statuses are counted apart', () => {
    const rows = rollUpQuota([
      unit({ status: 'available' }), unit({ id: 'u2', status: 'reserved' }),
      unit({ id: 'u3', status: 'booked' }), unit({ id: 'u4', status: 'sold' }),
    ]);
    expect(rows[0]).toMatchObject({ units: 4, available: 1, reserved: 1, booked: 1, sold: 1 });
  });

  it('rows are ordered by project then building', () => {
    const rows = rollUpQuota([unit({ project: 'Zen', building: 'A' }), unit({ id: 'u2', project: 'Ark', building: 'B' })]);
    expect(rows.map((r) => r.project)).toEqual(['Ark', 'Zen']);
  });

  it('no units is an empty report, not a crash', () => {
    expect(rollUpQuota([])).toEqual([]);
    expect(quotaTotals([])).toMatchObject({ projects: 0, units: 0 });
  });
});

describe('a unit is offerable under every quota it is priced for', () => {
  it('both prices means both quotas', () => {
    const rows = rollUpQuota([unit({ priceTQ: 1, priceFQ: 2 })]);
    expect(rows[0].offerableThaiQuota).toBe(1);
    expect(rows[0].offerableForeignQuota).toBe(1);
  });

  it('so the quota counts do not sum to the unit total - on purpose', () => {
    // This is the thing somebody will query, so it is pinned deliberately rather than left to be
    // discovered. The basis string explains it in the response.
    const rows = rollUpQuota([unit({ priceTQ: 1, priceFQ: 2, priceTC: 3 })]);
    expect(rows[0].units).toBe(1);
    expect(rows[0].offerableThaiQuota + rows[0].offerableForeignQuota + rows[0].offerableThaiCompany).toBe(3);
  });

  it('one price means one quota', () => {
    const rows = rollUpQuota([unit({ priceTQ: 1, priceFQ: null, priceTC: null })]);
    expect(rows[0].offerableThaiQuota).toBe(1);
    expect(rows[0].offerableForeignQuota).toBe(0);
  });

  it('a zero or null price is not a price', () => {
    const rows = rollUpQuota([unit({ priceTQ: 0, priceFQ: null, priceTC: undefined })]);
    expect(rows[0].offerableThaiQuota).toBe(0);
    expect(rows[0].unpriced).toBe(1);
  });

  it('a unit with no price at all is counted and flagged', () => {
    // It cannot be offered to anybody, which is worth seeing rather than hiding in the total.
    const rows = rollUpQuota([unit({ priceTQ: null, priceFQ: null, priceTC: null })]);
    expect(rows[0].units).toBe(1);
    expect(rows[0].unpriced).toBe(1);
  });

  it('the basis says all of this in the response', () => {
    expect(QUOTA_BASIS).toContain('do not');
    expect(QUOTA_BASIS).toContain('SOLD under is counted separately');
  });
});

describe('what a unit was SOLD under comes from the booking', () => {
  it('Thai Quota and Foreign Quota are counted apart', () => {
    const rows = rollUpQuota([unit()], [
      { project: 'Sky', building: 'A', quotaCategory: 'Thai Quota', unitCount: 1 },
      { project: 'Sky', building: 'A', quotaCategory: 'Foreign Quota', unitCount: 2 },
    ]);
    expect(rows[0].soldUnderThaiQuota).toBe(1);
    expect(rows[0].soldUnderForeignQuota).toBe(2);
  });

  it('the other legal forms are counted, not dropped', () => {
    for (const c of ['Thai Company', 'Sap-Ing-Sith', 'Lease-hold', 'something new']) {
      expect(quotaBucket(c)).toBe('other');
    }
    const rows = rollUpQuota([unit()], [{ project: 'Sky', building: 'A', quotaCategory: 'Lease-hold', unitCount: 1 }]);
    expect(rows[0].soldUnderOther).toBe(1);
  });

  it('a missing category is "other", never silently Thai', () => {
    expect(quotaBucket(null)).toBe('other');
    expect(quotaBucket('')).toBe('other');
    expect(quotaBucket('   ')).toBe('other');
  });

  it('case and spacing do not matter', () => {
    expect(quotaBucket(' thai quota ')).toBe('thai');
    expect(quotaBucket('FOREIGN QUOTA')).toBe('foreign');
  });

  it('unitCount is honoured, and a missing one counts as 1', () => {
    const rows = rollUpQuota([unit()], [
      { project: 'Sky', building: 'A', quotaCategory: 'Thai Quota', unitCount: 3 },
      { project: 'Sky', building: 'A', quotaCategory: 'Thai Quota', unitCount: null },
    ]);
    expect(rows[0].soldUnderThaiQuota).toBe(4);
  });

  it('a sale in a project with no units on file still appears', () => {
    // It happened. Hiding it would make this report disagree with the deal records.
    const rows = rollUpQuota([], [{ project: 'Ghost', building: null, quotaCategory: 'Thai Quota', unitCount: 1 }]);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ project: 'Ghost', units: 0, soldUnderThaiQuota: 1 });
  });

  it('a booking with no project cannot be placed and is left out', () => {
    expect(rollUpQuota([], [{ project: null, quotaCategory: 'Thai Quota', unitCount: 1 }])).toEqual([]);
  });
});

describe('the totals come from the rows the table shows', () => {
  it('they add up those rows', () => {
    const rows = rollUpQuota([unit({ building: 'A' }), unit({ id: 'u2', building: 'B', priceTQ: 1, priceFQ: null })]);
    const t = quotaTotals(rows);
    expect(t.units).toBe(2);
    expect(t.offerableThaiQuota).toBe(2);
    expect(t.offerableForeignQuota).toBe(1);
    expect(t.buildings).toBe(2);
    expect(t.projects).toBe(1);
  });
});

describe('where the units came from is surfaced', () => {
  it('no Mango unit says so plainly', () => {
    // The alternative is a page that looks like a live ERP view and is not.
    const p = provenanceOf([unit({ source: 'system' })]);
    expect(p.fromMango).toBe(0);
    expect(p.mangoNewestAt).toBeNull();
    expect(p.note).toContain('No unit on this report came from Mango');
  });

  it('Mango units are counted with the newest update time', () => {
    const p = provenanceOf([
      unit({ source: 'mango', updatedAt: new Date('2026-09-01T00:00:00Z') }),
      unit({ id: 'u2', source: 'mango', updatedAt: new Date('2026-10-05T00:00:00Z') }),
      unit({ id: 'u3', source: 'import' }),
    ]);
    expect(p.fromMango).toBe(2);
    expect(p.fromElsewhere).toBe(1);
    expect(p.mangoNewestAt).toBe('2026-10-05T00:00:00.000Z');
    expect(p.note).toContain('2 unit(s) came from Mango');
  });

  it('a Mango unit with an unreadable date does not poison the newest time', () => {
    const p = provenanceOf([
      unit({ source: 'mango', updatedAt: 'not-a-date' }),
      unit({ id: 'u2', source: 'mango', updatedAt: new Date('2026-10-05T00:00:00Z') }),
    ]);
    expect(p.mangoNewestAt).toBe('2026-10-05T00:00:00.000Z');
  });

  it('no units at all still answers', () => {
    expect(provenanceOf([]).fromMango).toBe(0);
  });
});

describe('the endpoint', () => {
  const svc = SRC('booking', 'booking.service.ts');
  const ctrl = SRC('booking', 'booking.controller.ts');

  it('exists and takes every filter the requirement names', () => {
    expect(ctrl).toContain("@Get('quota-report')");
    for (const f of ['project', 'building', 'floor', 'size', 'status', 'room']) {
      expect(ctrl).toContain(`@Query('${f}')`);
    }
  });

  it('the filters are applied to the UNITS, which is what the acceptance measures', () => {
    expect(svc).toContain('const units = await this.prisma.unit.findMany({');
    expect(svc).toContain('if (q.project?.trim()) where.project = q.project.trim();');
  });

  it('won stages come from the database, not a hardcoded list', () => {
    expect(svc).toContain("dealStage.findMany({ where: { isWon: true }");
  });

  it('a rental is not a sale under a quota', () => {
    expect(svc).toContain("dealType: { not: 'rental' },");
  });

  it('the basis and the provenance travel with the numbers', () => {
    expect(svc).toContain('basis: QUOTA_BASIS,');
    expect(svc).toContain('provenance: provenanceOf(units as never),');
  });

  it('filter options are built from the rows, so a filter cannot offer a dead value', () => {
    expect(svc).toContain('projects: [...new Set(units.map((u) => u.project))].sort(),');
  });

  it('the master-plan view says why it is not there', () => {
    // It needs the plan images from AC-01, which are not stored. An empty tab would read as broken.
    expect(svc).toContain('masterPlanView: { available: false');
    expect(svc).toContain('(AC-01)');
  });
});

describe('the page shows it', () => {
  const ui = WEB('pages', 'PriceListPage.tsx');

  it('it asks the server with the same filters, not the rows it holds', () => {
    // The list is paged; counting what is on screen would count visible units, not matching ones.
    expect(ui).toContain("api.get<QuotaReport>('/bookings/quota-report'");
    expect(ui).toContain('floor: floorF || undefined,');
    expect(ui).toContain('size: sizeF || undefined,');
  });

  it('it only loads while the panel is open', () => {
    expect(ui).toContain('if (!quotaOpen) return;');
  });

  it('it reloads when a filter changes, so the report never lags the list', () => {
    expect(ui).toContain('[quotaOpen, project, status, floorF, sizeF, roomF]');
  });

  it('Thai and Foreign columns are both there, for offerable and for sold', () => {
    for (const col of ['Offerable Thai', 'Offerable Foreign', 'Sold Thai', 'Sold Foreign']) {
      expect(ui).toContain(col);
    }
  });

  it('the basis and the Mango note are shown with the table', () => {
    expect(ui).toContain('{quota.basis}');
    expect(ui).toContain('{quota.provenance.note}');
  });

  it('a missing building is labelled rather than blank', () => {
    expect(ui).toContain('not recorded');
  });

  it('a failed load says so', () => {
    expect(ui).toContain('Could not load the quota report');
  });
});

describe('the promotion quota module was not touched', () => {
  it('it is a different thing with a similar name', () => {
    // `selling-quota` is about which units belong to a promotion campaign. Folding the two together
    // would put campaign membership and ownership quota in one number.
    const rules = SRC('selling-quota', 'quota.rules.ts');
    expect(rules).toContain('Promotion Selling Quota rules');
    expect(rules).not.toContain('Foreign Quota');
  });
});
