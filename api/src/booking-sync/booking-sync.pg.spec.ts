import 'reflect-metadata';
import * as argon2 from 'argon2';
import { createSign, generateKeyPairSync, randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { MATERIALS_REQUISITION_DOWN, MATERIALS_REQUISITION_UP } from '../prisma/materials-requisition.migration';
import { BookingSsoService } from './booking-sso.service';
import { BookingSyncService } from './booking-sync.service';
import { SSO_AUDIENCE, SSO_ISSUER } from './booking-sso.rules';

/**
 * The sync and the sign-in exchange against a REAL PostgreSQL — the SQL they run, which no other test
 * in this project executes.
 *
 * Skipped unless MATERIALS_PG_URL points at a THROWAWAY database that already holds the current schema
 * (`prisma db push` on an empty one). It rebuilds the P1 tables and deletes its own fixture rows.
 *
 *   MATERIALS_PG_URL=postgresql://postgres@127.0.0.1:54329/agency_p2 npx jest booking-sync.pg
 */
const url = process.env.MATERIALS_PG_URL;
const d = url ? describe : describe.skip;
if (url) process.env.DATABASE_URL = url;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PrismaService } = url ? require('../prisma/prisma.service') : ({} as { PrismaService: new () => any });

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
function ticket(sub: string, agc: string, over: Record<string, unknown> = {}) {
  const iat = Math.floor(Date.now() / 1000);
  const claims = { iss: SSO_ISSUER, aud: SSO_AUDIENCE, sub, agc, jti: randomBytes(16).toString('base64url'), iat, exp: iat + 60, ...over };
  const input = `${b64(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: 'booking-1' }))}.${b64(JSON.stringify(claims))}`;
  return { token: `${input}.${b64(createSign('SHA256').update(input).sign({ key: PRIV, dsaEncoding: 'ieee-p1363' }))}`, claims };
}

