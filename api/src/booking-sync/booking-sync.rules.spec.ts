import {
  BookingAgencyUser, LinkedUser, checkBookingCode, cleanProjects, matchAgencyCode, placeholderEmail, planAgencyUserSync, reportProjectLinks,
} from './booking-sync.rules';

const agencies = [{ id: 'ag1', code: 'AG-1' }, { id: 'ag2', code: 'AG-2' }];
const bu = (userId: string, agencyCode: string, extra: Partial<BookingAgencyUser> = {}): BookingAgencyUser => ({ userId, name: `Name ${userId}`, agencyCode, active: true, ...extra });
const lu = (bookingUserId: string, extra: Partial<LinkedUser> = {}): LinkedUser => ({ id: `u-${bookingUserId}`, bookingUserId, name: `Name ${bookingUserId}`, isActive: true, role: 'agency_user', agencyId: 'ag1', ...extra });
const FULL = { fullList: true };

describe('matchAgencyCode', () => {
  it('finds the agency by its code', () => expect(matchAgencyCode('AG-1', agencies)).toEqual({ kind: 'one', agency: agencies[0] }));
  it('ignores surrounding spaces', () => expect(matchAgencyCode('  AG-2 ', agencies)).toEqual({ kind: 'one', agency: agencies[1] }));
  it('accepts a different case only when that is unambiguous', () => {
    expect(matchAgencyCode('ag-1', agencies)).toEqual({ kind: 'one', agency: agencies[0] });
    const clash = [{ id: 'a', code: 'AG-1' }, { id: 'b', code: 'ag-1' }];
    expect(matchAgencyCode('Ag-1', clash).kind).toBe('many');
    expect(matchAgencyCode('AG-1', clash)).toEqual({ kind: 'one', agency: clash[0] }); // exact beats loose
  });
  it('says none for an unknown or empty code — never invents an agency', () => {
    expect(matchAgencyCode('AG-9', agencies)).toEqual({ kind: 'none' });
    expect(matchAgencyCode('  ', agencies)).toEqual({ kind: 'none' });
  });
  it('says many when two agencies share a code', () => expect(matchAgencyCode('X', [{ id: 'a', code: 'X' }, { id: 'b', code: 'X' }]).kind).toBe('many'));
});

describe('planAgencyUserSync — accounts', () => {
  it('creates an account for a Booking login whose agency exists here', () => {
    const p = planAgencyUserSync([bu('Agency_A', 'AG-1')], agencies, [], FULL);
    expect(p.create).toEqual([{ bookingUserId: 'Agency_A', name: 'Name Agency_A', agencyId: 'ag1', email: 'booking+agency_a@agency.invalid' }]);
    expect(p.unmatched).toEqual([]);
  });

  it('reports a code that matches no agency, and creates nothing (never makes the agency)', () => {
    const p = planAgencyUserSync([bu('a', 'AG-404')], agencies, [], FULL);
    expect(p.create).toEqual([]);
    expect(p.unmatched).toEqual([{ bookingUserId: 'a', agencyCode: 'AG-404', reason: expect.any(String) }]);
  });

  it('reports an ambiguous code and creates nothing', () => {
    const p = planAgencyUserSync([bu('a', 'X')], [{ id: '1', code: 'X' }, { id: '2', code: 'X' }], [], FULL);
    expect(p.create).toEqual([]);
    expect(p.ambiguous).toHaveLength(1);
  });

  it('does not create an account Booking lists as not active', () => {
    expect(planAgencyUserSync([bu('a', 'AG-1', { active: false })], agencies, [], FULL).create).toEqual([]);
  });

  it('is idempotent: running again on what it created changes nothing', () => {
    const p = planAgencyUserSync([bu('a', 'AG-1')], agencies, [lu('a')], FULL);
    expect(p).toMatchObject({ create: [], update: [], deactivate: [], unchanged: 1 });
  });

  it('moves an account to another agency when Booking changed its code, and renames it', () => {
    const p = planAgencyUserSync([bu('a', 'AG-2', { name: 'New Name' })], agencies, [lu('a')], FULL);
    expect(p.update).toEqual([{ id: 'u-a', bookingUserId: 'a', set: { name: 'New Name', agencyId: 'ag2' } }]);
  });

  it('matches the Booking id regardless of case', () => {
    expect(planAgencyUserSync([bu('AGENCY_A', 'AG-1')], agencies, [lu('agency_a')], FULL).create).toEqual([]);
  });

  it('never touches a linked row that is not an agency account (a staff row someone linked by mistake)', () => {
    const p = planAgencyUserSync([bu('a', 'AG-2')], agencies, [lu('a', { role: 'admin' })], FULL);
    expect(p.update).toEqual([]);
    expect(p.conflicts).toEqual([{ bookingUserId: 'a', agencyCode: 'AG-2', reason: expect.stringContaining('admin') }]);
  });

  it('does not turn a switched-off account back on; it says so', () => {
    const p = planAgencyUserSync([bu('a', 'AG-1')], agencies, [lu('a', { isActive: false })], FULL);
    expect(p.update).toEqual([]);
    expect(p.presentButOff).toEqual([{ id: 'u-a', bookingUserId: 'a' }]);
  });

  it('flags a login Booking lists twice', () => {
    const p = planAgencyUserSync([bu('a', 'AG-1'), bu('A', 'AG-2')], agencies, [], FULL);
    expect(p.create).toHaveLength(1);
    expect(p.conflicts).toHaveLength(1);
  });
});

