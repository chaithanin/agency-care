import { readFileSync } from 'fs';
import { join } from 'path';
import { agencyNamesEverUsed } from '../../src/agency/agency-names.rules';

/**
 * FR02 - renaming an agency must change every page that shows it (2026-10-13).
 *
 * Most of the product was already right: bookings, help requests, appointments, assignments,
 * onboarding and analytics all resolve the name from `agency.name` on read. Six tables carry a
 * COPY of the name, and they are not all the same kind of thing:
 *
 *   CustomerLead  - a copy that should have been a lookup. Fixed.
 *   UnitRequest   - the same. Fixed.
 *   AgencyLead    - NOT a copy: a prospect record for an agency that does not exist yet, with no
 *                   Agency to resolve against. Left alone.
 *   OfficeVisit   - `newAgencyName`, a prospective agency deliberately not in the master list.
 *   DocRow        - a document snapshot; frozen on purpose.
 *   VenioDeal     - a mirror of a third-party system; frozen on purpose.
 *
 * ── The one that was not a label problem ──────────────────────────────────────
 *
 * Deposits reach an agency only through `AgencyLead.agencyName` as text, because AgencyLead has no
 * agencyId. So a rename did not leave an old label behind - it dropped every deposit off the
 * agency's timeline, silently, with nothing on screen to say rows were missing. That is the defect
 * worth the most of this change.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('which names a rename has to keep matching', () => {
  it('an agency that was never renamed matches its own name', () => {
    expect(agencyNamesEverUsed('ABC Property', [])).toEqual(['ABC Property']);
  });

  it('after a rename BOTH names match, so old rows do not disappear', () => {
    const names = agencyNamesEverUsed('ABC Property Co.', [
      { metadata: { before: { name: 'ABC Property' }, after: { name: 'ABC Property Co.' } } },
    ]);
    expect(names).toContain('ABC Property Co.');
    expect(names).toContain('ABC Property');
  });

  it('two renames keep all three names', () => {
    const names = agencyNamesEverUsed('C', [
      { metadata: { before: { name: 'B' }, after: { name: 'C' } } },
      { metadata: { before: { name: 'A' }, after: { name: 'B' } } },
    ]);
    expect([...names].sort()).toEqual(['A', 'B', 'C']);
  });

  it('the current name comes first', () => {
    // It is the name that matches for every agency that was never renamed, which is almost all of
    // them; putting it first keeps the common case at the front of the IN list.
    expect(agencyNamesEverUsed('C', [{ metadata: { before: { name: 'A' }, after: { name: 'C' } } }])[0]).toBe('C');
  });

  it('a name is matched as it was stored, not lowercased', () => {
    // The lead row holds the exact text. Lowercasing to de-duplicate and then matching on the
    // lowercased form would stop it matching anything at all.
    expect(agencyNamesEverUsed('ABC Property', [])).toEqual(['ABC Property']);
  });

  it('the same name twice is listed once', () => {
    const names = agencyNamesEverUsed('ABC', [
      { metadata: { before: { name: 'ABC' }, after: { name: 'ABC' } } },
      { metadata: { before: { name: 'abc' }, after: { name: 'ABC' } } },
    ]);
    expect(names).toEqual(['ABC']);
  });
});

describe('it survives the audit metadata it will actually be given', () => {
  // Written as untyped JSON by several past versions of the code. Any of these reaching the `in`
  // clause would throw, or match nothing and drop the deposits all over again.
  it('an update that changed something other than the name', () => {
    expect(agencyNamesEverUsed('ABC', [{ metadata: { before: { zone: 'N' }, after: { zone: 'S' } } }])).toEqual(['ABC']);
  });

  it('null, undefined and missing metadata', () => {
    expect(agencyNamesEverUsed('ABC', [{ metadata: null }, { metadata: undefined }, {}])).toEqual(['ABC']);
  });

  it('a name that is not a string', () => {
    expect(agencyNamesEverUsed('ABC', [{ metadata: { before: { name: 42 }, after: { name: ['x'] } } }])).toEqual(['ABC']);
  });

  it('a name that is only whitespace', () => {
    // `{ in: ['   '] }` matches nothing and reads as if the agency had no deposits.
    expect(agencyNamesEverUsed('ABC', [{ metadata: { before: { name: '   ' } } }])).toEqual(['ABC']);
  });

  it('an agency with no name at all still returns a usable list', () => {
    expect(agencyNamesEverUsed(null, [])).toEqual([]);
    expect(agencyNamesEverUsed(undefined, [{ metadata: { after: { name: 'ABC' } } }])).toEqual(['ABC']);
  });
});

describe('the timeline asks for the names it needs', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('deposits match every name, not just the current one', () => {
    expect(svc).toContain('const agencyNames = agencyNamesEverUsed(agency.name, renames);');
    expect(svc).toContain('where: { lead: { agencyName: { in: agencyNames } } }');
  });

  it('the old single-name match is gone', () => {
    expect(svc).not.toContain('where: { lead: { agencyName: agency.name } }');
  });

  it('the renames are fetched by their own query, uncapped', () => {
    // The timeline's audit list is `take: 50`. A rename old enough to fall off the end of it is
    // precisely the one whose rows would still be missing.
    expect(svc).toContain("where: { entity: 'agency', entityId: agencyId, action: 'update' },");
    expect(svc).toContain('const renames = await this.prisma.auditLog.findMany({');
  });
});

describe('the two copies that should have been lookups', () => {
  const lead = SRC('customer-lead', 'customer-lead.service.ts');
  const unit = SRC('unit-request', 'unit-request.service.ts');

  it('a customer lead shows the live name, with the copy only as a fallback', () => {
    expect(lead).toContain('owner: (o.agencyId ? agName.get(o.agencyId) : null)');
    expect(lead).toContain('|| o.agencyName');
    // The old order put the stale copy first, so it beat the real name every time.
    expect(lead).not.toContain("owner: o.agencyName || (o.agencyId ? agName.get(o.agencyId) ?? 'Agency'");
  });

  it('leads are in the set of ids whose names get looked up', () => {
    // They were missing from it entirely, so a CustomerLead could only ever reach the fallback.
    expect(lead).toContain('[...leads, ...walkIns, ...bookings, ...unitReqs]');
  });

  it('a unit request shows the live name', () => {
    expect(unit).toContain('agencyName: (r.agencyId ? agName.get(r.agencyId) : null) || r.agencyName || null,');
  });

  it('a unit request with no agency linked keeps the name that was typed', () => {
    // There is nothing to resolve it against; dropping it would lose information rather than
    // refresh it.
    expect(unit).toContain('|| r.agencyName || null');
  });

  it('the walk-in label is English, like the rest of the product', () => {
    expect(lead).toContain("'Walk-in (ours)'");
  });
});

describe('the copies that stay frozen, and why', () => {
  const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

  it('AgencyLead still has no agencyId - it is a prospect, not a copy', () => {
    // If this ever gains one, the deposit lookup above should become an id join and this whole
    // name-history mechanism can go.
    const model = schema.slice(schema.indexOf('model AgencyLead'));
    const body = model.slice(0, model.indexOf('\n}'));
    expect(body).toContain('agencyName');
    expect(body).not.toContain('agencyId');
  });

  it("OfficeVisit's is for an agency that is not in the master list", () => {
    expect(schema).toContain('newAgencyName');
    expect(schema).toContain('not yet in the master Agency list');
  });

  it('no seventh table has quietly appeared', () => {
    // Six is the whole set. A new copy added without a lookup is how FR02 comes back.
    const copies = (schema.match(/@map\("(agency_name|new_agency_name)"\)/g) ?? []).length;
    expect(copies).toBe(6);
  });
});
