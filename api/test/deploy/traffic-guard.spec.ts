import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The deploy must not move live traffic, and must notice if it does (2026-10-30).
 *
 * What happened: traffic was cut over to 01209-cey and verified — right revision, right bundle on
 * agency.chaithanin.com. An hour later, after `deploy.ps1` ran to put up the next canary, the
 * serving revision was 01207-rix again and the feature that had been live was gone from the site.
 * Nobody ran `update-traffic`. The deploy uses `--no-traffic --tag`, which is documented to leave
 * the split alone, and the Cloud Run audit log does not record the traffic block, so the cause is
 * still unknown.
 *
 * The cause may stay unknown. What must not is that it happens unnoticed — a canary left up
 * overnight would quietly hold production a revision back until somebody thought to look. So the
 * split is fingerprinted before the deploy and checked after it.
 *
 * These assert the SHAPE OF THE MECHANISM — that the snapshot is taken before the thing it
 * measures, that the tag entry cannot read as a change, that a detected move is put back and a
 * failed restore stops the script. Wording is not asserted anywhere: a guard that passes because
 * a comment mentions traffic is how four earlier guards in this repo passed while the code was
 * wrong.
 *
 * The parsing itself was checked by running the function's body against the live service and
 * against seven synthetic splits (tag-only entry, 0% entry, 90/10 either way round, CRLF).
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const DEPLOY = readFileSync(repo('deploy.ps1'), 'utf8');

const at = (needle: string) => {
  const i = DEPLOY.indexOf(needle);
  expect(i).toBeGreaterThan(-1);
  return i;
};
const FN = DEPLOY.slice(at('function Get-TrafficFingerprint'), at('$TRAFFIC_BEFORE = Get-TrafficFingerprint'));

describe('the before-snapshot is taken before the deploy', () => {
  it('or it would measure the thing it is meant to compare against', () => {
    expect(at('$TRAFFIC_BEFORE = Get-TrafficFingerprint')).toBeLessThan(at('gcloud run deploy $SERVICE'));
  });

  it('and the after-check runs once the deploy has succeeded, not before', () => {
    expect(at('gcloud run deploy $SERVICE')).toBeLessThan(at('$TRAFFIC_AFTER = Get-TrafficFingerprint'));
    // the exit-code gate sits between them, so a failed build never triggers a "restore"
    expect(at('if ($LASTEXITCODE -ne 0) {')).toBeLessThan(at('$TRAFFIC_AFTER = Get-TrafficFingerprint'));
  });
});

describe('the fingerprint reads gcloud as gcloud actually prints', () => {
  it('flattens the traffic list, or every multi-entry split parses to nothing', () => {
    // This one is written in blood. Without --flatten, gcloud prints a SINGLE line whose columns
    // are semicolon-joined lists — "rev-a;rev-b" and "100;" — not one line per entry. The guard
    // returned null on its first real run, the moment a canary tag existed beside the serving
    // revision, and the synthetic cases that "proved" it missed this entirely because they were
    // written from an assumed output shape rather than a captured one. It read correctly with a
    // single entry, which is precisely the state that never needs guarding.
    expect(FN).toMatch(/--flatten="status\.traffic\[\]"/);
    expect(FN).toMatch(/--format="csv\[no-heading\]\(status\.traffic\.revisionName,status\.traffic\.percent\)"/);
  });
});

describe('the fingerprint counts only what is actually serving', () => {
  it('an entry with no percent is dropped — the canary tag is one of those', () => {
    // Without this the tag added by every run would read as a change and the warning would be noise
    expect(FN).toMatch(/\$f\[1\] -match '\^\\d\+\$'/);
    expect(FN).toMatch(/\[int\]\$f\[1\] -gt 0/);
  });

  it('is order-independent, so an unchanged split cannot look changed', () => {
    expect(FN).toMatch(/Sort-Object/);
  });

  it('survives gcloud printing CRLF', () => {
    // a trailing CR on a revision name has broken this project's tooling before
    expect(FN).toMatch(/-replace "`r", ""/);
  });

  it('returns null when it cannot read, rather than an empty "unchanged"', () => {
    expect(FN).toMatch(/if \(\$LASTEXITCODE -ne 0\) \{ return \$null \}/);
    expect(FN).toMatch(/if \(-not \$parts\.Count\) \{ return \$null \}/);
  });

  it('and an unreadable before-snapshot skips the check instead of restoring blind', () => {
    expect(DEPLOY).toMatch(/if \(\$TRAFFIC_BEFORE\) \{\s*\n\s*\$TRAFFIC_AFTER = Get-TrafficFingerprint/);
  });
});

describe('a detected move is put back', () => {
  const guard = DEPLOY.slice(at('$TRAFFIC_AFTER = Get-TrafficFingerprint'));

  it('restores the split that was there before, not the newest revision', () => {
    expect(guard).toMatch(/\$restore = \(\$TRAFFIC_BEFORE -replace " ", ","\)/);
    expect(guard).toMatch(/update-traffic \$SERVICE .*--to-revisions \$restore/);
  });

  it('never uses --to-latest — the flag that shipped a wrong build once', () => {
    // Comment lines go first. The file's own header WARNS against `update-traffic --to-latest`,
    // and the first version of this test matched that warning and failed a correct script. Fifth
    // time this repo has caught a guard reading prose instead of code; the shape never changes.
    const code = DEPLOY.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    expect(code).not.toMatch(/update-traffic[^\n]*--to-latest/);
    // and the warning itself is still in the file, so the rule stays written down somewhere
    expect(DEPLOY).toMatch(/--to-latest/);
  });

  it('verifies the restore actually took', () => {
    expect(guard).toMatch(/\$TRAFFIC_FIXED = Get-TrafficFingerprint/);
    expect(guard).toMatch(/if \(\$TRAFFIC_FIXED -eq \$TRAFFIC_BEFORE\)/);
  });

  it('and stops the script if it did not, rather than carrying on', () => {
    // Production serving something nobody chose is not a warning, it is a stop.
    //
    // Bounded at BOTH ends. The first version of this test sliced from 'RESTORE FAILED' to the end
    // of the file, so it passed on an `exit 1` four sections away in the migration-job block —
    // deleting the real one changed nothing. Verified by deleting it: the test now fails.
    const from = guard.indexOf('RESTORE FAILED');
    const to = guard.indexOf('traffic unchanged by the deploy');
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    expect(guard.slice(from, to)).toMatch(/\n\s*exit 1\b/);
  });

  it('prints both sides, so the log says what moved and to what', () => {
    expect(guard).toMatch(/\$TRAFFIC_BEFORE/);
    expect(guard).toMatch(/\$TRAFFIC_AFTER/);
  });
});

describe('the deploy itself still asks for no traffic', () => {
  it('--no-traffic and a tag, unchanged', () => {
    const cmd = DEPLOY.slice(at('gcloud run deploy $SERVICE'), at('$ErrorActionPreference = $eapDeploy'));
    expect(cmd).toMatch(/--no-traffic/);
    expect(cmd).toMatch(/--tag \$TAG/);
  });
});