describe('planAgencyUserSync — who has gone', () => {
  it('deactivates linked agency accounts Booking no longer lists, on a full list', () => {
    const p = planAgencyUserSync([bu('keep', 'AG-1')], agencies, [lu('keep'), lu('gone')], FULL);
    expect(p.deactivate).toEqual([{ id: 'u-gone', bookingUserId: 'gone' }]);
    expect(p.deactivationSkipped).toBeNull();
  });

  it('never deactivates anybody on an updatedSince read — absence there means nothing', () => {
    const p = planAgencyUserSync([bu('keep', 'AG-1')], agencies, [lu('keep'), lu('gone')], { fullList: false });
    expect(p.deactivate).toEqual([]);
    expect(p.deactivationSkipped).toMatch(/not a full list/);
  });

  it('never deactivates everybody because Booking answered with an empty list', () => {
    const p = planAgencyUserSync([], agencies, [lu('a'), lu('b')], FULL);
    expect(p.deactivate).toEqual([]);
    expect(p.deactivationSkipped).toMatch(/outage/);
  });

  it('an empty list with nothing linked is simply nothing to do', () => {
    expect(planAgencyUserSync([], agencies, [], FULL)).toMatchObject({ deactivate: [], deactivationSkipped: null });
  });

  it('ignores accounts that are already off or are not agency accounts', () => {
    const p = planAgencyUserSync([bu('keep', 'AG-1')], agencies, [lu('keep'), lu('off', { isActive: false }), lu('staff', { role: 'staff' })], FULL);
    expect(p.deactivate).toEqual([]);
  });

  it('an account Booking lists but whose code matches nothing is NOT treated as gone', () => {
    const p = planAgencyUserSync([bu('a', 'AG-404')], agencies, [lu('a')], FULL);
    expect(p.deactivate).toEqual([]);
    expect(p.unmatched).toHaveLength(1);
  });
});

describe('placeholderEmail', () => {
  it('is deterministic, lower-case, on a domain that can never receive mail, and safe in an address', () => {
    expect(placeholderEmail(' Agency A/b ')).toBe('booking+agency%20a%2Fb@agency.invalid');
    expect(placeholderEmail('x')).toBe(placeholderEmail('X'));
  });
});

