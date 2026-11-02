import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * stderr must stay stderr, or no error this application logs can ever be severity ERROR.
 *
 * `startup.sh` ended `exec node dist/main.js 2>&1` from 1 July 2026, under a comment reading "Run
 * with better error handling". For a plain-text log line the STREAM is the only thing Cloud Run has
 * to classify severity by, so merging them put every line — including every `logger.error()` and
 * every stack trace — into stdout, which is INFO.
 *
 * Measured, 31 Oct – 2 Nov 2026, thirty days:
 *
 *     textPayload:"SureMdmClient"      149 entries,  severity>=ERROR: 0
 *     textPayload:"CtnOutboxService"    95 entries,  severity>=ERROR: 0
 *
 * Those are `logger.error()` calls, and not one is reachable by a severity query — so nothing that
 * alerts on severity can see an application error.
 *
 * Stated no wider than that, because the first version of this note was wider and wrong. Severity
 * is NOT broken everywhere: it works for the request logs Cloud Run writes itself. A 48-hour window
 * had 4 entries at `severity>=ERROR`, all 503s from the front end, and ~100 at WARNING, all 4xx. So
 * a check on `severity>=ERROR` does catch an instance failing to serve a request. It simply cannot
 * see what the application says about itself, which is a different and narrower gap.
 */

const startup = readFileSync(join(__dirname, '..', '..', '..', 'startup.sh'), 'utf8');

describe('the container does not merge its output streams', () => {
  it('no 2>&1 on the exec that starts the server', () => {
    const exec = startup.split('\n').filter((l) => /^\s*exec\s/.test(l));
    expect(exec).toHaveLength(1);
    expect(exec[0]).toContain('node dist/main.js');
    expect(exec[0]).not.toMatch(/2>&1/);
  });

  it('and nowhere else in the script either', () => {
    // A redirect anywhere on the path to `exec` has the same effect.
    const code = startup.replace(/^\s*#.*$/gm, '');
    expect(code).not.toMatch(/2>&1/);
    expect(code).not.toMatch(/2>\s*&?\s*1/);
  });

  it('the pattern would catch the line that was there', () => {
    // A guard that matches nothing proves nothing.
    expect(/2>&1/.test('exec node dist/main.js 2>&1')).toBe(true);
  });

  it('nothing pipes the server into another process', () => {
    // `| tee`, `| cat` and friends also collapse the two streams into one.
    const exec = startup.split('\n').filter((l) => /^\s*exec\s/.test(l))[0];
    expect(exec).not.toContain('|');
    expect(exec).not.toMatch(/tee|cat\b/);
  });

  it('and it still execs rather than forking, so the server is PID 1 and gets SIGTERM', () => {
    // Unrelated to severity, but the same line owns it: Cloud Run sends SIGTERM on a deploy and
    // the app closes its database connections on it (enableShutdownHooks).
    expect(startup).toMatch(/^\s*exec node dist\/main\.js\s*$/m);
  });
});
