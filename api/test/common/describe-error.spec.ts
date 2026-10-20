import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { describeError, zeroOnError } from '../../src/common/swallow';

/**
 * A failure that could not be described (2026-10-07).
 *
 * In production, twice: `[GalleryAlarmScheduler] appointment alarm run failed:` — and nothing after
 * the colon. The code read `${(e as Error).message}`, which looks right and produces NOTHING when
 * the thrown Error carries an empty message. For a scheduled job that log line is the only record
 * that the run happened at all, so the failure was unreportable — worse than one never caught.
 *
 * The helper written earlier the same day had the same hole: `e instanceof Error ? e.message :
 * String(e)` returns '' for `new Error()`. It fell to the eight warning sites that use it.
 *
 * So `describeError` falls back in order and ends at a literal rather than at nothing.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('never an empty string', () => {
  it('the message, when there is one', () => {
    expect(describeError(new Error('relation does not exist'))).toBe('relation does not exist');
  });

  it('an Error with an EMPTY message — the case that produced a blank log line', () => {
    expect(describeError(new Error(''))).not.toBe('');
    expect(describeError(new Error())).not.toBe('');
  });

  it('a whitespace-only message is treated as empty', () => {
    expect(describeError(new Error('   ')).trim()).not.toBe('');
  });

  it('a subclass falls back to its own name', () => {
    class TimeoutError extends Error {}
    const e = new TimeoutError('');
    e.name = 'TimeoutError';
    expect(describeError(e)).toBe('TimeoutError');
  });

  it.each([
    [null, 'null'],
    [undefined, 'undefined'],
    ['plain string', 'plain string'],
    [42, '42'],
    [false, 'false'],
  ])('a thrown %s is still described', (thrown, expected) => {
    expect(describeError(thrown)).toBe(expected);
  });

  it('an object with a message uses it; one without is still identified', () => {
    expect(describeError({ message: 'from an object' })).toBe('from an object');
    expect(describeError({ code: 'P2002' })).toContain('P2002');
  });

  it('a circular object does not throw — the describer must never be the thing that fails', () => {
    const a: Record<string, unknown> = { name: 'x' };
    a.self = a;
    expect(() => describeError(a)).not.toThrow();
    expect(describeError(a)).not.toBe('');
  });

  it('an empty object is named rather than returned as {}', () => {
    expect(describeError({})).not.toBe('');
    expect(describeError({})).not.toBe('{}');
  });

  it('truncates, so one failure cannot fill the log', () => {
    expect(describeError(new Error('y'.repeat(5000))).length).toBeLessThanOrEqual(200);
    expect(describeError(new Error('y'.repeat(5000)), 50).length).toBe(50);
  });

  it('nothing returns an empty string, for any input', () => {
    const inputs: unknown[] = [
      new Error(), new Error(''), new Error('  '), null, undefined, '', '   ', 0, false, NaN,
      {}, { message: '' }, [], Symbol('s'), () => undefined,
    ];
    for (const i of inputs) expect(describeError(i).length).toBeGreaterThan(0);
  });
});

describe('the sites that lost their reason now keep it', () => {
  it('the helper the warning sites share no longer has the hole', () => {
    const { warnings, logger } = (() => {
      const warnings: string[] = [];
      return { warnings, logger: { warn: (m: string) => warnings.push(m) } };
    })();
    zeroOnError(logger, 'workflow KPI')(new Error(''));
    expect(warnings[0]).toContain('workflow KPI');
    expect(warnings[0]).not.toMatch(/—\s*$/); // nothing after the dash was the symptom
  });

  it('the scheduler that produced the blank line', () => {
    expect(SRC('appointment', 'gallery-alarm.scheduler.ts'))
      .toContain('appointment alarm run failed: ${describeError(e)}');
  });

  it('and the send reports that showed a blank reason to a person', () => {
    // These are not logs: `reason` is printed in the result table as why a message was not sent.
    const n = SRC('notification', 'notification.service.ts');
    expect(n).toContain('reason: describeError(err)');
    expect(n).not.toContain('(err as Error).message');
  });

  it('no scheduler is left on the old spelling', () => {
    for (const f of [
      ['appointment', 'gallery-alarm.scheduler.ts'], ['construction', 'construction.reminders.ts'],
      ['line-rich-menu', 'line-rich-menu.service.ts'], ['omnichannel', 'omnichannel-rollup.service.ts'],
      ['visit', 'visit-workflow.service.ts'], ['integration', 'ctn-outbox.service.ts'],
      ['notification', 'smart-notification.service.ts'], ['customer-lead', 'customer-lead.service.ts'],
    ]) {
      expect(SRC(...f)).not.toContain('as Error).message');
    }
  });
});

describe('the rich-menu warning names the records', () => {
  const src = SRC('line-rich-menu', 'line-rich-menu.service.ts');

  it('selects enough to name them', () => {
    // It used to select only lineUserId, so there was nothing to print but a count.
    expect(src).toContain('select: { lineUserId: true, code: true, name: true }');
  });

  it('prints the code, and says what to do about it', () => {
    expect(src).toContain('Fix the LINE id on these records.');
    expect(src).toContain("r.code || r.name || '(unnamed)'");
  });

  it('does NOT print the LINE id itself', () => {
    // It identifies a person on LINE; the row's own code is what someone needs in order to fix it.
    const block = /const offenders[\s\S]*?Fix the LINE id on these records[^;]*;/.exec(src)?.[0] ?? '';
    expect(block).not.toContain('lineUserId}');
    expect(block).not.toContain('${r.lineUserId');
  });

  it('caps the list so a bad import cannot write a thousand names into one line', () => {
    expect(src).toContain('offenders.slice(0, 20)');
    expect(src).toContain('more');
  });
});
