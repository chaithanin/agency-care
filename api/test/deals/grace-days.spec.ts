import * as fs from 'fs';
import * as path from 'path';
import { graceDays, nudgeDue, INCOMPLETE_GRACE_DAYS_DEFAULT } from '../../src/deals/deal-completeness';

/**
 * How long a deal may sit incomplete before its seller is chased (owner, 2026-10-27: "ยืด").
 *
 * Raised from 3 days to 14 and made tunable, because the number was hard-wired in the code and the
 * owner wanted it longer. The honest caveat, repeated here because it is the thing most likely to
 * be forgotten: **extending postpones the wave, it does not remove it.** All 541 open deals were
 * stamped by the job's first run, so they leave the grace period together whatever the number is.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);

describe('the grace period', () => {
  it('is 14 days when nothing is set', () => {
    expect(graceDays({})).toBe(14);
    expect(INCOMPLETE_GRACE_DAYS_DEFAULT).toBe(14);
  });

  it('takes the value from DEAL_GRACE_DAYS', () => {
    expect(graceDays({ DEAL_GRACE_DAYS: '21' })).toBe(21);
    expect(graceDays({ DEAL_GRACE_DAYS: '1' })).toBe(1);
  });

  it('falls back rather than switching the reminder off by typo', () => {
    // '0' would chase every deal the moment it is stamped; 'off' or '' would be NaN; a negative
    // number the same. None of these should silently become "no grace at all" or "never".
    for (const bad of ['0', '-1', 'off', '', 'null', '400', '1e9']) {
      expect(graceDays({ DEAL_GRACE_DAYS: bad })).toBe(14);
    }
  });

  it('ignores a fractional value rather than chasing at 3.5 days', () => {
    expect(graceDays({ DEAL_GRACE_DAYS: '7.9' })).toBe(7);
  });

  it('is read at call time, so a running instance picks up a change', () => {
    const src = fs.readFileSync(repo('api', 'src', 'deals', 'deal-completeness.ts'), 'utf8');
    // a module-level `const X = Number(process.env...)` would freeze the value at import and the
    // change would need a restart to be seen
    expect(src).toMatch(/export function graceDays\(env: Record<string, string \| undefined> = process\.env\)/);
  });
});

describe('what the longer window actually changes', () => {
  const stamped = new Date('2026-10-26T00:00:00Z');
  const at = (days: number) => new Date(stamped.getTime() + days * 86_400_000);

  it('a deal stamped on 26 October is not chased on the 29th any more', () => {
    // this is the whole point: under the old 3 days, 541 deals became due on 29 October at once
    expect(nudgeDue(stamped, at(3))).toBe(false);
  });

  it('but it is chased on 9 November — the wave moved, it did not disappear', () => {
    expect(nudgeDue(stamped, at(14))).toBe(true);
  });

  it('an explicit shorter setting still works, for when the backlog is cleared', () => {
    expect(nudgeDue(stamped, at(3), 3)).toBe(true);
  });

  it('a deal the job has never stamped is never chased', () => {
    // a deal created two minutes ago is incomplete because nobody has finished typing
    expect(nudgeDue(null, at(99))).toBe(false);
    expect(nudgeDue(undefined, at(99))).toBe(false);
  });

  it('an unparseable stamp is not treated as "infinitely overdue"', () => {
    expect(nudgeDue('not a date', at(99))).toBe(false);
  });
});

describe('the value survives a deploy', () => {
  it('lives in deploy.ps1, not only in a hand-run gcloud command', () => {
    // --set-env-vars REPLACES the whole set, so a var set by hand is silently dropped by the next
    // deploy. That is how GCS_PRIVATE_BUCKET went missing once.
    const deploy = fs.readFileSync(repo('deploy.ps1'), 'utf8');
    expect(deploy).toMatch(/DEAL_GRACE_DAYS=\d+/);
  });
});
