import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AgencyFromVisitService } from '../../src/agency/agency-from-visit.service';
import {
  CERTIFICATE_DOC_KEY, NEW_AGENCY_LINKS, alreadyListed, certificateProblem, introducesNewAgency, phoneKey, readNewAgency, samePhone, websiteOf,
} from '../../src/agency/agency-from-visit.rules';
import { ROLE_IMPLIES } from '../../src/auth/guards';

/**
 * Owner, 2026-12-29, a phone screenshot of Add information's New Agency: "When adding new agency need
 * add their phone number. And agent name and phone option to add company certificate and social media
 * links or website links when adding new agency from here its will be added to our list of new
 * agencies and onboarding process pipline and others". Asked how, chose "Create now, rest in onboarding".
 */

const GOOD = { name: '  Sunrise   Realty ', phone: '081-234-5678', agentName: 'Ploy', agentPhone: '+66 89 111 2222' };

describe('what the form sends is read and checked', () => {
  it('name, agency phone, agent name and agent phone are needed; spaces are tidied', () => {
    expect(readNewAgency(GOOD)).toEqual({ value: {
      name: 'Sunrise Realty', phone: '081-234-5678', agentName: 'Ploy', agentPhone: '+66 89 111 2222', sellerUserId: null, links: {},
    } });
  });
  const bad: [string, Record<string, unknown>, RegExp][] = [
    ['no name', { ...GOOD, name: ' ' }, /agency's name/],
    ['no agency phone', { ...GOOD, phone: '' }, /agency's phone/],
    ['an agency phone of too few digits', { ...GOOD, phone: '12-34' }, /agency's phone/],
    ['no agent name', { ...GOOD, agentName: '' }, /agent's name/],
    ['no agent phone', { ...GOOD, agentPhone: 'none' }, /agent's phone/],
    ['a name too long', { ...GOOD, name: 'x'.repeat(201) }, /at most 200/],
    ['a link too long', { ...GOOD, facebook: 'x'.repeat(501) }, /Facebook can be at most 500/],
  ];
  for (const [what, body, why] of bad) {
    it(`NEGATIVE - ${what}`, () => {
      const r = readNewAgency(body);
      expect('error' in r && r.error).toMatch(why);
    });
  }
  it('NEGATIVE - nothing, a string, an array', () => {
    for (const b of [undefined, 'x', [GOOD]]) expect('error' in readNewAgency(b)).toBe(true);
  });
  it('the links are each an existing column of agencies, and only what was typed is kept', () => {
    expect(NEW_AGENCY_LINKS).toEqual(['website', 'facebook', 'instagram', 'tiktok', 'lineOa', 'otherSocial']);
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    const agency = schema.slice(schema.indexOf('model Agency {'), schema.indexOf('\n}', schema.indexOf('model Agency {')));
    for (const k of NEW_AGENCY_LINKS) expect(agency).toMatch(new RegExp(`\\n\\s+${k}\\s+String\\?`));
    const r = readNewAgency({ ...GOOD, website: 'sunrise.co.th', instagram: ' @sunrise ', tiktok: '' });
    expect('value' in r && r.value.links).toEqual({ website: 'https://sunrise.co.th', instagram: '@sunrise' });
  });
  it('a website gets its https:// so it opens; a handle or a full link is kept as typed', () => {
    expect(websiteOf('www.a.com/x')).toBe('https://www.a.com/x');
    expect(websiteOf('http://a.com')).toBe('http://a.com');
    expect(websiteOf('Sunrise page')).toBe('Sunrise page');
  });
  it('the certificate is a PDF or a photo, up to 20 MB', () => {
    expect(certificateProblem(undefined)).toBeNull();
    expect(certificateProblem({ mimetype: 'application/pdf', size: 1000 })).toBeNull();
    expect(certificateProblem({ mimetype: 'image/jpeg', size: 1000 })).toBeNull();
    expect(certificateProblem({ mimetype: 'application/zip', size: 1000 })).toMatch(/PDF or a photo/);
    expect(certificateProblem({ mimetype: 'image/png', size: 21 * 1024 * 1024 })).toMatch(/20 MB/);
  });
});

describe('an agency already on the list is not made twice', () => {
  const rows = [{ id: 'a1', name: 'Blue Horizon Condos', phone: '038 123 456' }, { id: 'a2', name: 'Oasis', phone: '+66 81 234 5678' }];
  it('the same name, spaces and case aside', () => {
    expect(alreadyListed({ name: 'blue  horizon condos', phone: '099 999 9999' }, rows)).toEqual({ id: 'a1', name: 'Blue Horizon Condos', why: 'name' });
  });
  it('the same phone however it was written', () => {
    expect(alreadyListed({ name: 'Other', phone: '081-234-5678' }, rows)).toEqual({ id: 'a2', name: 'Oasis', why: 'phone' });
    expect(samePhone('0812345678', '+66812345678')).toBe(true);
    expect(samePhone('0812345678', '0812345679')).toBe(false);
    expect(phoneKey('+66 81 234 5678')).toBe('2345678');
  });
  it('CONTROL - a name that only contains another is a new agency', () => {
    expect(alreadyListed({ name: 'Blue Horizon', phone: '099 999 9999' }, rows)).toBeNull();
  });
});

// ── the service, with stand-ins for what it calls ─────────────────────────────────────────────

function world(opts: { existing?: { id: string; name: string; phone: string | null }[]; sellerPosition?: string | null; assignFails?: boolean; uploadFails?: boolean } = {}) {
  const made: Record<string, unknown>[] = [];
  const prisma = {
    agency: { findMany: jest.fn(async () => opts.existing ?? []) },
    employee: { findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
      opts.sellerPosition === null ? null : { id: `emp-${where.userId}`, name: where.userId === 'u-nina' ? 'Nina' : 'Max', position: opts.sellerPosition ?? 'sales' }) },
    agencyStaff: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'staff-1', name: data.name })) },
  };
  const agencies = { create: jest.fn(async (dto: Record<string, unknown>, _u: string, _r: unknown, o: unknown) => {
    made.push({ dto, o }); return { id: 'ag-1', name: dto.name, code: 'AG1' };
  }) };
  const assignment = { assign: jest.fn(async () => { if (opts.assignFails) throw new Error('two sellers already'); return {}; }) };
  const onboarding = {
    autoStart: jest.fn(async () => ({ started: true })),
    actorOf: jest.fn(async (u: { id: string }) => ({ userId: u.id, role: 'seller' })),
    recordUpload: jest.fn(async () => { if (opts.uploadFails) throw new Error('not allowed'); return {}; }),
  };
  const storage = { savePrivate: jest.fn(async () => ({ path: 'agency-onboarding/1.pdf' })) };
  const svc = new AgencyFromVisitService(prisma as never, agencies as never, assignment as never, onboarding as never, storage as never);
  return { svc, prisma, agencies, assignment, onboarding, storage, made };
}
const NINA = { id: 'u-nina', role: 'sales', employeeId: 'emp-u-nina' } as never;
const CERT = { originalname: 'dbd.pdf', mimetype: 'application/pdf', buffer: Buffer.from('x'), size: 1 };

