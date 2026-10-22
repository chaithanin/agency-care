import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { JwtStrategy } from '../../src/auth/jwt.strategy';

/**
 * `employeeId` was declared on the request user and never put there (2026-10-10).
 *
 * Reported as "Taisa can't make the report": a salesperson on her own completed visit, with
 * "This is not your plan" under the files panel. The page had opened and only the panel refused —
 * and since #93 both ask the SAME rule, so they could only disagree about the actor.
 *
 *   visit.service.visitActor   user.employeeId, ELSE a lookup by userId
 *   attachments.actorOf        user.employeeId
 *
 * `JwtStrategy.validate()` never returned `employeeId`, so it was `undefined` on every request for
 * every user. The page's fallback hit the database; the panel had none, so `ownsPlan` and
 * `attendedPlan` were false for everybody. Production logs: 20 different plans refused in three
 * hours, each from its own page — not one user and not one plan.
 *
 * The field is read in more than twenty places, so this is fixed where the lie starts.
 */

const cfg = { get: (_k: string, d?: string) => d ?? 'secret' } as never;

function make(employee: { id: string } | null, onFind?: () => never) {
  const calls = { n: 0 };
  const prisma = {
    employee: {
      findFirst: async () => { calls.n += 1; if (onFind) onFind(); return employee; },
    },
    // The strategy reads the current role here too (2026-10-22) — a token carries the role the
    // account had when it was issued, so a promotion reached nobody already signed in.
    user: {
      findUnique: async () => ({ role: 'sales', activeRole: 'sales', additionalRoles: [] }),
    },
  } as never;
  return { strategy: new JwtStrategy(cfg, prisma), calls };
}

const payload = {
  sub: 'u-taisa', email: 't@x.com', name: 'Taisa',
  role: 'sales', activeRole: 'sales', additionalRoles: [],
} as never;

describe('the field is populated', () => {
  it('validate() returns the employee id from the database', async () => {
    const { strategy } = make({ id: 'e-taisa' });
    const user = await strategy.validate(payload);
    expect(user.employeeId).toBe('e-taisa');
  });

  it('a user with no employee record gets undefined, as before', async () => {
    const { strategy } = make(null);
    const user = await strategy.validate(payload);
    expect(user.employeeId).toBeUndefined();
  });

  it('everything else validate() returned is unchanged', async () => {
    const { strategy } = make({ id: 'e1' });
    const user = await strategy.validate(payload);
    expect(user).toMatchObject({
      id: 'u-taisa', email: 't@x.com', name: 'Taisa',
      role: 'sales', activeRole: 'sales', additionalRoles: [], isImpersonated: false,
    });
  });

  it('activeRole still falls back to the permanent role', async () => {
    const { strategy } = make({ id: 'e1' });
    const user = await strategy.validate({ ...(payload as object), activeRole: undefined } as never);
    expect(user.activeRole).toBe('sales');
  });

  it('impersonation looks up the IMPERSONATED user, not the impersonator', async () => {
    // `sub` is the person being acted as, which is whose records should be reachable.
    const seen: string[] = [];
    const prisma = {
      employee: { findFirst: async (q: { where: { userId: string } }) => { seen.push(q.where.userId); return { id: 'e-them' }; } },
    } as never;
    const strategy = new JwtStrategy(cfg, prisma);
    await strategy.validate({ ...(payload as object), sub: 'u-them', isImpersonated: true, impersonatorId: 'u-admin' } as never);
    expect(seen).toEqual(['u-them']);
  });
});

describe('the cache keeps it off the hot path', () => {
  it('two requests for the same user make one query', async () => {
    // One instance against an f1-micro with a one-connection pool: a query on every authenticated
    // request is a real cost, one per user per minute is not.
    const { strategy, calls } = make({ id: 'e1' });
    await strategy.validate(payload);
    await strategy.validate(payload);
    expect(calls.n).toBe(1);
  });

  it('different users are cached separately', async () => {
    const { strategy, calls } = make({ id: 'e1' });
    await strategy.validate(payload);
    await strategy.validate({ ...(payload as object), sub: 'u-other' } as never);
    expect(calls.n).toBe(2);
  });

  it('"this user has no employee" is cached too, not re-queried every request', async () => {
    const { strategy, calls } = make(null);
    await strategy.validate(payload);
    await strategy.validate(payload);
    expect(calls.n).toBe(1);
  });

  it('it is re-read after the TTL, so a newly linked employee appears', async () => {
    const { strategy, calls } = make({ id: 'e1' });
    // renamed when the current ROLE started being read through the same lookup (2026-10-22)
    const inner = strategy as unknown as { identityFor: (u: string, now?: number) => Promise<unknown> };
    await inner.identityFor('u-taisa', 0);
    await inner.identityFor('u-taisa', 59_000);
    expect(calls.n).toBe(1);
    await inner.identityFor('u-taisa', 61_000);
    expect(calls.n).toBe(2);
  });
});

describe('it can only improve on what was there', () => {
  it('a database failure returns undefined instead of refusing to authenticate', async () => {
    // undefined is exactly what the field held before, so the worst case is today's behaviour —
    // never an outage, which is what throwing here would cause.
    const { strategy } = make(null, () => { throw new Error('connection pool exhausted'); });
    await expect(strategy.validate(payload)).resolves.toMatchObject({ id: 'u-taisa', employeeId: undefined });
  });

  it('a failure is NOT cached — the next request tries again', async () => {
    // Caching a timeout would tell that user "no employee" for a whole minute.
    let fail = true;
    const calls = { n: 0 };
    const prisma = {
      employee: {
        findFirst: async () => {
          calls.n += 1;
          if (fail) throw new Error('boom');
          return { id: 'e1' };
        },
      },
    } as never;
    const strategy = new JwtStrategy(cfg, prisma);
    expect((await strategy.validate(payload)).employeeId).toBeUndefined();
    fail = false;
    expect((await strategy.validate(payload)).employeeId).toBe('e1');
    expect(calls.n).toBe(2);
  });
});

describe('the two sides can no longer disagree about the actor', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('validate() actually carries the field — this is the regression guard', () => {
    const src = SRC('auth', 'jwt.strategy.ts');
    const validate = /async validate\(payload: JwtPayload\)[\s\S]*?\n  }/.exec(src)?.[0] ?? '';
    // the field is taken from the one cached lookup, which now also carries the current role
    expect(validate).toContain('employeeId: now.employeeId');
    expect(validate).toContain('await this.identityFor(payload.sub)');
  });

  it('the attachments actor reads the field, which is now populated for every request', () => {
    const src = SRC('attachments', 'attachments.controller.ts');
    expect(src).toContain('employeeId: req.user.employeeId');
  });

  it('the visit actor keeps its own fallback, which is now merely redundant', () => {
    // Left in place deliberately: it costs nothing and it is the reason the PAGE kept working
    // while the panel did not, which is what made the fault visible at all.
    const src = SRC('visit', 'visit.service.ts');
    expect(src).toContain('where: { userId: user.id }');
  });
});
