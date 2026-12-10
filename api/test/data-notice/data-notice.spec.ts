import 'reflect-metadata';
import { request as httpRequest } from 'http';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { RolesGuard } from '../../src/auth/guards';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DataNoticeController } from '../../src/data-notice/data-notice.controller';
import { DataNoticeService } from '../../src/data-notice/data-notice.service';
import {
  actorId, cleanIp, cleanUserAgent, noticeDay, statusOf,
} from '../../src/data-notice/data-notice.rules';

/**
 * The daily data-property warning (owner, 2026-12-10).
 *
 * Every account must accept a warning that the data belongs to the company once per calendar day,
 * the day being Asia/Bangkok's and decided by the server. Each acceptance is kept: who, which day,
 * when, and from which address.
 *
 * What is held here, each in its own block because each can break on its own:
 *   1. the day boundary is Bangkok midnight (17:00 UTC), not UTC's and not the browser's;
 *   2. one acceptance per person per day: repeats keep the first, the next day asks again;
 *   3. each account is its own: one person's acceptance is nobody else's;
 *   4. the address is captured from the request as the login audit captures it;
 *   5. "view as" records the administrator at the keyboard, not the account on screen;
 *   6. a read-only account can make this one write, and still no other.
 */

type Row = {
  userId: string; noticeDate: Date; acceptedAt: Date;
  ipAddress: string | null; userAgent: string | null; noticeVersion: string | null; viewedAsUserId: string | null;
};

/** The two calls the service makes, with the table's unique key on (user_id, notice_date). */
function fakePrisma() {
  const rows: Row[] = [];
  const same = (r: Row, userId: string, noticeDate: Date) => r.userId === userId && r.noticeDate.getTime() === noticeDate.getTime();
  return {
    rows,
    dataNoticeAcceptance: {
      findUnique: async ({ where }: { where: { userId_noticeDate: { userId: string; noticeDate: Date } } }) => {
        const { userId, noticeDate } = where.userId_noticeDate;
        const r = rows.find((x) => same(x, userId, noticeDate));
        return r ? { acceptedAt: r.acceptedAt } : null;
      },
      createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const d of data) {
          if (rows.some((x) => same(x, d.userId, d.noticeDate))) {
            if (!skipDuplicates) throw new Error('Unique constraint failed on (user_id, notice_date)');
            continue;
          }
          rows.push({ ...d });
          count += 1;
        }
        return { count };
      },
    },
  };
}

const setup = () => {
  const prisma = fakePrisma();
  return { prisma, svc: new DataNoticeService(prisma as unknown as PrismaService) };
};

const alice = { id: 'u-alice', isImpersonated: false };
const bob = { id: 'u-bob', isImpersonated: false };

// Instants, written in UTC; Bangkok is UTC+7.
const BKK_0800_DEC10 = new Date('2026-12-10T01:00:00.000Z');
const BKK_2359_DEC10 = new Date('2026-12-10T16:59:59.000Z');
const BKK_0000_DEC11 = new Date('2026-12-10T17:00:00.000Z');
const BKK_0659_DEC11 = new Date('2026-12-10T23:59:00.000Z'); // still Dec 10 in UTC

