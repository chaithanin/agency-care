import * as fs from 'fs';
import * as path from 'path';

/**
 * The CI workflow (owner, 2026-10-26) — the first prerequisite agreed for the AI assistant work,
 * and useful on its own the moment it lands.
 *
 * Until now nothing ran this suite except a person remembering to. 4,382 tests, a good number of
 * them written specifically to stop a past bug returning — and a guard nobody runs is a comment.
 *
 * What this file pins is not that CI exists but that it stays SAFE and COMPLETE: it runs PR code,
 * so it must never hold a secret, and it must run every check that would otherwise be skipped.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const WF_PATH = repo('.github', 'workflows', 'ci.yml');

describe('the workflow exists and runs the real checks', () => {
  const wf = fs.readFileSync(WF_PATH, 'utf8');

  it('on every pull request into the production branch', () => {
    expect(wf).toMatch(/pull_request:\s*\n\s*branches: \[feat\/all-appointments-clean-on-118a2e2\]/);
  });

  it('generates the Prisma client before typechecking', () => {
    // tsc cannot check the api without it and there is no postinstall hook that makes one; without
    // this step the typecheck fails with hundreds of errors unrelated to the change under review
    const gen = wf.indexOf('prisma:generate');
    const tsc = wf.indexOf('Typecheck api');
    expect(gen).toBeGreaterThan(-1);
    expect(gen).toBeLessThan(tsc);
  });

  it('runs both typechecks, the suite, and the web build', () => {
    for (const step of ['Typecheck api', 'Typecheck web', 'Test', 'Build web']) {
      expect(wf).toContain(step);
    }
  });

  it('passes jest its flags WITHOUT a `--` separator', () => {
    // How this workflow shipped on 2026-10-26, and the bug this assertion exists for: pnpm 11
    // forwards the separator itself, so `pnpm --filter ./api test -- --ci` reaches jest as the
    // literal argument `--`. Jest reads it as a test-name pattern, matches none of the 270 suites,
    // and exits 1 with "No tests found". Verified on pnpm 11.7.0, the version this workflow pins.
    expect(wf).toContain('pnpm --filter ./api test --ci --runInBand');
    expect(wf).not.toMatch(/pnpm --filter \.\/api test\s+--\s/);
  });

  it('runs on the same Node major the Dockerfile builds production with', () => {
    // Two separate failures this pins. pnpm 11.7.0 requires Node >= 22.13 and dies on Node 20
    // inside setup-node's cache step ("No such built-in module: node:sqlite") — that is how this
    // workflow failed on its first real run, before reaching any check. And CI on a different
    // major than production can pass code that then fails to build in the image that ships.
    const major = /FROM node:(\d+)/.exec(fs.readFileSync(repo('Dockerfile'), 'utf8'))?.[1];
    expect(major).toBeTruthy();
    expect(wf).toMatch(new RegExp(`node-version: ${major}\\b`));
  });

  it('installs with a frozen lockfile and the pnpm this repo pins', () => {
    // pnpm 11 stopped reading pnpm.overrides from package.json, so a different major resolves a
    // different tree than anybody's laptop
    expect(wf).toMatch(/--frozen-lockfile/);
    const pinned = JSON.parse(fs.readFileSync(repo('package.json'), 'utf8')).packageManager;
    expect(wf).toContain(pinned.replace('pnpm@', 'version: '));
  });
});

describe('it must never be given anything it could leak', () => {
  const wf = fs.readFileSync(WF_PATH, 'utf8');
  // the comment block says this too; the assertions are what hold it
  const body = wf.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

  it('no secrets, no cloud credentials, no identity token', () => {
    expect(body).not.toMatch(/secrets\./);
    expect(body).not.toMatch(/id-token/);
    expect(body).not.toMatch(/google-github-actions|gcloud/);
  });

  it('no deploy, no migration, nothing that touches the real project', () => {
    expect(body).not.toMatch(/deploy\.ps1|run deploy|prisma:deploy|prisma migrate deploy/);
  });

  it('read-only permissions', () => {
    expect(wf).toMatch(/permissions:\s*\n\s*contents: read/);
  });
});