describe('POST /agencies/from-visit makes the agency, on the list and in onboarding', () => {
  it('made by the Add Agency form\'s own create, with the profile left to the onboarding', async () => {
    const w = world();
    const out = await w.svc.create(NINA, { ...GOOD, website: 'sunrise.co.th' });
    expect(w.agencies.create).toHaveBeenCalledTimes(1);
    expect(w.made[0]).toEqual({
      dto: { name: 'Sunrise Realty', phone: '081-234-5678', website: 'https://sunrise.co.th', isNewAgency: true, pipelineStage: 'onboarding' },
      o: { profileLater: true, addedById: 'emp-u-nina' },
    });
    expect(out).toMatchObject({ id: 'ag-1', name: 'Sunrise Realty', agentId: 'staff-1', seller: 'Nina', certificate: false, notes: [] });
  });
  it('the agent is its agency staff, with the phone; the visit\'s sales person is its main seller; its onboarding has them', async () => {
    const w = world();
    await w.svc.create(NINA, GOOD);
    expect(w.prisma.agencyStaff.create).toHaveBeenCalledWith(expect.objectContaining({ data: { agencyId: 'ag-1', name: 'Ploy', phone: '+66 89 111 2222', position: 'Agent' } }));
    expect(w.assignment.assign).toHaveBeenCalledWith('ag-1', 'emp-u-nina', 'u-nina', 'main');
    expect(w.onboarding.autoStart).toHaveBeenCalledWith('ag-1', 'u-nina');
  });
  it('a sales person chosen on the form is the seller, and counts it for their New Agency target', async () => {
    const w = world();
    await w.svc.create(NINA, { ...GOOD, sellerUserId: 'u-max' });
    expect(w.assignment.assign).toHaveBeenCalledWith('ag-1', 'emp-u-max', 'u-nina', 'main');
    expect(w.made[0].o).toEqual({ profileLater: true, addedById: 'emp-u-max' });
  });
  it('the certificate goes to the onboarding\'s Company Registration / DBD, stored privately', async () => {
    const w = world();
    const out = await w.svc.create(NINA, GOOD, CERT);
    expect(CERTIFICATE_DOC_KEY).toBe('company_registration');
    expect(w.storage.savePrivate).toHaveBeenCalledWith(CERT, 'agency-onboarding');
    expect(w.onboarding.recordUpload).toHaveBeenCalledWith({ userId: 'u-nina', role: 'seller' }, 'ag-1', 'company_registration', { path: 'agency-onboarding/1.pdf', name: 'dbd.pdf' });
    expect(out.certificate).toBe(true);
  });
  it('NEGATIVE - already on the list: refused, nothing made', async () => {
    const w = world({ existing: [{ id: 'a9', name: 'Sunrise Realty', phone: null }] });
    await expect(w.svc.create(NINA, GOOD)).rejects.toBeInstanceOf(ConflictException);
    await expect(w.svc.create(NINA, GOOD)).rejects.toThrow(/already on our agency list/);
    expect(w.agencies.create).not.toHaveBeenCalled();
  });
  it('NEGATIVE - a missing phone or a wrong file: refused, nothing made or looked up', async () => {
    const w = world();
    await expect(w.svc.create(NINA, { ...GOOD, phone: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.svc.create(NINA, GOOD, { ...CERT, mimetype: 'text/html' })).rejects.toThrow(/PDF or a photo/);
    expect(w.prisma.agency.findMany).not.toHaveBeenCalled();
    expect(w.agencies.create).not.toHaveBeenCalled();
  });
  it('a part that does not go in after the agency is made is said, not thrown: the agency is not made twice', async () => {
    const w = world({ assignFails: true, uploadFails: true });
    const out = await w.svc.create(NINA, GOOD, CERT);
    expect(out.id).toBe('ag-1');
    expect(out.seller).toBeNull();
    expect(out.certificate).toBe(false);
    expect(out.notes.join(' ')).toMatch(/could not be made its seller.*two sellers already/);
    expect(out.notes.join(' ')).toMatch(/certificate was not saved.*Company Registration/);
  });
  it('a sales person who does not sell (or has no employee record) is not made its seller; it says so', async () => {
    const w = world({ sellerPosition: 'hr' });
    const out = await w.svc.create(NINA, GOOD);
    expect(w.assignment.assign).not.toHaveBeenCalled();
    expect(out.notes).toEqual(['It has no seller yet. Give it one on the Agencies page.']);
  });
});

describe('the route and the rules it keeps', () => {
  const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');
  const svc = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
  it('everyone who writes visits may use it; the full Add Agency form stays with closers and up', () => {
    const route = ctl.slice(ctl.indexOf("@Post('from-visit')") - 200, ctl.indexOf("@Post('from-visit')"));
    expect(route).toContain("@Roles('sales')");
    expect(ctl).toMatch(/@Roles\('admin', 'closer'\)\n {2}@Post\(\)\n/);
    for (const r of ['super_admin', 'admin', 'manager', 'closer', 'sales', 'staff']) expect(ROLE_IMPLIES[r]).toContain('sales');
    for (const r of ['hr', 'marketing', 'agency_user']) expect(ROLE_IMPLIES[r]).not.toContain('sales');
  });
  it('the full profile is skipped only for this, and the form\'s own create does everything else (code, History, Booking sync, onboarding)', () => {
    expect(svc).toContain("if (!opts.profileLater && process.env.AGENCY_PROFILE_REQUIRED !== 'off') {");
    const create = svc.slice(svc.indexOf('  async create(dto: CreateAgencyDto'), svc.indexOf('  // Name-based Venio master import'));
    for (const s of ["action: 'create', entity: 'agency'", "this.notifyCtn('agency.created', agency);", 'this.onboardingAuto?.autoStart(agency.id, userId)']) {
      expect(create).toContain(s);
    }
  });
});

describe('the New Agency visit is saved against the agency it brought in', () => {
  const ov = readFileSync(join(__dirname, '..', '..', 'src', 'office-visit', 'office-visit.service.ts'), 'utf8');
  it('only that visit, only while the agency is new; every other visit still needs the full profile', () => {
    expect(introducesNewAgency('new_agency', { isNewAgency: true })).toBe(true);
    expect(introducesNewAgency('new_agency', { isNewAgency: false })).toBe(false);
    expect(introducesNewAgency('agency_visit', { isNewAgency: true })).toBe(false);
    expect(introducesNewAgency(undefined, { isNewAgency: true })).toBe(false);
    expect(introducesNewAgency('new_agency', null)).toBe(false);
    expect(ov).toContain('if (missing.length && !introducesNewAgency(dto.visitType, ag)) {');
    expect(ov).toContain("code: 'AGENCY_PROFILE_INCOMPLETE', agencyId: dto.agencyId, missing,");
  });
});

describe('the form (web/src/components/AddVisitDialog.tsx)', () => {
  const web = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'AddVisitDialog.tsx'), 'utf8');
  it('asks the agency phone, agent name and agent phone, with links and the certificate optional', () => {
    for (const s of ['label="Agency phone"', 'label="Agent name"', 'label="Agent phone"', "'Attach company certificate'", 'Add website or social media']) expect(web).toContain(s);
    for (const s of ["names.push('Agency phone')", "names.push('Agent name')", "names.push('Agent phone')"]) expect(web).toContain(s);
    for (const k of NEW_AGENCY_LINKS) expect(web).toContain(`key: '${k}'`);
  });
  it('makes the agency first, once, then saves the visit on it with its agent', () => {
    expect(web).toContain("api.post<MadeAgency>('/agencies/from-visit', fd)");
    expect(web).toContain('if (made.current) return made.current;');
    expect(web).toContain('agencyId: newAgency ? newAgency.id :');
    expect(web).toContain('agencyStaffId: newAgency ? newAgency.agentId :');
    // the save reads the visit's id too (the search chat opens it, 2027-01-01)
    const save = web.indexOf("await api.post<{ id: string }>('/office-visits'");
    expect(save).toBeGreaterThan(-1);
    expect(web.indexOf("await makeAgency()")).toBeLessThan(save);
  });
  it('from an agency\'s own page New Agency does not make another agency', () => {
    expect(web).toContain("const makesAgency = type === 'new_agency' && !agencyId;");
  });
});
