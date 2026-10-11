/**
 * Telling a REFUSAL apart from a failure (2026-10-11).
 *
 * A 403 is not an error to retry or hide - it is an answer, and the server already words it well
 * ("You can only access agencies assigned to you"). Swallowing it leaves an empty dropdown with
 * nothing on screen to explain it, which is the shape of fault that took three days to notice the
 * last time: the page opened, and one panel inside it quietly refused.
 *
 * Kept in its own file, away from `client.ts`, because `client.ts` builds an axios instance from
 * `import.meta.env` at module load and therefore cannot be imported by a test. This is pure.
 */

type MaybeAxiosError = {
  response?: { status?: number; data?: { message?: string | string[] } };
};

/** What to say when the server refused but did not say why. Still better than "An error occurred". */
const GENERIC = 'You do not have access to this.';

/**
 * The server's own wording when a request was refused, or null for anything else.
 *
 * Use it in a `catch` so a refusal can be SHOWN while a real error is still handled as an error.
 * 401 is deliberately NOT a refusal: that is the session expiring, and it is handled centrally.
 */
export function refusalMsg(e: unknown): string | null {
  const err = e as MaybeAxiosError | null | undefined;
  if (err?.response?.status !== 403) return null;
  const m = err.response.data?.message;
  if (Array.isArray(m)) return m.length ? m.join(', ') : GENERIC;
  return m ?? GENERIC;
}
