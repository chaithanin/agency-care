import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * A secret with no versions is not a usable secret (2026-10-30).
 *
 * The owner asked to create `agency-meta-ads-token` now and fill in the value later, which is a
 * sensible order — and would have armed a trap. `Test-SecretExists` ran `gcloud secrets describe`
 * and nothing else, and that succeeds for a secret with zero versions. The empty secret would have
 * read as "ok" in the preflight, gone into the deploy as `name:latest`, and Cloud Run would then
 * have failed to resolve `latest`.
 *
 * That failure mode is the worst one available here: the preflight says ok, the build succeeds, and
 * the new revision cannot START. It applies to every optional secret, not just this one — Mango,
 * Venio, LINE and the booking webhook are all declared the same way.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const DEPLOY = readFileSync(repo('deploy.ps1'), 'utf8');
const fn = DEPLOY.slice(DEPLOY.indexOf('function Test-SecretExists'), DEPLOY.indexOf('Write-Host "==> preflight'));

describe('the preflight asks whether a secret can actually be read', () => {
  it('not merely whether it exists', () => {
    expect(fn).toMatch(/gcloud secrets versions list/);
    expect(fn).toMatch(/--filter="state=ENABLED"/);
  });

  it('and returns false when there is no enabled version', () => {
    expect(fn).toMatch(/\$usable = -not \[string\]::IsNullOrWhiteSpace\(\$ver\)/);
    expect(fn).toMatch(/return \$usable/);
    // the old behaviour, which this replaces
    expect(fn).not.toMatch(/return \$ok\b/);
  });

  it('says so on screen, so an empty secret is not silently skipped', () => {
    expect(fn).toMatch(/exists but has no enabled version/);
  });

  it('a describe failure still means not-created, as before', () => {
    expect(fn).toMatch(/\$exists = \(\$LASTEXITCODE -eq 0\)/);
    expect(fn).toMatch(/if \(\$exists\) \{/);
  });
});

describe('this protects every optional secret, not just the new one', () => {
  it('they all go through the same check', () => {
    const loop = DEPLOY.slice(DEPLOY.indexOf('foreach ($envName in $OPTIONAL_SECRETS.Keys)'));
    expect(loop.slice(0, 400)).toMatch(/if \(Test-SecretExists \$cand\)/);
  });

  it('and a skipped one is reported rather than passed over in silence', () => {
    expect(DEPLOY).toMatch(/skip {4}\{0,-26\} \(secret not created yet\)/);
  });

  it('the required ones use it too, so an empty required secret fails the preflight', () => {
    const loop = DEPLOY.slice(DEPLOY.indexOf('foreach ($envName in $REQUIRED_SECRETS.Keys)'));
    expect(loop.slice(0, 300)).toMatch(/if \(Test-SecretExists \$secret\)/);
  });
});
