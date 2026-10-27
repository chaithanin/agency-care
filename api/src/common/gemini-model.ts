/**
 * Which Gemini model this application calls — in one place.
 *
 * Three services call Gemini: analytics insights, conversation-log summaries and the social content
 * assistant. Each one wrote `GEMINI_MODEL' || 'gemini-2.5-flash'` out by hand, so the model id lived
 * in three files and could be changed in one of them. That is the defect this module exists to
 * remove; pinning the environment variable alone would have left the three literals in place.
 *
 * ## Why 3.8 Flash (owner, 2026-10-27: "ปัก GEMINI_MODEL เลย")
 *
 * Read off Google's own pages on the day, not from this repository's earlier notes, because those
 * notes disagreed with each other and were part of why this was worth doing:
 *
 *   · `gemini-2.5-flash` is NOT deprecated on the Gemini API, which is the surface this project
 *     actually uses — `deploy.ps1` sets `GEMINI_API_KEY` and never sets `GEMINI_VERTEX`, so the
 *     Vertex branch in `analytics.service.ts` is dead configuration. The audit's claim that the
 *     model was "retired 2026-10-20" came from the Google Cloud Enterprise Agent Platform page,
 *     a different surface. On the API, no shutdown date is announced.
 *   · But access to the 2.5 models is now LIMITED TO CALLERS WHO HAVE USED THEM BEFORE
 *     (release notes, 2026-09-18). That is a quieter risk than a retirement date: nothing warns
 *     you, and a key that falls outside the allowance simply stops working.
 *   · `gemini-3.8-flash` is stable and is what Google recommends for new work, with no such gate.
 *
 * ## What changing the model can break here
 *
 * Checked before switching rather than after. `analytics` asks for `responseMimeType:
 * 'application/json'` and parses the reply, but falls back to `{"insights":[]}` on a parse failure;
 * the other two take plain text with a null fallback. So the worst case is an empty insight list,
 * not a crash — which is what made this safe to do in one step.
 */

/** The model used when nothing is configured. Pinned in `deploy.ps1` for production. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

/** The id the 2.5-era code used. Kept only so the test can prove it is gone from the call sites. */
export const LEGACY_GEMINI_MODEL = 'gemini-2.5-flash';

type Getter = { get: (key: string) => unknown } | Record<string, string | undefined>;

/**
 * Read at call time, never captured at import, so a change to the environment variable is picked up
 * by a running instance. Accepts a Nest `ConfigService` or a plain env object, because two of the
 * three call sites have the service injected and one reads `process.env` directly.
 */
export function geminiModel(source: Getter = process.env): string {
  const raw = typeof (source as { get?: unknown }).get === 'function'
    ? (source as { get: (k: string) => unknown }).get('GEMINI_MODEL')
    : (source as Record<string, string | undefined>).GEMINI_MODEL;
  const id = String(raw ?? '').trim();
  return id || DEFAULT_GEMINI_MODEL;
}
