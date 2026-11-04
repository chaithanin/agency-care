import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * What gets uploaded to Cloud Build, pinned.
 *
 * `.gcloudignore` has two ways to be wrong and only one of them is noticeable.
 *
 * Excluding too little is the quiet, expensive kind: `agency-mobile` was shipping 24MB to every
 * deploy — 449MB on disk, most of it caught by the node_modules and dist rules — for a directory
 * no part of the build or the running service reads.
 *
 * Excluding too much is the loud kind, and this repository has already paid for it once: an
 * unanchored `booking/` also matched `api/src/booking/`, and the build died on
 * `Cannot find module ./booking/booking.module`. That is why the entries are anchored, and why
 * the second half of this file checks that nothing the build needs has been excluded.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const IGNORE = readFileSync(repo('.gcloudignore'), 'utf8');
const DOCKERFILE = readFileSync(repo('Dockerfile'), 'utf8');
const lines = IGNORE.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

describe('it keeps out what the build does not need', () => {
  it('EXCLUDES the mobile app — 24MB per deploy, referenced by nothing', () => {
    expect(lines).toContain('/agency-mobile/');
  });

  it('EXCLUDES operator scripts, which name secrets and never run in the image', () => {
    expect(lines).toContain('/*.ps1');
  });

  it('still excludes the things it already did', () => {
    for (const rule of ['node_modules/', '**/node_modules/', 'dist/', '.env', '/booking/', '/*.zip']) {
      expect(lines).toContain(rule);
    }
  });

  it('ANCHORS the root-only rules, so they cannot match a path inside api/src', () => {
    // The booking lesson: `booking/` unanchored also matched api/src/booking/ and broke the build.
    for (const rule of ['/booking/', '/agency-mobile/', '/*.zip', '/*.ps1']) {
      expect(rule.startsWith('/')).toBe(true);
      expect(lines).toContain(rule);
    }
  });
});

describe('it does not keep out what the build DOES need', () => {
  // The failure that is expensive and silent runs the other way: a rule that swallows a build
  // input fails the deploy, or worse, produces an image missing a file nobody notices.
  const NEEDED = ['api', 'web', 'shared', 'package.json', 'pnpm-lock.yaml',
    'pnpm-workspace.yaml', 'Dockerfile', 'startup.sh'];

  it.each(NEEDED)('does not exclude %s', (name) => {
    for (const rule of lines) {
      if (rule.startsWith('!')) continue;
      const bare = rule.replace(/^\//, '').replace(/\/$/, '');
      expect(bare).not.toBe(name);
    }
  });

  it('leaves the entrypoint and the image recipe in place, since the image runs them', () => {
    expect(DOCKERFILE).toMatch(/COPY startup\.sh/);
    expect(lines).not.toContain('/startup.sh');
    expect(lines).not.toContain('*.sh');
  });

  it('the Dockerfile still needs nothing that is now excluded', () => {
    // If a .ps1 or the mobile app ever becomes a build input, this is the line that has to change
    // first — and it would fail here rather than at 3am in Cloud Build.
    expect(DOCKERFILE).not.toMatch(/\.ps1/);
    expect(DOCKERFILE).not.toMatch(/agency-mobile/);
  });
});
