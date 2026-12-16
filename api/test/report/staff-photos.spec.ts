import 'reflect-metadata';
import { ReportService } from '../../src/report/report.service';

/**
 * The staff photo directory (owner, 2026-10-02 - stage 2).
 *
 * "Staff face photo beside their name in every report" was on Seller Performance alone, and this
 * service returned no photo at all. Rather than thread one through eight different row-builders,
 * the photos come once as a directory the reports look up by the id they already carry.
 *
 * Two things are worth pinning down. A person can have a photo on their login, on their staff
 * record, or neither, and the login one has to win - that is the one people keep current and the one
 * Seller Performance has always shown. And a blank must never reach the directory, because an empty
 * string as a src renders a broken image where initials belong.
 */
const svc = (emps: unknown[], users: unknown[] = []) =>
  new ReportService({
    employee: { findMany: jest.fn().mockResolvedValue(emps) },
    user: { findMany: jest.fn().mockResolvedValue(users) },
  } as never);

describe('the staff photo directory', () => {
  it('keys the same photo by staff id and by login id', async () => {
    const out = await svc([
      { id: 'e1', userId: 'u1', photoUrl: null, user: { photoUrl: 'https://x/u1.jpg' } },
    ]).staffPhotos();
    expect(out.byEmployee).toEqual({ e1: 'https://x/u1.jpg' });
    expect(out.byUser).toEqual({ u1: 'https://x/u1.jpg' });
  });

  it('prefers the login photo over the one on the staff record', async () => {
    const out = await svc([
      { id: 'e1', userId: 'u1', photoUrl: 'https://x/old.jpg', user: { photoUrl: 'https://x/new.jpg' } },
    ]).staffPhotos();
    expect(out.byEmployee.e1).toBe('https://x/new.jpg');
  });

  it('falls back to the staff record when there is no login photo', async () => {
    const out = await svc([
      { id: 'e1', userId: 'u1', photoUrl: 'https://x/staff.jpg', user: { photoUrl: null } },
      { id: 'e2', userId: null, photoUrl: 'https://x/e2.jpg', user: null },
    ]).staffPhotos();
    expect(out.byEmployee.e1).toBe('https://x/staff.jpg');
    expect(out.byEmployee.e2).toBe('https://x/e2.jpg');
    // No login, so nothing to key by login.
    expect(out.byUser).toEqual({ u1: 'https://x/staff.jpg' });
  });

  it('a blank login photo does not hide the staff record\'s (2026-12-15, the Dashboard\'s faces)', async () => {
    const out = await svc([
      { id: 'e1', userId: 'u1', photoUrl: 'https://x/staff.jpg', user: { photoUrl: '' } },
      { id: 'e2', userId: 'u2', photoUrl: 'https://x/e2.jpg', user: { photoUrl: '   ' } },
    ]).staffPhotos();
    expect(out.byEmployee).toEqual({ e1: 'https://x/staff.jpg', e2: 'https://x/e2.jpg' });
    expect(out.byUser).toEqual({ u1: 'https://x/staff.jpg', u2: 'https://x/e2.jpg' });
  });

  it('leaves out anyone with no photo, and treats blanks as no photo', async () => {
    // An empty string reaching an <img src> renders a broken image where initials belong.
    const out = await svc([
      { id: 'e1', userId: 'u1', photoUrl: null, user: { photoUrl: null } },
      { id: 'e2', userId: 'u2', photoUrl: '', user: { photoUrl: '   ' } },
      { id: 'e3', userId: 'u3', photoUrl: ' https://x/e3.jpg ', user: null },
    ]).staffPhotos();
    expect(out.byEmployee).toEqual({ e3: 'https://x/e3.jpg' });
    expect(out.byUser).toEqual({ u3: 'https://x/e3.jpg' });
  });

  it('returns empty maps when nobody has a photo at all', async () => {
    // The state of the system today, so this is the normal case rather than an edge one.
    await expect(svc([]).staffPhotos()).resolves.toEqual({ byEmployee: {}, byUser: {}, byName: {} });
  });
});

// ─── by name (2026-11-18: "everywhere an employee's name appears, put their photo in too") ───
import { staffNameKey } from '../../src/report/report.service';
import { staffNameKey as webKey, staffPhotoFor } from '../../../web/src/utils/staffPhotos';