describe('1. the day is Asia/Bangkok\'s, decided by the server', () => {
  it('23:59:59 in Bangkok is still that day, with one second left of it', () => {
    const d = noticeDay(BKK_2359_DEC10);
    expect(d.date).toBe('2026-12-10');
    expect(d.msUntilNextDay).toBe(1000);
  });

  it('Bangkok midnight (17:00 UTC) is the next day, with a whole day ahead', () => {
    const d = noticeDay(BKK_0000_DEC11);
    expect(d.date).toBe('2026-12-11');
    expect(d.msUntilNextDay).toBe(86_400_000);
  });

  it('early morning in Bangkok is Bangkok\'s date even while UTC is still on the day before', () => {
    expect(noticeDay(BKK_0659_DEC11).date).toBe('2026-12-11');
    expect(BKK_0659_DEC11.toISOString().slice(0, 10)).toBe('2026-12-10');
  });

  it('the DATE column gets UTC midnight of the Bangkok date', () => {
    expect(noticeDay(BKK_0659_DEC11).dateKey.toISOString()).toBe('2026-12-11T00:00:00.000Z');
  });

  it('an acceptance at 23:59 does not carry over past Bangkok midnight', async () => {
    const { svc } = setup();
    await svc.accept(alice, {}, BKK_2359_DEC10);
    expect((await svc.today(alice, BKK_2359_DEC10)).accepted).toBe(true);
    const next = await svc.today(alice, BKK_0000_DEC11);
    expect(next).toMatchObject({ date: '2026-12-11', accepted: false, acceptedAt: null });
  });

  it('an acceptance just after Bangkok midnight counts for the new day, though UTC is on the old one', async () => {
    const { svc, prisma } = setup();
    await svc.accept(alice, {}, BKK_0659_DEC11);
    expect(prisma.rows[0].noticeDate.toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect((await svc.today(alice, BKK_0000_DEC11)).accepted).toBe(true);
    expect((await svc.today(alice, BKK_2359_DEC10)).accepted).toBe(false);
  });
});

describe('2. once per person per day', () => {
  it('not accepted yet: the warning is due, and the answer says when to ask again', async () => {
    const { svc } = setup();
    expect(await svc.today(alice, BKK_0800_DEC10)).toEqual({
      date: '2026-12-10', accepted: false, acceptedAt: null, msUntilNextDay: 16 * 3_600_000,
    });
  });

  it('accepting records it, and the rest of that day says accepted: refreshes and new logins alike', async () => {
    const { svc } = setup();
    const res = await svc.accept(alice, { ip: '203.0.113.9' }, BKK_0800_DEC10);
    expect(res).toMatchObject({ date: '2026-12-10', accepted: true, acceptedAt: BKK_0800_DEC10.toISOString() });
    // A later page load or a fresh login the same day asks the same question and gets the same answer.
    for (const later of [new Date('2026-12-10T05:00:00Z'), new Date('2026-12-10T12:30:00Z'), BKK_2359_DEC10]) {
      expect(await svc.today(alice, later)).toMatchObject({ accepted: true, acceptedAt: BKK_0800_DEC10.toISOString() });
    }
  });

  it('a second press the same day keeps the FIRST record and adds no row', async () => {
    const { svc, prisma } = setup();
    await svc.accept(alice, { ip: '203.0.113.9' }, BKK_0800_DEC10);
    const again = await svc.accept(alice, { ip: '198.51.100.4' }, new Date('2026-12-10T09:00:00Z'));
    expect(prisma.rows).toHaveLength(1);
    expect(prisma.rows[0].ipAddress).toBe('203.0.113.9');
    expect(again.acceptedAt).toBe(BKK_0800_DEC10.toISOString());
  });

  it('the next day asks again, and that day\'s acceptance is a row of its own', async () => {
    const { svc, prisma } = setup();
    await svc.accept(alice, {}, BKK_0800_DEC10);
    expect((await svc.today(alice, BKK_0000_DEC11)).accepted).toBe(false);
    await svc.accept(alice, {}, BKK_0000_DEC11);
    expect(prisma.rows.map((r) => r.noticeDate.toISOString().slice(0, 10))).toEqual(['2026-12-10', '2026-12-11']);
  });

  it('two presses at once (two tabs, a double tap) do not fail: the insert skips a duplicate', async () => {
    const { prisma } = setup();
    const spy = jest.spyOn(prisma.dataNoticeAcceptance, 'createMany');
    const svc = new DataNoticeService(prisma as unknown as PrismaService);
    await Promise.all([svc.accept(alice, {}, BKK_0800_DEC10), svc.accept(alice, {}, BKK_0800_DEC10)]);
    expect(spy.mock.calls.every(([arg]) => arg.skipDuplicates === true)).toBe(true);
    expect(prisma.rows).toHaveLength(1);
  });
});

describe('3. each account is its own', () => {
  it('Alice accepting says nothing about Bob', async () => {
    const { svc } = setup();
    await svc.accept(alice, {}, BKK_0800_DEC10);
    expect((await svc.today(alice, BKK_0800_DEC10)).accepted).toBe(true);
    expect((await svc.today(bob, BKK_0800_DEC10)).accepted).toBe(false);
  });

  it('two people on one day are two rows, each with their own time and address', async () => {
    const { svc, prisma } = setup();
    await svc.accept(alice, { ip: '203.0.113.9' }, BKK_0800_DEC10);
    await svc.accept(bob, { ip: '198.51.100.4' }, new Date('2026-12-10T02:00:00Z'));
    expect(prisma.rows.map((r) => [r.userId, r.ipAddress])).toEqual([['u-alice', '203.0.113.9'], ['u-bob', '198.51.100.4']]);
    expect((await svc.today(bob, BKK_0800_DEC10)).acceptedAt).toBe('2026-12-10T02:00:00.000Z');
  });
});

describe('4. the address, the device and the wording are kept', () => {
  it('stores the request address, the browser and the version shown', async () => {
    const { svc, prisma } = setup();
    await svc.accept(alice, { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 (iPhone)', version: 'data-property-v1' }, BKK_0800_DEC10);
    expect(prisma.rows[0]).toMatchObject({
      userId: 'u-alice', ipAddress: '203.0.113.9', userAgent: 'Mozilla/5.0 (iPhone)', noticeVersion: 'data-property-v1',
      acceptedAt: BKK_0800_DEC10, viewedAsUserId: null,
    });
  });

  it('an unknown address is stored as unknown, not as an empty string', async () => {
    const { svc, prisma } = setup();
    await svc.accept(alice, { ip: undefined }, BKK_0800_DEC10);
    expect(prisma.rows[0].ipAddress).toBeNull();
  });

  it('cleanIp: IPv4-mapped IPv6 becomes plain IPv4; IPv6 is kept; junk is not an address', () => {
    expect(cleanIp('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(cleanIp('2001:db8::1')).toBe('2001:db8::1');
    expect(cleanIp('  203.0.113.9 ')).toBe('203.0.113.9');
    expect(cleanIp('')).toBeNull();
    expect(cleanIp(null)).toBeNull();
    expect(cleanIp('x'.repeat(46))).toBeNull();
  });

  it('cleanUserAgent: cut to 300 characters, empty is unknown', () => {
    expect(cleanUserAgent('a'.repeat(500))).toHaveLength(300);
    expect(cleanUserAgent('')).toBeNull();
    expect(cleanUserAgent(undefined)).toBeNull();
  });

  describe('through a real HTTP request, as production receives it behind one proxy', () => {
    let app: INestApplication;
    let prisma: ReturnType<typeof fakePrisma>;
    let currentUser: Record<string, unknown> = { ...alice, role: 'sales' };

    beforeAll(async () => {
      prisma = fakePrisma();
      @Module({
        controllers: [DataNoticeController],
        providers: [DataNoticeService, { provide: PrismaService, useValue: prisma }],
      })
      class NoticeTestModule {}
      app = await NestFactory.create(NoticeTestModule, { logger: false });
      // As main.ts sets it: one proxy in front (Cloud Run's front end).
      app.getHttpAdapter().getInstance().set('trust proxy', 1);
      app.use((req: { user?: unknown }, _res: unknown, next: () => void) => { req.user = currentUser; next(); });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
      await app.listen(0, '127.0.0.1');
    });

    afterAll(async () => { await app?.close(); });

    const call = (method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: unknown) =>
      new Promise<{ status: number; json: any }>((resolve, reject) => {
        const { port } = app.getHttpServer().address() as { port: number };
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = httpRequest({
          host: '127.0.0.1', port, method, path: `/data-notice/${path}`,
          headers: { ...headers, ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) },
        }, (res) => {
          let text = '';
          res.on('data', (c) => { text += c; });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }));
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
      });

    it('records the address the proxy saw, not one the client wrote in front of it', async () => {
      currentUser = { ...alice, role: 'sales' };
      const res = await call('POST', 'accept', {
        'x-forwarded-for': '10.9.9.9, 203.0.113.77', // the client's own claim, then what the proxy appended
        'user-agent': 'Mozilla/5.0 (Linux; Android 14)',
      }, { version: 'data-property-v1' });
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ accepted: true });
      const row = prisma.rows.find((r) => r.userId === 'u-alice');
      expect(row).toMatchObject({ ipAddress: '203.0.113.77', userAgent: 'Mozilla/5.0 (Linux; Android 14)', noticeVersion: 'data-property-v1' });
    });

    it('GET today answers for the signed-in account', async () => {
      currentUser = { ...alice, role: 'sales' };
      expect((await call('GET', 'today', {})).json).toMatchObject({ accepted: true });
      currentUser = { ...bob, role: 'sales' };
      expect((await call('GET', 'today', {})).json).toMatchObject({ accepted: false, acceptedAt: null });
    });

    it('accepts with no body at all, and refuses a field it does not know', async () => {
      currentUser = { id: 'u-carol', isImpersonated: false, role: 'sales' };
      expect((await call('POST', 'accept', {})).status).toBe(200);
      expect((await call('POST', 'accept', {}, { version: 'v', admin: true })).status).toBe(400);
    });
  });
});

describe('5. "view as" records the administrator at the keyboard', () => {
  const viewingBob = { id: 'u-bob', isImpersonated: true, impersonatorId: 'u-admin' };

  it('the acceptance is the administrator\'s, with the account on screen noted beside it', async () => {
    const { svc, prisma } = setup();
    await svc.accept(viewingBob, { ip: '203.0.113.1' }, BKK_0800_DEC10);
    expect(prisma.rows[0]).toMatchObject({ userId: 'u-admin', viewedAsUserId: 'u-bob' });
  });

  it('Bob himself has still not accepted anything', async () => {
    const { svc } = setup();
    await svc.accept(viewingBob, {}, BKK_0800_DEC10);
    expect((await svc.today(bob, BKK_0800_DEC10)).accepted).toBe(false);
  });

  it('an administrator who accepted today is not asked again for "view as"', async () => {
    const { svc } = setup();
    await svc.accept({ id: 'u-admin', isImpersonated: false }, {}, BKK_0800_DEC10);
    expect((await svc.today(viewingBob, BKK_0800_DEC10)).accepted).toBe(true);
  });

  it('actorId: the account itself unless impersonated with an impersonator', () => {
    expect(actorId({ id: 'a' })).toBe('a');
    expect(actorId({ id: 'a', isImpersonated: false, impersonatorId: 'x' })).toBe('a');
    expect(actorId({ id: 'a', isImpersonated: true, impersonatorId: 'x' })).toBe('x');
    expect(actorId({ id: 'a', isImpersonated: true })).toBe('a');
  });
});

describe('6. a read-only account can accept, and can still write nothing else', () => {
  const ctx = (handler: unknown, cls: unknown, method: string, role: string) => ({
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ method, originalUrl: '/api/data-notice/accept', user: { role } }) }),
  }) as never;
  const guard = new RolesGuard(new Reflector());

  it('POST /data-notice/accept passes for read_only', () => {
    expect(guard.canActivate(ctx(DataNoticeController.prototype.accept, DataNoticeController, 'POST', 'read_only'))).toBe(true);
  });

  it('any other write is still refused for read_only', () => {
    class Other { write() { return 1; } }
    expect(() => guard.canActivate(ctx(Other.prototype.write, Other, 'POST', 'read_only'))).toThrow(ForbiddenException);
    // and the GET on the same controller, which needs no exception, passes as before
    expect(guard.canActivate(ctx(DataNoticeController.prototype.today, DataNoticeController, 'GET', 'read_only'))).toBe(true);
  });

  it('the exception is on the accept route only, not on the class', () => {
    const src = readFileSync(join(__dirname, '../../src/data-notice/data-notice.controller.ts'), 'utf8');
    expect(src.match(/@AllowReadOnly\(\)/g)).toHaveLength(1);
    expect(src).toMatch(/@AllowReadOnly\(\)\s+accept\(/);
  });
});

