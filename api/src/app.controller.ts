import { Controller, Get } from '@nestjs/common';
import { Public } from './auth/guards';

/**
 * Liveness, and which build is answering.
 *
 * ## Why the build markers are here and not behind a login
 *
 * A canary takes 0% of traffic and cannot be signed into, so everything that verifies one has to
 * work unauthenticated. For a change with a visible frontend that is easy — the bundle filename
 * differs. For a change that is only server-side it was not possible at all: on 2026-11-04 a
 * deploy that added a guard to one controller left the bundle byte-identical, added no route, and
 * changed no unauthenticated response, so the only evidence that the new code was on the revision
 * was the image digest (which proves a build happened, not what went into it).
 *
 * `commit` and `revision` make that a measurement instead of an assumption: ask the canary's own
 * URL, ask production, compare. The repository is private, so the sha tells an outsider nothing
 * they could use, and `revision` is already in the hostname of every canary.
 *
 * ## Read the values honestly
 *
 * `commit` is `'unknown'` when `COMMIT_SHA` is unset — a local run, or a deploy by something that
 * does not stamp it. It must stay visible rather than being omitted or faked: a marker that
 * quietly disappears turns a failed check into a passing one.
 *
 * A `-dirty` suffix means the build came from a working tree with uncommitted changes, so the sha
 * names where it STARTED and not what was built. `deploy.ps1` appends it. Treat a dirty stamp as
 * "this revision's source is not in git" — which is a reason to look, not a reason to stop.
 */
@Controller()
export class AppController {
  @Public()
  @Get('health')
  health() {
    return {
      ok: true,
      service: 'agency-care-api',
      // Set by deploy.ps1 from `git rev-parse --short=12 HEAD`, plus `-dirty` when the tree was not clean.
      commit: process.env.COMMIT_SHA || 'unknown',
      // Set by Cloud Run itself on every revision — no deploy change needed, and it cannot be stale.
      revision: process.env.K_REVISION || 'unknown',
    };
  }
}