describe('the directory by name', () => {
  it('a name finds its face when ONE person has it - staff name and login name both', async () => {
    const out = await svc([
      { id: 'e1', userId: 'u1', name: 'Nicky', photoUrl: null, user: { name: 'Nicky S.', photoUrl: 'https://x/n.jpg' } },
    ]).staffPhotos();
    expect(out.byName).toEqual({ nicky: 'https://x/n.jpg', 'nicky s.': 'https://x/n.jpg' });
  });

  it('two people with one name get NO face by name - never the other one’s', async () => {
    const out = await svc([
      { id: 'e1', userId: 'u1', name: 'Naam', photoUrl: 'https://x/1.jpg', user: null },
      { id: 'e2', userId: 'u2', name: ' naam ', photoUrl: 'https://x/2.jpg', user: null },
      { id: 'e3', userId: null, name: 'Osman', photoUrl: 'https://x/3.jpg', user: null },
    ]).staffPhotos();
    expect(out.byName).toEqual({ osman: 'https://x/3.jpg' });
  });

  it('a person without a photo still claims their name, so a namesake does not get it', async () => {
    const out = await svc([
      { id: 'e1', userId: null, name: 'Mai', photoUrl: null, user: null },
      { id: 'e2', userId: null, name: 'Mai', photoUrl: 'https://x/2.jpg', user: null },
    ]).staffPhotos();
    expect(out.byName).toEqual({});
  });

  it('a login with no staff record - an admin - has a face by login and by name', async () => {
    const out = await svc(
      [{ id: 'e1', userId: 'u1', name: 'Anna', photoUrl: null, user: { name: 'Anna', photoUrl: 'https://x/a.jpg' } }],
      [{ id: 'u1', name: 'Anna', photoUrl: 'https://x/a.jpg' }, { id: 'u9', name: 'Nina', photoUrl: 'https://x/nina.jpg' }],
    ).staffPhotos();
    expect(out.byUser).toEqual({ u1: 'https://x/a.jpg', u9: 'https://x/nina.jpg' });
    expect(out.byName).toEqual({ anna: 'https://x/a.jpg', nina: 'https://x/nina.jpg' });
    expect(out.byEmployee).toEqual({ e1: 'https://x/a.jpg' });
  });

  it('a login and its own staff record are one person, not a clash', async () => {
    const out = await svc(
      [{ id: 'e1', userId: 'u1', name: 'Anna', photoUrl: 'https://x/a.jpg', user: { name: 'Anna', photoUrl: null } }],
      [{ id: 'u1', name: 'Anna', photoUrl: null }],
    ).staffPhotos();
    expect(out.byName).toEqual({ anna: 'https://x/a.jpg' });
  });

  it('the server and the page key a name the same way', () => {
    for (const n of ['  Nicky  ', 'Miss  Jirapapha Kleaynoi', 'NAAM', '', null]) expect(webKey(n)).toBe(staffNameKey(n));
    expect(staffNameKey('  Miss  Jirapapha ')).toBe('miss jirapapha');
  });
});

describe('the page picks a face', () => {
  const photos = { byEmployee: { e1: 'emp.jpg' }, byUser: { u1: 'user.jpg' }, byName: { nicky: 'name.jpg' } };

  it('by the id it carries, of the kind it says', () => {
    expect(staffPhotoFor(photos, { employeeId: 'e1', name: 'Nicky' })).toBe('emp.jpg');
    expect(staffPhotoFor(photos, { userId: 'u1', name: 'Nicky' })).toBe('user.jpg');
  });

  it('by name only when it carries no id', () => {
    expect(staffPhotoFor(photos, { name: ' NICKY ' })).toBe('name.jpg');
    expect(staffPhotoFor(photos, { name: 'Nobody' })).toBeUndefined();
  });

  it('an id with no photo stays without one - the id says who it is; a namesake would be a wrong face', () => {
    expect(staffPhotoFor(photos, { employeeId: 'e-none', name: 'Nicky' })).toBeUndefined();
    expect(staffPhotoFor(photos, { userId: 'u-none', name: 'Nicky' })).toBeUndefined();
  });
});