describe('reportProjectLinks', () => {
  const here = [
    { id: 'p1', name: 'Project LOVEIT', bookingCode: 'LOVEIT' },
    { id: 'p2', name: 'Marina Golden Bay Victoria', bookingCode: null },
    { id: 'p3', name: 'Old Project', bookingCode: 'GONE' },
  ];
  it('counts the linked ones, offers a name match as a candidate only, and reports links Booking no longer has', () => {
    const r = reportProjectLinks([{ code: 'LOVEIT', name: 'Project LOVEIT' }, { code: 'MGB', name: 'marina golden  bay victoria' }, { code: 'NEW', name: 'Brand New' }], here);
    expect(r.linked).toBe(1);
    expect(r.unlinked).toEqual([
      { code: 'MGB', name: 'marina golden  bay victoria', candidate: { id: 'p2', name: 'Marina Golden Bay Victoria' } },
      { code: 'NEW', name: 'Brand New', candidate: null },
    ]);
    expect(r.orphaned).toEqual([{ id: 'p3', name: 'Old Project', bookingCode: 'GONE' }]);
  });
  it('offers no candidate when two projects here share the name', () => {
    const dup = [{ id: 'a', name: 'X', bookingCode: null }, { id: 'b', name: 'x', bookingCode: null }];
    expect(reportProjectLinks([{ code: 'C', name: 'X' }], dup).unlinked[0].candidate).toBeNull();
  });
  it('does not offer a project that is already linked as a candidate for another code', () => {
    expect(reportProjectLinks([{ code: 'OTHER', name: 'Project LOVEIT' }], here).unlinked[0].candidate).toBeNull();
  });
});

describe('checkBookingCode', () => {
  it('accepts trimmed text and refuses empty, long, non-text and control characters', () => {
    expect(checkBookingCode(' MGB ')).toEqual({ ok: true, code: 'MGB' });
    for (const bad of ['', '  ', 'x'.repeat(65), 5, null, 'a\nb']) expect(checkBookingCode(bad).ok).toBe(false);
  });
});

describe('project sets', () => {
  const proj = (key: string, code: string | null = key.toUpperCase()) => ({ key, code, name: `Project ${key}`, status: 'active' });

  it('are planned for accounts being created and for accounts that already exist, replacing what was stored', () => {
    const p = planAgencyUserSync(
      [bu('new1', 'AG-1', { projects: [proj('loveit')] }), bu('old1', 'AG-1', { projects: [proj('marina'), proj('olympus', null)] })],
      agencies, [lu('old1')], FULL,
    );
    expect(p.projectSets).toEqual([
      { bookingUserId: 'new1', projects: [proj('loveit')] },
      { bookingUserId: 'old1', projects: [proj('marina'), proj('olympus', null)] },
    ]);
  });

  it('an account Booking lists with no projects is given an empty set (access ends)', () => {
    expect(planAgencyUserSync([bu('old1', 'AG-1', { projects: [] })], agencies, [lu('old1')], FULL).projectSets).toEqual([{ bookingUserId: 'old1', projects: [] }]);
    expect(planAgencyUserSync([bu('old1', 'AG-1')], agencies, [lu('old1')], FULL).projectSets).toEqual([{ bookingUserId: 'old1', projects: [] }]);
  });

  it('nothing is planned for an account that is unmatched, a conflict, or switched off here', () => {
    const p = planAgencyUserSync(
      [bu('a', 'AG-404', { projects: [proj('x')] }), bu('b', 'AG-1', { projects: [proj('x')] }), bu('c', 'AG-1', { projects: [proj('x')] })],
      agencies, [lu('b', { role: 'admin' }), lu('c', { isActive: false })], FULL,
    );
    expect(p.projectSets).toEqual([]);
  });

  it('cleanProjects lowers the key, drops unusable entries and repeats, and never invents a code', () => {
    expect(cleanProjects([
      { key: ' LoveIt ', code: ' LOVEIT ', name: ' Project LOVEIT ', status: 'active' },
      { key: 'loveit', code: 'X', name: 'dup' },
      { key: '', name: 'no key' }, { key: 'k', name: '' }, null, 5,
      { key: 'marina', code: '', name: 'Marina' },
    ])).toEqual([
      { key: 'loveit', code: 'LOVEIT', name: 'Project LOVEIT', status: 'active' },
      { key: 'marina', code: null, name: 'Marina', status: 'unknown' },
    ]);
    expect(cleanProjects(undefined)).toEqual([]);
    expect(cleanProjects('x')).toEqual([]);
  });
});
