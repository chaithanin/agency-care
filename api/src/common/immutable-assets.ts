/**
 * A content-hashed build file can be cached forever; everything else must not be.
 *
 * Measured on production (31 Oct 2026): every file the frontend build emits is served with
 * `cache-control: public, max-age=0`, including the hashed ones.
 *
 *     GET /                              cache-control: public, max-age=0   <- correct
 *     GET /assets/index-CRrLwMfP.js      cache-control: public, max-age=0   <- immutable by name
 *
 * `max-age=0` means a conditional request for every chunk, every fresh session. The body is not
 * re-sent (the ETag answers 304), so this costs round trips rather than bandwidth — one per chunk,
 * to a service running a single instance, and most painfully on a phone.
 *
 * `index-CRrLwMfP.js` cannot go stale: Vite derives that suffix from the contents, so different
 * contents get a different name and `index.html` — which stays at `max-age=0` — is what points at
 * it. That is the whole argument for `immutable`, and it is why the test for this matches on the
 * HASH rather than on the directory.
 *
 * ── Why not simply "everything under /assets" ────────────────────────────────
 *
 * Because that would be true today and silently wrong later. All 184 files in the current build are
 * hashed, so a directory rule would behave identically — until somebody copies a plain
 * `assets/config.json` or `assets/logo.svg` into the build, at which point a year-long immutable
 * cache would pin a version that can never be corrected in any browser that fetched it. Keying on
 * the hash means such a file is simply served as it is now.
 */

/** One year, the maximum any cache is expected to honour. */
export const IMMUTABLE_MAX_AGE_SECONDS = 31_536_000;

export const IMMUTABLE_CACHE_CONTROL = `public, max-age=${IMMUTABLE_MAX_AGE_SECONDS}, immutable`;

/**
 * Does this served path name its own contents?
 *
 * Matches a file inside an `assets` directory whose basename ends in `-<hash>.<ext>`, with a hash of
 * at least eight characters from Vite's alphabet. Takes the filesystem path that `serve-static`
 * hands to `setHeaders`, so both separators are accepted.
 */
export function isImmutableAsset(path: string): boolean {
  return /[\\/]assets[\\/][^\\/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(path);
}
