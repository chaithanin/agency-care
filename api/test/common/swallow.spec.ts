import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { nullOnError, zeroOnError } from '../../src/common/swallow';

/**
 * A swallowed failure that leaves a trace, and one that was telling a lie (2026-10-06).
 *
 * Nineteen `.catch(() => 0)` sites were reviewed rather than changed in bulk, because most of them
 * are correct and deliberate. The review separated three kinds:
 *
 *   TEN are fire-and-forget notification emits, where a failed send must not fail the construction
 *   approval or the quota move that triggered it. `OutboxService.emit` ALREADY logs per-recipient
 *   failures, so a warning at the call site would only duplicate it. Left alone.
 *
 *   SEVEN feed a DISPLAYED figure for a table that may not exist in an older database. The value is
 *   right to keep; what was missing is that "0 because the query failed" and "0 because there is
 *   nothing" looked identical in the log as well as on the screen. They now warn.
 *
 *   ONE was not a swallowed figure at all. See below.
 *
 * The three sites that gated someone's WORK were fixed earlier and differently: there a swallowed
 * failure stays `null`, meaning "could not tell", and the gate fails open. A figure may be zero; a
 * decision may not.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const fakeLogger = () => {
  const warnings: string[] = [];
  return { warnings, logger: { warn: (m: string) => warnings.push(m) } };
};

describe('reporting zero, but saying so', () => {
  it('returns 0 so the caller is unaffected', () => {
    const { logger } = fakeLogger();
    expect(zeroOnError(logger, 'x')(new Error('boom'))).toBe(0);
  });

  it('names the figure, not the query, because that is what the reader is looking at', () => {
    const { warnings, logger } = fakeLogger();
    zeroOnError(logger, 'workflow KPI: help requests')(new Error('relation does not exist'));
    expect(warnings[0]).toContain('workflow KPI: help requests');
    expect(warnings[0]).toContain('reporting 0');
    expect(warnings[0]).toContain('relation does not exist');
  });

  it('survives a thrown non-Error', () => {
    const { warnings, logger } = fakeLogger();
    expect(zeroOnError(logger, 'x')('just a string')).toBe(0);
    expect(warnings[0]).toContain('just a string');
  });

  it('truncates a huge message rather than filling the log with one line', () => {
    const { warnings, logger } = fakeLogger();
    zeroOnError(logger, 'x')(new Error('y'.repeat(5000)));
    expect(warnings[0].length).toBeLessThan(400);
  });

  it('nullOnError does the same for a lookup', () => {
    const { warnings, logger } = fakeLogger();
    expect(nullOnError(logger, 'a thing')(new Error('boom'))).toBeNull();
    expect(warnings[0]).toContain('a thing');
  });
});

describe('the one that was telling a lie: the notification outbox', () => {
  const src = SRC('notification-outbox', 'outbox.service.ts');

  /**
   * `claimed = await INSERT … ON CONFLICT DO NOTHING .catch(() => 0)` and then
   * `if (!claimed) return { deduped: true }`.
   *
   * Zero rows is exactly what ON CONFLICT DO NOTHING returns for a genuine duplicate. So a database
   * error was reported as "already queued/sent": the notification was dropped, the caller was told
   * it was a duplicate, and nothing logged it — the error never reached `emit()`, which only counts
   * rejections. A failed insert and an existing row are now different outcomes.
   */
  it('no longer turns a failed insert into 0', () => {
    expect(src).not.toContain('.catch(() => 0);\n    if (!claimed)');
    expect(src).toContain('return null;   // null = could not tell, distinct from 0 = already there');
  });

  it('logs the failure where emit() could never see it', () => {
    expect(src).toContain('this.logger.warn(`outbox claim failed for');
  });

  it('raises rather than reporting a dedup it cannot vouch for', () => {
    // Throwing puts it back on the path emit() already watches and counts.
    expect(src).toContain('if (claimed === null) throw new Error(`could not queue');
  });

  it('still treats a real duplicate as a duplicate', () => {
    expect(src).toContain('if (!claimed) return { deduped: true, channels: [] }; // already queued/sent');
  });
});

describe('the figures that now warn', () => {
  const sites: [string[], string][] = [
    [['notification', 'smart-notification.service.ts'], 'LINE health: agencies'],
    [['respondio', 'respondio.service.ts'], 'respond.io status: contacts'],
    [['visit', 'visit-workflow.service.ts'], 'workflow KPI: help requests'],
  ];

  for (const [parts, label] of sites) {
    it(`${parts[0]} reports its figure by name`, () => {
      const src = SRC(...parts);
      expect(src).toContain(label);
      expect(src).toContain("from '../common/swallow'");
    });
  }

  it('the legacy backfill is gone (2026-11-30) - it was a one-time tool no screen called', () => {
    // It used to be pinned here for reporting a failed UPDATE by name. The route and the method were
    // removed with the other uncalled routes; this keeps the pin from silently guarding nothing.
    expect(SRC('legacy', 'legacy.service.ts')).not.toContain('async backfill(');
  });
});

describe('what was deliberately left alone', () => {
  it('the notification emits keep their bare catch, because emit() already logs', () => {
    // Duplicating that warning at ten call sites would train people to ignore it.
    expect(SRC('notification-outbox', 'outbox.service.ts'))
      .toContain('if (failed) this.logger.warn(`emit ${eventKey} ${msg.refId}: ${failed}/${userIds.length} failed`);');
    for (const parts of [['construction', 'construction.service.ts'], ['selling-quota', 'quota.service.ts'],
      ['training-test', 'training-test.service.ts']]) {
      expect(SRC(...parts)).toContain('catch(() => 0)');
    }
  });
});