d('Booking sync and sign-in on PostgreSQL', () => {
  const db = url ? new PrismaService() : (null as any);
  const exec = (sql: string) => db.$executeRawUnsafe(sql);
  const rows = <T = Record<string, unknown>>(sql: string): Promise<T[]> => db.$queryRawUnsafe(sql);
  const config = new ConfigService({ BOOKING_SYNC_API_KEY: 'bk_live_test', BOOKING_API_URL: 'https://booking.test' });
  const sync = new BookingSyncService(db, config);

  /** What Booking would answer, page by page. */
  const booking = (users: unknown[], pages = 1, failSecond = false) => {
    jest.spyOn(global, 'fetch').mockImplementation((async (input: unknown) => {
      const u = new URL(String(input));
      const page = Number(u.searchParams.get('page') ?? 1);
      if (failSecond && page === 2) return { ok: false, status: 502, json: async () => ({}) } as Response;
      const per = Math.ceil(users.length / pages) || 1;
      return { ok: true, status: 200, json: async () => ({ ok: true, page, pages, total: users.length, data: users.slice((page - 1) * per, page * per) }) } as Response;
    }) as typeof fetch);
  };
  const bu = (userId: string, agencyCode: string, name = `Name ${userId}`) => ({ userId, name, agencyCode, active: true, updatedAt: '2026-12-10T00:00:00Z', projects: [] });
  const account = async (bookingUserId: string) => (await rows<Record<string, any>>(`SELECT id, email, name, role::text AS role, active_role::text AS active_role, is_active, agency_id, booking_user_id, password_hash FROM users WHERE booking_user_id = '${bookingUserId}'`))[0];

  const FIX_USERS = ['staff1', 'old1', 'gone1'];
  const clean = async () => {
    await exec(`DELETE FROM audit_logs WHERE user_id IN (SELECT id FROM users WHERE booking_user_id IS NOT NULL OR id IN (${FIX_USERS.map((u) => `'${u}'`).join(',')}))`);
    await exec(`DELETE FROM users WHERE booking_user_id IS NOT NULL OR id IN (${FIX_USERS.map((u) => `'${u}'`).join(',')})`);
    await exec(`DELETE FROM agencies WHERE id IN ('ag1','ag2')`);
    await exec(`DELETE FROM booking_sync_runs`);
    await exec(`DELETE FROM booking_sso_jti`);
    await exec(`DELETE FROM booking_user_projects`);
  };

  beforeAll(async () => {
    for (const s of MATERIALS_REQUISITION_DOWN) await exec(s.sql);
    for (const s of MATERIALS_REQUISITION_UP) await exec(s.sql);
    await clean();
    await exec(`INSERT INTO agencies (id, code, name, updated_at) VALUES ('ag1','AG-1','Agency One', now()), ('ag2','AG-2','Agency Two', now())`);
    await exec(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at) VALUES ('staff1','staff1@example.test','x','Staff','staff'::"UserRole",'staff'::"UserRole", now())`);
    // already linked, still correct code; will be renamed and moved
    await exec(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at, agency_id, booking_user_id) VALUES ('old1','booking+old1@agency.invalid','x','Old Name','agency_user'::"UserRole",'agency_user'::"UserRole", now(),'ag1','old1')`);
    // linked, Booking no longer lists it
    await exec(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at, agency_id, booking_user_id) VALUES ('gone1','booking+gone1@agency.invalid','x','Gone','agency_user'::"UserRole",'agency_user'::"UserRole", now(),'ag1','gone1')`);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await clean(); for (const s of MATERIALS_REQUISITION_DOWN) await exec(s.sql); await db.$disconnect(); });

  describe('sync', () => {
    it('a dry run says what it would do and writes nothing (but is recorded)', async () => {
      booking([bu('new1', 'AG-1'), bu('old1', 'AG-2', 'New Name'), bu('ghost', 'AG-404')]);
      const out = await sync.run('agency_users', { dryRun: true });
      expect(out).toMatchObject({ status: 'ok', dryRun: true, fetched: 3, created: 1, updated: 1, deactivated: 1, unmatched: 1 });
      expect(await account('new1')).toBeUndefined();
      expect((await account('old1')).name).toBe('Old Name');
      expect((await account('gone1')).is_active).toBe(true);
      const run = (await rows<Record<string, any>>(`SELECT kind, status, finished_at, detail FROM booking_sync_runs ORDER BY started_at DESC LIMIT 1`))[0];
      expect(run).toMatchObject({ kind: 'agency_users', status: 'ok' });
      expect(run.finished_at).not.toBeNull();
      expect(run.detail.dryRun).toBe(true);
    });

    it('a real run creates, renames and moves, deactivates what Booking dropped, and reports what matches nothing', async () => {
      booking([bu('new1', 'AG-1'), bu('old1', 'AG-2', 'New Name'), bu('ghost', 'AG-404')]);
      const out = await sync.run('agency_users');
      expect(out).toMatchObject({ status: 'ok', dryRun: false, created: 1, updated: 1, deactivated: 1, unmatched: 1 });

      const created = await account('new1');
      expect(created).toMatchObject({ role: 'agency_user', active_role: 'agency_user', is_active: true, agency_id: 'ag1', email: 'booking+new1@agency.invalid', name: 'Name new1' });
      // the password is one nobody knows: not a guessable value
      expect(created.password_hash.startsWith('$argon2')).toBe(true);
      expect(await argon2.verify(created.password_hash, 'password')).toBe(false);
      expect(await argon2.verify(created.password_hash, '')).toBe(false);

      expect(await account('old1')).toMatchObject({ name: 'New Name', agency_id: 'ag2', is_active: true });
      expect((await account('gone1')).is_active).toBe(false);
      expect(await account('ghost')).toBeUndefined(); // an agency that does not exist is never made up

      // staff are not ours
      const staff = (await rows<Record<string, any>>(`SELECT name, role::text AS role, is_active, booking_user_id, agency_id FROM users WHERE id = 'staff1'`))[0];
      expect(staff).toEqual({ name: 'Staff', role: 'staff', is_active: true, booking_user_id: null, agency_id: null });
      expect(await rows(`SELECT 1 FROM agencies WHERE code NOT IN ('AG-1','AG-2')`)).toHaveLength(0);
    });

    it('running again changes nothing', async () => {
      booking([bu('new1', 'AG-1'), bu('old1', 'AG-2', 'New Name'), bu('ghost', 'AG-404')]);
      const before = await rows(`SELECT id, name, is_active, agency_id, updated_at FROM users WHERE booking_user_id IS NOT NULL ORDER BY id`);
      const out = await sync.run('agency_users');
      expect(out).toMatchObject({ status: 'ok', created: 0, updated: 0, deactivated: 0 });
      expect(await rows(`SELECT id, name, is_active, agency_id, updated_at FROM users WHERE booking_user_id IS NOT NULL ORDER BY id`)).toEqual(before);
    });

    it('does not turn a switched-off account back on, and deactivates nobody when Booking answers with an empty list', async () => {
      booking([bu('gone1', 'AG-1')]);
      expect(await sync.run('agency_users')).toMatchObject({ status: 'ok', created: 0, updated: 0 });
      expect((await account('gone1')).is_active).toBe(false); // still off

      // the list above named only gone1, so the rest were rightly deactivated; switch two back on by hand
      await exec(`UPDATE users SET is_active = true WHERE booking_user_id IN ('old1','new1')`);
      const activeBefore = (await rows<{ n: string }>(`SELECT count(*)::text AS n FROM users WHERE booking_user_id IS NOT NULL AND is_active`))[0].n;
      booking([]);
      const out = await sync.run('agency_users');
      expect(out).toMatchObject({ status: 'ok', deactivated: 0 });
      expect((out.detail as any).deactivationSkipped).toMatch(/outage/);
      expect((await rows<{ n: string }>(`SELECT count(*)::text AS n FROM users WHERE booking_user_id IS NOT NULL AND is_active`))[0].n).toBe(activeBefore);
    });

    it('a read that fails halfway is a failed run and changes nothing', async () => {
      booking([bu('x1', 'AG-1'), bu('x2', 'AG-1'), bu('new1', 'AG-1')], 2, true);
      const before = await rows(`SELECT id, is_active FROM users ORDER BY id`);
      const out = await sync.run('agency_users');
      expect(out.status).toBe('failed');
      expect(out.error).toMatch(/502/);
      expect(await rows(`SELECT id, is_active FROM users ORDER BY id`)).toEqual(before);
      const run = (await rows<Record<string, any>>(`SELECT status, error FROM booking_sync_runs ORDER BY started_at DESC LIMIT 1`))[0];
      expect(run.status).toBe('failed');
    });

    it('stores the projects each account may work in, replaces the set on the next run, and ends access with the account', async () => {
      await exec(`DELETE FROM booking_user_projects`);
      await exec(`INSERT INTO projects (id, name, updated_at) VALUES ('prj-loveit','Project LOVEIT', now()) ON CONFLICT DO NOTHING`);
      const withProjects = (userId: string, projects: unknown[]) => ({ ...bu(userId, 'AG-1'), projects });
      const P = (key: string, code: string | null) => ({ key, code, name: `Project ${key}`, status: 'active' });
      const stored = () => rows<Record<string, any>>(`SELECT booking_user_id, project_key, project_code, project_id FROM booking_user_projects ORDER BY booking_user_id, project_key`);

      booking([withProjects('new1', [P('loveit', 'LOVEIT'), P('marina', null)])]);
      await sync.run('agency_users');
      // nothing is linked to a project here yet, so no project_id — never guessed from the name
      expect(await stored()).toEqual([
        { booking_user_id: 'new1', project_key: 'loveit', project_code: 'LOVEIT', project_id: null },
        { booking_user_id: 'new1', project_key: 'marina', project_code: null, project_id: null },
      ]);

      // an administrator links the Booking code: the stored rows follow
      await sync.linkProject('prj-loveit', 'LOVEIT');
      expect((await stored())[0].project_id).toBe('prj-loveit');
      // a project can only carry one Booking code, and a code only one project
      await exec(`INSERT INTO projects (id, name, updated_at) VALUES ('prj-other','Other', now()) ON CONFLICT DO NOTHING`);
      await expect(sync.linkProject('prj-other', 'LOVEIT')).rejects.toThrow(/already linked/);

      // the set is replaced by what Booking says now, and the link is kept
      booking([withProjects('new1', [P('loveit', 'LOVEIT')])]);
      await sync.run('agency_users');
      expect(await stored()).toEqual([{ booking_user_id: 'new1', project_key: 'loveit', project_code: 'LOVEIT', project_id: 'prj-loveit' }]);

      // unlinking points the rows nowhere
      await sync.unlinkProject('prj-loveit');
      expect((await stored())[0].project_id).toBeNull();
      await sync.linkProject('prj-loveit', 'LOVEIT');

      // an account that leaves Booking loses its project rows with its access
      booking([withProjects('someone-else', [P('marina', null)])]);
      await sync.run('agency_users');
      expect((await stored()).filter((r) => r.booking_user_id === 'new1')).toEqual([]);

      await exec(`UPDATE projects SET booking_code = NULL WHERE id IN ('prj-loveit','prj-other')`);
      await exec(`DELETE FROM booking_user_projects`);
      await exec(`DELETE FROM projects WHERE id IN ('prj-loveit','prj-other')`);
    });

    it('reads every page', async () => {
      booking([bu('p1', 'AG-1'), bu('p2', 'AG-1'), bu('p3', 'AG-1'), bu('p4', 'AG-1')], 2);
      const out = await sync.run('agency_users');
      expect(out).toMatchObject({ status: 'ok', fetched: 4, created: 4 });
      expect(await account('p4')).toBeDefined();
    });
  });

  describe('sign-in exchange', () => {
    const prev = { ...process.env };
    const asLoaded = (ok = true) => ({ startExternalSession: jest.fn(async (u: any, _ip?: string) => ({ accessToken: 'a', refreshToken: 'r', user: u })) , ok });
    const sso = () => { const auth = asLoaded(); return { auth, svc: new BookingSsoService(db, auth as any) }; };

    beforeAll(async () => {
      process.env.AGENCY_PORTAL_ENABLED = '1';
      process.env.BOOKING_SSO_PUBLIC_KEY = PUB;
      process.env.BOOKING_SSO_KEY_ID = 'booking-1';
      // an active, linked agency account on ag1 (code AG-1) and a switched-off one
      await exec(`DELETE FROM users WHERE booking_user_id IN ('sso_ok','sso_off','sso_staff')`);
      await exec(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at, agency_id, booking_user_id) VALUES
        ('sso1','booking+sso_ok@agency.invalid','x','Sso Ok','agency_user'::"UserRole",'agency_user'::"UserRole", now(),'ag1','sso_ok'),
        ('sso2','booking+sso_off@agency.invalid','x','Sso Off','agency_user'::"UserRole",'agency_user'::"UserRole", now(),'ag1','sso_off'),
        ('sso3','booking+sso_staff@agency.invalid','x','Sso Staff','staff'::"UserRole",'staff'::"UserRole", now(),'ag1','sso_staff')`);
      await exec(`UPDATE users SET is_active = false WHERE id = 'sso2'`);
    });
    afterAll(async () => {
      await exec(`DELETE FROM users WHERE id IN ('sso1','sso2','sso3')`);
      for (const k of ['AGENCY_PORTAL_ENABLED', 'BOOKING_SSO_PUBLIC_KEY', 'BOOKING_SSO_KEY_ID']) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
    });

    it('a good ticket for a linked, active agency account starts a session', async () => {
      const { auth, svc } = sso();
      const out: any = await svc.exchange(ticket('sso_ok', 'AG-1').token, '1.2.3.4');
      expect(auth.startExternalSession).toHaveBeenCalledTimes(1);
      expect(out.user).toMatchObject({ id: 'sso1', role: 'agency_user', email: 'booking+sso_ok@agency.invalid' });
      expect(auth.startExternalSession.mock.calls[0][1]).toBe('1.2.3.4');
    });

    it('is single-use: the same ticket twice is refused the second time, everything else being equal', async () => {
      const { auth, svc } = sso();
      const t = ticket('sso_ok', 'AG-1').token;
      await svc.exchange(t);
      await expect(svc.exchange(t)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(auth.startExternalSession).toHaveBeenCalledTimes(1);
      expect(await rows(`SELECT 1 FROM booking_sso_jti`)).not.toHaveLength(0);
    });

    it('two exchanges of one ticket at the same moment: exactly one wins', async () => {
      const { auth, svc } = sso();
      const t = ticket('sso_ok', 'AG-1').token;
      const results = await Promise.allSettled([svc.exchange(t), svc.exchange(t), svc.exchange(t)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(auth.startExternalSession).toHaveBeenCalledTimes(1);
    });

    it('refuses an account that is off, is not an agency account, is unknown, or whose agency code differs — and spends the ticket anyway', async () => {
      const { auth, svc } = sso();
      for (const [sub, agc] of [['sso_off', 'AG-1'], ['sso_staff', 'AG-1'], ['nobody', 'AG-1'], ['sso_ok', 'AG-2']] as const) {
        const t = ticket(sub, agc);
        await expect(svc.exchange(t.token)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(svc.exchange(t.token)).rejects.toBeInstanceOf(UnauthorizedException); // spent
      }
      expect(auth.startExternalSession).not.toHaveBeenCalled();
    });

    it('accepts the agency code in another case (the sync does)', async () => {
      const { svc } = sso();
      await expect(svc.exchange(ticket('sso_ok', 'ag-1').token)).resolves.toBeDefined();
    });

    it('refuses a forged, expired or foreign ticket without touching the table', async () => {
      const { svc } = sso();
      const n = async () => (await rows<{ n: string }>(`SELECT count(*)::text AS n FROM booking_sso_jti`))[0].n;
      const before = await n();
      const t = ticket('sso_ok', 'AG-1').token;
      const [h, p, s] = t.split('.');
      const forged = `${h}.${b64(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), sub: 'sso_staff' }))}.${s}`;
      await expect(svc.exchange(forged)).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(svc.exchange(ticket('sso_ok', 'AG-1', { iat: 1, exp: 61 }).token)).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(svc.exchange('not a ticket')).rejects.toBeInstanceOf(UnauthorizedException);
      expect(await n()).toBe(before);
    });

    it('does not exist while the switch is off', async () => {
      process.env.AGENCY_PORTAL_ENABLED = '0';
      const { auth, svc } = sso();
      await expect(svc.exchange(ticket('sso_ok', 'AG-1').token)).rejects.toBeInstanceOf(NotFoundException);
      expect(auth.startExternalSession).not.toHaveBeenCalled();
      process.env.AGENCY_PORTAL_ENABLED = '1';
    });

    it('refuses when two accounts are linked to the same Booking account (no guessing which)', async () => {
      await exec(`DROP INDEX IF EXISTS users_booking_user_id_key`);
      await exec(`INSERT INTO users (id, email, password_hash, name, role, active_role, updated_at, agency_id, booking_user_id) VALUES ('sso9','booking+dup@agency.invalid','x','Dup','agency_user'::"UserRole",'agency_user'::"UserRole", now(),'ag1','SSO_OK')`);
      try {
        const { auth, svc } = sso();
        await expect(svc.exchange(ticket('sso_ok', 'AG-1').token)).rejects.toBeInstanceOf(ForbiddenException);
        expect(auth.startExternalSession).not.toHaveBeenCalled();
      } finally {
        await exec(`DELETE FROM users WHERE id = 'sso9'`);
        await exec(`CREATE UNIQUE INDEX IF NOT EXISTS "users_booking_user_id_key" ON "users"("booking_user_id")`);
      }
    });
  });
});
