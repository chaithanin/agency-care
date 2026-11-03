import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  POOL_SIZE,
  POOL_TIMEOUT_SECONDS,
  buildDatasourceUrl,
} from '../../src/prisma/prisma.service';

/**
 * The connection pool (owner's decision, 3 Nov 2026: raise it from 1).
 *
 * The pool had been 1 since the service was written, on a premise that had stopped being true —
 * "Neon free tier: max 2 user connections", when the database is Cloud SQL `agency-care-db`. Over
 * thirty days it cost 23 "Timed out fetching a new connection" failures in background jobs, four of
 * them within three seconds at 09:00 on 27 Oct, all contending for the single connection.
 *
 * What this file holds is the two things that make the new value safe rather than the value itself:
 * the arithmetic against `maxScale=1`, and the escape hatch that lets DATABASE_URL take the pool
 * back down without a deploy of this file.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
/** Comments stripped: a guard that matches the note explaining the change proves documentation. */
const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const withEnv = (url: string | undefined, run: () => void) => {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'DATABASE_URL');
  const before = process.env.DATABASE_URL;
  if (url === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = url;
  try {
    run();
  } finally {
    if (had) process.env.DATABASE_URL = before;
    else delete process.env.DATABASE_URL;
  }
};

const SOCKET = 'postgresql://u:p@localhost/agency?host=/cloudsql/gtg-crm-499607:asia-east2:agency-care-db';

describe('the pool the service asks Prisma for', () => {
  it('is 3, not 1', () => {
    expect(POOL_SIZE).toBe(3);
  });

  it('appends both settings to a URL that already has a query string', () => {
    withEnv(SOCKET, () => {
      // `&`, not `?`: the Cloud SQL socket arrives as `?host=…`, and a second `?` would make the
      // whole tail part of the host value instead of two more parameters.
      expect(buildDatasourceUrl()).toBe(`${SOCKET}&connection_limit=3&pool_timeout=15`);
    });
  });

  it('starts the query string when the URL has none', () => {
    withEnv('postgresql://u:p@localhost/agency', () => {
      expect(buildDatasourceUrl()).toBe('postgresql://u:p@localhost/agency?connection_limit=3&pool_timeout=15');
    });
  });

  it('leaves pool_timeout alone, which this decision did not cover', () => {
    expect(POOL_TIMEOUT_SECONDS).toBe(15);
  });

  it('does not throw when DATABASE_URL is unset', () => {
    // Every unit test in this suite runs without one, and the constructor calls this.
    withEnv(undefined, () => {
      expect(buildDatasourceUrl()).toBe('?connection_limit=3&pool_timeout=15');
    });
  });
});

describe('THE WAY BACK DOWN MUST NOT NEED A DEPLOY', () => {
  /**
   * The reason this escape hatch is worth a test of its own.
   *
   * Cloud Run reads secrets only when an instance starts, so a new version of `agency-database-url`
   * plus a restart changes the pool with no code change and no rollback. That is the fast path if 3
   * turns out to be wrong on a database that has had an outage before. Deleting this branch as
   * "dead code" would remove it silently.
   */
  it('a DATABASE_URL that sets connection_limit wins, untouched', () => {
    const pinned = `${SOCKET}&connection_limit=1&pool_timeout=5`;
    withEnv(pinned, () => {
      expect(buildDatasourceUrl()).toBe(pinned);
    });
  });

  it('and the branch is really in the code, not only in the comment', () => {
    expect(CODE).toContain("url.includes('connection_limit')");
  });
});

describe('three is safe for the arithmetic this service actually runs under', () => {
  // Not a style check. The number is only defensible because one instance holds one pool: these are
  // the figures from `gcloud run services describe` on 3 Nov 2026. If maxScale ever rises, the
  // ceiling rises with it and the pool has to be reconsidered, so the sum is written down.
  const MAX_INSTANCES = 1;
  const OVERLAPPING_REVISIONS_DURING_DEPLOY = 2;

  it('holds at most 6 connections, in the worst moment of a deploy', () => {
    expect(POOL_SIZE * MAX_INSTANCES * OVERLAPPING_REVISIONS_DURING_DEPLOY).toBe(6);
  });

  it('CONTROL — the old setting capped it at 2, which is what the contention was', () => {
    expect(1 * MAX_INSTANCES * OVERLAPPING_REVISIONS_DURING_DEPLOY).toBe(2);
  });
});

describe('no copy of the number is left behind', () => {
  it('the literal 1 is gone from the datasource builder', () => {
    const fn = /function buildUrl\(\)[\s\S]*?\n}/.exec(CODE)?.[0] ?? '';
    expect(fn).toContain('POOL_SIZE');
    expect(fn).not.toMatch(/connection_limit=1\b/);
  });

  it('CONTROL — the guard above matches the expression it replaced', () => {
    // A not.toMatch passes on a broken pattern, so the pattern is checked against the old text.
    expect("return `${url}${sep}connection_limit=1&pool_timeout=15`;").toMatch(/connection_limit=1\b/);
  });
});
