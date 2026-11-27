import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ROLES_KEY } from '../../src/auth/guards';
import { SocialCenterController } from '../../src/social-center/social-center.controller';
import { SocialAccountsService } from '../../src/social-center/social-accounts.service';
import { cleanManualAccount, parseCsv, profileUrlProblem, typeFromCsv } from '../../src/social-center/social-center.rules';

/**
 * Social Center phase 1 (2026-11-27): manual personal accounts and groups. A manual record is never
 * an API connection, holds no credential, and only a manager edits the records.
 */
const mgr = { id: 'm1', role: 'manager', activeRole: 'manager' } as any;
const mkt = { id: 'k1', role: 'marketing', activeRole: 'marketing' } as any;

describe('a manual account', () => {
  it('needs a type and a name; the handle and profile link are checked', () => {
    expect(cleanManualAccount({ accountType: 'facebook_profile', displayName: ' Nok ', handle: '@nok.pattaya', profileUrl: 'https://www.facebook.com/nok.pattaya' }).value)
      .toEqual({ accountType: 'facebook_profile', displayName: 'Nok', handle: 'nok.pattaya', profileUrl: 'https://www.facebook.com/nok.pattaya', ownerName: null, notes: null });
    expect(cleanManualAccount({}).problems).toEqual(expect.arrayContaining([expect.stringMatching(/Facebook personal profile or Instagram/), 'The account needs a name']));
    expect(profileUrlProblem('instagram_personal', 'https://www.facebook.com/x')).toMatch(/instagram\.com/);
    expect(profileUrlProblem('facebook_profile', 'http://facebook.com/x')).toMatch(/https/);
    expect(profileUrlProblem('facebook_profile', 'https://evil.example/facebook.com')).toMatch(/facebook\.com/);
  });

  it('refuses anything that looks like a credential, whatever it is called', () => {
    for (const k of ['password', 'cookie', 'sessionId', 'accessToken', 'otp', 'loginEmail']) {
      expect(cleanManualAccount({ accountType: 'facebook_profile', displayName: 'Nok', [k]: 'x' }).problems).toContain('Passwords, cookies and sign-in details are never stored here');
    }
  });

  it('the schema gives a manual account no place for one either', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8').replace(/\r\n/g, '\n');
    const block = schema.slice(schema.indexOf('// Social Media Management Center (2026-11-27). manual'), schema.indexOf('  targets     SocialPostTarget[]'));
    expect(block).not.toMatch(/password|cookie|session|secret/i);
  });
});

describe('CSV', () => {
  it('reads quoted cells, any column order, a BOM and CRLF', () => {
    const rows = parseCsv('﻿Name,Type,Profile URL,Groups\r\n"Nok, Pattaya",facebook,https://facebook.com/nok,"Harmonia;Team A"\r\n"Say ""hi""",IG,,\r\n');
    expect(rows).toEqual([
      { name: 'Nok, Pattaya', type: 'facebook', profile_url: 'https://facebook.com/nok', groups: 'Harmonia;Team A' },
      { name: 'Say "hi"', type: 'IG', profile_url: '', groups: '' },
    ]);
    expect(typeFromCsv('IG')).toBe('instagram_personal');
    expect(typeFromCsv('Facebook profile')).toBe('facebook_profile');
    expect(typeFromCsv('tiktok')).toBeNull();
  });
});

function setup() {
  const accounts: any[] = [];
  const memberships: any[] = [];
  const assignees: any[] = [];
  const groups: any[] = [{ id: 'g1', name: 'Harmonia', kind: 'project', archived: false }];
  const prisma: any = {
    socialAccount: {
      create: jest.fn(async ({ data }: any) => { const r = { id: `a${accounts.length + 1}`, deletedAt: null, ...data }; accounts.push(r); return { id: r.id }; }),
      findFirst: async ({ where }: any) => accounts.find((a) => a.platform === where.platform && !a.deletedAt
        && where.OR.some((o: any) => (o.username && a.username?.toLowerCase() === o.username.equals.toLowerCase()) || (o.profileUrl && a.profileUrl?.toLowerCase() === o.profileUrl.equals.toLowerCase()))
        && (!where.id || a.id !== where.id.not)) ?? null,
      findUnique: async ({ where }: any) => accounts.find((a) => a.id === where.id) ?? null,
      findMany: async ({ where }: any) => accounts.filter((a) => where.id.in.includes(a.id) && where.connectionType.in.includes(a.connectionType) && !a.deletedAt),
      update: async ({ where, data }: any) => Object.assign(accounts.find((a) => a.id === where.id), data),
      updateMany: async ({ where, data }: any) => { const rs = accounts.filter((a) => where.id.in.includes(a.id)); rs.forEach((r) => Object.assign(r, data)); return { count: rs.length }; },
    },
    socialAccountGroup: { findMany: async () => groups, findUnique: async ({ where }: any) => groups.find((g) => g.id === where.id) ?? null },
    socialAccountMembership: {
      create: async ({ data }: any) => memberships.push(data),
      createMany: async ({ data }: any) => { let n = 0; for (const d of data) if (!memberships.some((m) => m.groupId === d.groupId && m.accountId === d.accountId)) { memberships.push(d); n += 1; } return { count: n }; },
      deleteMany: async () => ({ count: 0 }),
    },
    socialAccountAssignee: { create: async ({ data }: any) => assignees.push(data), createMany: async ({ data }: any) => { assignees.push(...data); return { count: data.length }; } },
    user: { findMany: async () => [{ id: 'u9', email: 'kanya@gtg.co' }], findUnique: async () => ({ id: 'u9', isActive: true }) },
  };
  return { svc: new SocialAccountsService(prisma, { log: jest.fn() } as any), accounts, memberships, assignees, prisma };
}