describe('the answer\'s shape is what the web reads', () => {
  it('statusOf', () => {
    const day = { date: '2026-12-10', msUntilNextDay: 5 };
    expect(statusOf(day, null)).toEqual({ date: '2026-12-10', accepted: false, acceptedAt: null, msUntilNextDay: 5 });
    expect(statusOf(day, { acceptedAt: BKK_0800_DEC10 })).toEqual({
      date: '2026-12-10', accepted: true, acceptedAt: '2026-12-10T01:00:00.000Z', msUntilNextDay: 5,
    });
  });
});

describe('the table is created at startup, like every other table', () => {
  const svc = readFileSync(join(__dirname, '../../src/prisma/prisma.service.ts'), 'utf8');
  const schema = readFileSync(join(__dirname, '../../prisma/schema.prisma'), 'utf8');

  it('the boot creates the table and the unique key the once-a-day rule relies on', () => {
    expect(svc).toMatch(/CREATE TABLE IF NOT EXISTS "data_notice_acceptances"/);
    expect(svc).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "data_notice_acceptances_user_id_notice_date_key" ON "data_notice_acceptances"\("user_id","notice_date"\)/);
    expect(svc).toMatch(/await this\.ensureDataNoticeAcceptances\(\);/);
  });

  it('the model maps the same table, with the same unique key', () => {
    const model = /model DataNoticeAcceptance \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? '';
    expect(model).toMatch(/@@map\("data_notice_acceptances"\)/);
    expect(model).toMatch(/@@unique\(\[userId, noticeDate\]\)/);
    expect(model).toMatch(/noticeDate\s+DateTime\s+@map\("notice_date"\) @db\.Date/);
  });
});
