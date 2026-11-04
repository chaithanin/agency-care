import { readFileSync } from 'fs';
import { join } from 'path';
import { AppController } from '../../src/app.controller';
import { IS_PUBLIC_KEY } from '../../src/auth/guards';

/**
 * `/api/health` is how a canary is checked before any traffic moves.
 *
 * Two things have to hold, and each breaks the other's usefulness if it stops:
 *
 *   1. it stays UNAUTHENTICATED — a canary cannot be signed into, and this is also the URL the
 *      deploy warms 42 times;
 *   2. it names the build — without that, a server-only change is indistinguishable from the
 *      previous revision from outside, which is exactly the gap this endpoint was extended to
 *      close on 2026-11-04.
 *
 * The fallbacks are the point of most of these tests. A marker that vanishes when it is unset
 * turns a failed check into a passing one: a comparison of two revisions that are both missing
 * `commit` reads as "the same build" rather than "nothing was measured".
 */

const DEPLOY = readFileSync(join(__dirname, '../../../deploy.ps1'), 'utf8');

describe('/api/health stays reachable without a login', () => {
  it('IS marked @Public — the global JwtAuthGuard would otherwise 401 the warm-up', () => {
    const isPublic = Reflect.getMetadata(IS_PUBLIC_KEY, AppController.prototype.health);
    expect(isPublic).toBe(true);
  });

  it('still answers ok, so warming and uptime checks are unaffected', () => {
    const body = new AppController().health();
    expect(body.ok).toBe(true);
    expect(body.service).toBe('agency-care-api');
  });
});

describe('it names the build it is running', () => {
  const saved = { commit: process.env.COMMIT_SHA, revision: process.env.K_REVISION };
  afterEach(() => {
    if (saved.commit === undefined) delete process.env.COMMIT_SHA;
    else process.env.COMMIT_SHA = saved.commit;
    if (saved.revision === undefined) delete process.env.K_REVISION;
    else process.env.K_REVISION = saved.revision;
  });

  it('REPORTS the commit it was stamped with', () => {
    process.env.COMMIT_SHA = 'abc123def456';
    expect(new AppController().health().commit).toBe('abc123def456');
  });

  it('REPORTS the Cloud Run revision, which Cloud Run sets by itself', () => {
    process.env.K_REVISION = 'agency-care-01269-pey';
    expect(new AppController().health().revision).toBe('agency-care-01269-pey');
  });

  it('says "unknown" rather than omitting the field when nothing stamped it', () => {
    delete process.env.COMMIT_SHA;
    delete process.env.K_REVISION;
    const body = new AppController().health();
    // Present-and-"unknown", not absent: two revisions that both LACK the key compare equal, and
    // a check that compares them would pass while having measured nothing at all.
    expect(Object.keys(body)).toContain('commit');
    expect(Object.keys(body)).toContain('revision');
    expect(body.commit).toBe('unknown');
    expect(body.revision).toBe('unknown');
  });

  it('says "unknown" for an empty string too — an unset Cloud Run var arrives as ""', () => {
    process.env.COMMIT_SHA = '';
    expect(new AppController().health().commit).toBe('unknown');
  });
});

describe('deploy.ps1 is what stamps it, and it cannot stamp a lie', () => {
  it('STAMPS COMMIT_SHA from the git commit', () => {
    expect(DEPLOY).toMatch(/git rev-parse --short=12 HEAD/);
    expect(DEPLOY).toMatch(/\$ENV_VARS \+= ",COMMIT_SHA=\$SHA"/);
  });

  it('MARKS a build made from a tree with uncommitted changes', () => {
    // Without this a revision names a commit it was not built from, which is worse than no stamp
    // because it is believed.
    expect(DEPLOY).toMatch(/git status --porcelain/);
    expect(DEPLOY).toMatch(/-dirty/);
  });

  it('asks only about the paths the service is BUILT from', () => {
    // Unqualified, `git status --porcelain` counts the whole repository. The first stamped deploy
    // came out -dirty from a submodule pointer and some stray zips, none of which change what the
    // service does. A flag that is always on is not read, which is the state it was added to fix.
    expect(DEPLOY).toMatch(/\$DIRTY = \(& git status --porcelain -- \$BUILD_PATHS/);
  });

  it('counts every part of the workspace the image is built from', () => {
    // If a path that shapes the service is missing here, a real change to it ships silently as
    // clean — the failure that matters, and the opposite of the noisy one above.
    const block = DEPLOY.slice(DEPLOY.indexOf('$BUILD_PATHS = @('));
    const list = block.slice(0, block.indexOf(')'));
    for (const p of ['api', 'web', 'shared', 'package.json', 'pnpm-lock.yaml',
      'pnpm-workspace.yaml', 'Dockerfile', 'startup.sh', 'deploy.ps1', '.gcloudignore']) {
      expect(list).toContain(`"${p}"`);
    }
  });

  it('PRINTS what made it dirty, so the flag can be acted on', () => {
    // "-dirty" with nothing else told the reader a problem exists and not where.
    expect(DEPLOY).toMatch(/build inputs differ from HEAD/);
  });

  it('carries no comma, which would truncate every variable after it', () => {
    // deploy.ps1 passes all of ENV_VARS as ONE --set-env-vars string and gcloud splits it on
    // commas. A sha is hex and "-dirty" has none, so this is a guard against the value growing
    // into something that does.
    const line = DEPLOY.split('\n').find((l) => l.includes('COMMIT_SHA=$SHA'));
    expect(line).toBeDefined();
    expect(line!.replace('$ENV_VARS += ",COMMIT_SHA=$SHA"', '')).not.toContain(',');
  });

  it('is still ASCII only — a non-ASCII byte has broken this script before', () => {
    expect(DEPLOY).toMatch(/^[\x00-\x7F]*$/);
  });
});
