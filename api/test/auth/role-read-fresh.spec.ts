import 'reflect-metadata';
import { JwtStrategy } from '../../src/auth/jwt.strategy';

/**
 * A role change has to reach the person it changed.
 *
 * `validate()` built `req.user.role` from the JWT. A token carries the role the account had WHEN
 * IT WAS ISSUED, so promoting somebody did nothing to them until their token was replaced — they
 * kept the old one for as long as the session lived, while every list and every gate went on
 * deciding from it. The database said one thing and the request said another, and no screen
 * anywhere showed the difference.
 *
 * This is the same argument the strategy already makes for `employeeId`, in its own header:
 * "Putting it in the JWT would be cheaper, but it would reach nobody already signed in until they
 * signed in again… A lookup is always right."
 */
const cfg = { get: (_k: string, d?: string) => d ?? 'secret' } as never;

const TOKEN = {
  sub: 'u-win', email: 'win@x.com', name: 'Win',
  role: 'sales', activeRole: 'sales', additionalRoles: [],
} as never;

function make(opts: {
  user?: { role: string; activeRole: string; additionalRoles: string[] } | null;
  employee?: { id: string } | null;
  userThrows?: boolean;
  employeeThrows?: boolean;
}) {
  const calls = { employee: 0, user: 0 };
  const prisma = {
    employee: {
      findFirst: async () => {
        calls.employee += 1;
        if (opts.employeeThrows) throw new Error('connection pool exhausted');
        return opts.employee ?? null;
      },
    },
    user: {
      findUnique: async () => {
        calls.user += 1;
        if (opts.userThrows) throw new Error('connection pool exhausted');
        return opts.user ?? null;
      },
    },
  } as never;
  return { strategy: new JwtStrategy(cfg, prisma), calls };
}

describe('the role on a request is the role in the database', () => {
  it('uses the current role, not the one the token was minted with', async () => {
    const { strategy } = make({ user: { role: 'admin', activeRole: 'admin', additionalRoles: [] } });
    const me = await strategy.validate(TOKEN);
    expect(me.role).toBe('admin');       // the token said sales
    expect(me.activeRole).toBe('admin');
  });

  it('carries the current additional roles too', async () => {
    const { strategy } = make({ user: { role: 'manager', activeRole: 'sales', additionalRoles: ['admin'] } });
    const me = await strategy.validate(TOKEN);
    expect(me.additionalRoles).toEqual(['admin']);
    // activeRole may sit BELOW the permanent role — a manager viewing as sales — and that is kept
    expect(me.activeRole).toBe('sales');
  });

  it('still returns the employee id, which is what this lookup was built for', async () => {
    const { strategy } = make({ user: { role: 'admin', activeRole: 'admin', additionalRoles: [] }, employee: { id: 'e-1' } });
    expect((await strategy.validate(TOKEN)).employeeId).toBe('e-1');
  });

  it('asks once a minute, not once a request', async () => {
    const { strategy, calls } = make({ user: { role: 'admin', activeRole: 'admin', additionalRoles: [] } });
    await strategy.validate(TOKEN);
    await strategy.validate(TOKEN);
    await strategy.validate(TOKEN);
    expect(calls.user).toBe(1);
    expect(calls.employee).toBe(1);
  });
});

describe('a database that cannot answer leaves the request as it was', () => {
  it('falls back to the token rather than refusing to authenticate', async () => {
    const { strategy } = make({ userThrows: true, employeeThrows: true });
    const me = await strategy.validate(TOKEN);
    expect(me.role).toBe('sales');        // the token's own value
    expect(me.employeeId).toBeUndefined(); // exactly what the field held before any of this
  });

  it('one lookup failing does not take the other down with it', async () => {
    // both ran in a single try, so when the first threw the second was an un-awaited promise —
    // an unhandled rejection, which took the whole jest worker down rather than falling back
    const { strategy } = make({ userThrows: true, employee: { id: 'e-2' } });
    const me = await strategy.validate(TOKEN);
    expect(me.employeeId).toBe('e-2');
    expect(me.role).toBe('sales');
  });

  it('does not cache a failure — the next request tries again', async () => {
    const { strategy, calls } = make({ userThrows: true });
    await strategy.validate(TOKEN);
    await strategy.validate(TOKEN);
    expect(calls.user).toBe(2);
  });
});

describe('impersonation', () => {
  it('keeps the role the administrator chose to be seen as', async () => {
    // the impersonated account's own current role must not overwrite the token's
    const { strategy } = make({ user: { role: 'admin', activeRole: 'admin', additionalRoles: [] } });
    const me = await strategy.validate({ ...(TOKEN as object), isImpersonated: true } as never);
    expect(me.role).toBe('sales');
    expect(me.isImpersonated).toBe(true);
  });
});
