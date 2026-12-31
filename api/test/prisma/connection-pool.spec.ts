import 'reflect-metadata';
import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  POOL_SIZE,
  POOL_TIMEOUT_SECONDS,
  QUERY_TIME_LIMIT_SECONDS,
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
      expect(buildDatasourceUrl()).toBe(`${SOCKET}&connection_limit=3&pool_timeout=15&socket_timeout=120`);
    });
  });

  it('starts the query string when the URL has none', () => {
    withEnv('postgresql://u:p@localhost/agency', () => {
      expect(buildDatasourceUrl()).toBe(
        'postgresql://u:p@localhost/agency?connection_limit=3&pool_timeout=15&socket_timeout=120',
      );
    });
  });

  it('leaves pool_timeout alone, which this decision did not cover', () => {
    expect(POOL_TIMEOUT_SECONDS).toBe(15);
  });

  it('does not throw when DATABASE_URL is unset', () => {
    // Every unit test in this suite runs without one, and the constructor calls this.
    withEnv(undefined, () => {
      expect(buildDatasourceUrl()).toBe('?connection_limit=3&pool_timeout=15&socket_timeout=120');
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
  it('a DATABASE_URL that sets connection_limit keeps its own pool settings', () => {
    const pinned = `${SOCKET}&connection_limit=1&pool_timeout=5`;
    withEnv(pinned, () => {
      // Its pool is left exactly as written; only the query time limit, which it does not name, is
      // added (see the next describe).
      expect(buildDatasourceUrl()).toBe(`${pinned}&socket_timeout=120`);
      expect(buildDatasourceUrl()).not.toContain('connection_limit=3');
    });
  });

  it('a DATABASE_URL that sets everything comes back untouched', () => {
    const pinned = `${SOCKET}&connection_limit=1&pool_timeout=5&socket_timeout=30`;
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

describe('a query that never answers is given up on (owner, 30 Dec 2026)', () => {
  /**
   * 30 Dec 2026, 04:38 UTC: the one connection hung and stayed hung. Cloud SQL was RUNNABLE and no
   * request ran past 61 s; Prisma has no socket_timeout by default, so it waited forever and every
   * other request failed its 15 s pool timeout for an hour. Owner: "Yes, build the query time limit
   * and pool of 3".
   */
  it('is 120 seconds', () => {
    expect(QUERY_TIME_LIMIT_SECONDS).toBe(120);
  });

  it('is well above the longest real work measured, so it only cuts a silent database', () => {
    // Measured on 30 Dec 2026; the figures are in the note above buildUrl().
    const SLOWEST_PAGE_SECONDS = 11.6; // /api/intelligence/overview, 23-30 Dec
    const LONGEST_START_UP_STEP_SECONDS = 40.3; // 01663-zoy boot
    // 120 / 40.3 = 2.98: nearly three times the longest step.
    expect(QUERY_TIME_LIMIT_SECONDS).toBeGreaterThan(2.9 * LONGEST_START_UP_STEP_SECONDS);
    expect(QUERY_TIME_LIMIT_SECONDS).toBeGreaterThan(10 * SLOWEST_PAGE_SECONDS);
  });

  it("is on production's own URL shape, the Cloud SQL socket", () => {
    withEnv(SOCKET, () => {
      expect(buildDatasourceUrl()).toMatch(/[?&]socket_timeout=120(&|$)/);
    });
  });

  it('is added once, from the constant, not a copy of the number', () => {
    withEnv(SOCKET, () => {
      expect(buildDatasourceUrl().match(/socket_timeout=/g)).toHaveLength(1);
    });
    const fn = /function buildUrl\(\)[\s\S]*?\n}/.exec(CODE)?.[0] ?? '';
    expect(fn).toContain('QUERY_TIME_LIMIT_SECONDS');
    expect(fn).not.toMatch(/socket_timeout=\d/);
  });

  it('NEGATIVE — a URL that names its own socket_timeout is not given a second one', () => {
    withEnv(`${SOCKET}&socket_timeout=30`, () => {
      const url = buildDatasourceUrl();
      expect(url).toContain('socket_timeout=30');
      expect(url).not.toContain('socket_timeout=120');
    });
  });
});

describe('startup.sh leaves the database URL alone (the reason 3 never reached production)', () => {
  /**
   * From 3 Nov to 30 Dec 2026 startup.sh appended `connection_limit=1&pool_timeout=15` before the
   * app ran, and buildUrl() keeps a URL that already names connection_limit, so the owner's pool of
   * 3 was dead in production: every pool error in that time says "connection limit: 1".
   *
   * The first test runs the real script with sh (as the container does: CMD ["./startup.sh"]),
   * with its last line swapped for one that prints the URL instead of starting the server.
   */
  const STARTUP = readFileSync(join(__dirname, '..', '..', '..', 'startup.sh'), 'utf8');
  const SCRIPT_CODE = STARTUP.replace(/^\s*#.*$/gm, '');
  const EXEC = /^\s*exec node dist\/main\.js\s*$/m;
  const OLD_APPEND = [
    `if echo "$DATABASE_URL" | grep -qF '?'; then`,
    '  export DATABASE_URL="${DATABASE_URL}&connection_limit=1&pool_timeout=15"',
    'else',
    '  export DATABASE_URL="${DATABASE_URL}?connection_limit=1&pool_timeout=15"',
    'fi',
  ].join('\n');

  /** The URL the server would start with, after `script` has run with DATABASE_URL = `url`. */
  const urlAfter = (script: string, url: string) => {
    expect(script).toMatch(EXEC);
    const probe = script.replace(EXEC, `printf 'URL=%s\\n' "$DATABASE_URL"`);
    const run = spawnSync('sh', ['-c', probe], {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url },
    });
    expect(run.error).toBeUndefined();
    expect(run.status).toBe(0);
    const line = run.stdout.split('\n').find((l) => l.startsWith('URL='));
    expect(line).toBeDefined();
    return (line as string).slice('URL='.length);
  };

  it('the real script passes the URL through untouched, so the app sets 3 and 120', () => {
    const passed = urlAfter(STARTUP, SOCKET);
    expect(passed).toBe(SOCKET);
    withEnv(passed, () => {
      expect(buildDatasourceUrl()).toBe(`${SOCKET}&connection_limit=3&pool_timeout=15&socket_timeout=120`);
    });
  });

  it('CONTROL — the same run on the old append ends in a pool of 1, which is what production had', () => {
    // Proves the harness sees the bug: with the old lines the app keeps connection_limit=1.
    const old = STARTUP.replace(EXEC, `${OLD_APPEND}\nexec node dist/main.js`);
    const passed = urlAfter(old, SOCKET);
    expect(passed).toBe(`${SOCKET}&connection_limit=1&pool_timeout=15`);
    withEnv(passed, () => {
      expect(buildDatasourceUrl()).toContain('connection_limit=1&');
      expect(buildDatasourceUrl()).not.toContain('connection_limit=3');
    });
  });

  it('NEGATIVE — no line of the script sets or edits DATABASE_URL or a pool setting', () => {
    expect(SCRIPT_CODE).not.toMatch(/DATABASE_URL\s*=/);
    expect(SCRIPT_CODE).not.toMatch(/connection_limit|pool_timeout|socket_timeout/);
  });

  it('CONTROL — that guard matches the old lines', () => {
    expect(OLD_APPEND).toMatch(/DATABASE_URL\s*=/);
    expect(OLD_APPEND).toMatch(/connection_limit|pool_timeout|socket_timeout/);
  });

  it('the container still starts through startup.sh', () => {
    const dockerfile = readFileSync(join(__dirname, '..', '..', '..', 'Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(/^CMD \["\.\/startup\.sh"\]\s*$/m);
  });
});