describe('the account records', () => {
  it('only a manager creates them; a manual account is connection_type manual with no token', async () => {
    const { svc, accounts } = setup();
    await expect(svc.create(mkt, { accountType: 'facebook_profile', displayName: 'Nok' })).rejects.toThrow(/manager/);
    await svc.create(mgr, { accountType: 'facebook_profile', displayName: 'Nok', handle: 'nok' });
    expect(accounts[0]).toMatchObject({ connectionType: 'manual', accountType: 'facebook_profile', platform: 'facebook', status: 'active' });
    expect(accounts[0].accountRef).toMatch(/^manual:[0-9a-f]{18}$/);
    expect(accounts[0].tokenCipher).toBeUndefined();
    await expect(svc.create(mgr, { accountType: 'facebook_profile', displayName: 'Nok again', handle: 'NOK' })).rejects.toThrow(/Already registered as Nok/);
  });

  it('a CSV import shows what it would do and changes nothing, then creates on commit', async () => {
    const { svc, accounts, memberships, assignees } = setup();
    const csv = 'type,name,handle,groups,assignee\nfacebook,Nok,nok,Harmonia,kanya@gtg.co\ninstagram,Bee,bee,Nowhere,\nfacebook,Nok twin,nok,,\ntiktok,Tik,tik,,\n';
    const dry = await svc.importCsv(mgr, { csv });
    expect(dry).toMatchObject({ committed: false, rows: 4, wouldCreate: 1, skipped: 3 });
    expect(dry.results.map((r) => r.reason ?? r.outcome)).toEqual(['create', 'No group named Nowhere - create it first', 'Listed twice in this file', expect.stringMatching(/Facebook personal profile or Instagram/)]);
    expect(accounts).toHaveLength(0);
    const done = await svc.importCsv(mgr, { csv, commit: true });
    expect(done).toMatchObject({ committed: true, created: 1 });
    expect(memberships).toEqual([{ groupId: 'g1', accountId: 'a1' }]);
    expect(assignees).toEqual([{ accountId: 'a1', userId: 'u9' }]);
  });

  it('bulk: add to a group and switch off, at most the accounts that exist', async () => {
    const { svc, accounts, memberships } = setup();
    await svc.create(mgr, { accountType: 'facebook_profile', displayName: 'A', handle: 'a' });
    await svc.create(mgr, { accountType: 'instagram_personal', displayName: 'B', handle: 'b' });
    expect(await svc.bulk(mgr, { ids: ['a1', 'a2', 'zz'], action: 'add_group', groupId: 'g1' })).toMatchObject({ accounts: 2, changed: 2, notFound: 1 });
    expect(memberships).toHaveLength(2);
    await svc.bulk(mgr, { ids: ['a1'], action: 'deactivate' });
    expect(accounts[0]).toMatchObject({ status: 'inactive' });
    expect(accounts[0].deactivatedAt).toBeInstanceOf(Date);
    await expect(svc.bulk(mkt, { ids: ['a1'], action: 'activate' })).rejects.toThrow(/manager/);
  });

  it('removing keeps the row (history stays readable)', async () => {
    const { svc, accounts } = setup();
    await svc.create(mgr, { accountType: 'facebook_profile', displayName: 'A' });
    await svc.remove(mgr, 'a1');
    expect(accounts[0].deletedAt).toBeInstanceOf(Date);
  });
});

describe('the older Social Media module never sees a manual account', () => {
  const src = (f: string) => readFileSync(join(__dirname, '..', '..', 'src', 'social', f), 'utf8');
  it('lists, counts and publishes to connection_type oauth only', () => {
    expect(src('social-account.service.ts')).toContain("const where = opts.activeOnly ? { status: 'active', connectionType: 'oauth' } : { connectionType: 'oauth' };");
    expect(src('social-account.service.ts')).toContain("where: { connectionType: 'oauth' }, _count: true");
    expect(src('social-post.service.ts')).toContain("where: { id: { in: ids }, connectionType: 'oauth' }");
  });
  it('the Social Center is Marketing and managers only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, SocialCenterController)).toEqual(['admin', 'super_admin', 'manager', 'marketing']);
  });
});
