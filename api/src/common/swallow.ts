/**
 * Swallowing a failed query, but leaving a trace (2026-10-06).
 *
 * Nineteen counts across ten services ended in `.catch(() => 0)`. That is deliberate and worth
 * keeping: several of them read tables that do not exist in an older database, and a dashboard that
 * refuses to load because one module has not been deployed yet is worse than one that shows a zero.
 *
 * What was missing is the trace. A zero from a failed query and a real zero look identical on the
 * screen AND in the log, so "the dashboard says nobody did anything today" had no way to be
 * investigated. Nothing changes about the value returned; the difference is that the failure now
 * says so.
 *
 * The three sites that gated someone's WORK rather than a figure were fixed differently, in
 * VisitService and VisitWorkflowService: there the swallowed failure is kept as `null`, meaning
 * "could not tell", and the gate fails open rather than telling a person to redo work they had
 * already done. A figure can be zero; a decision cannot.
 */

/** Just enough of a logger to be callable and to be faked in a test. */
export interface WarnLogger {
  warn(message: string): void;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * A catch handler that reports 0 and says why.
 *
 *   const n = await this.prisma.thing.count(...).catch(zeroOnError(this.logger, 'construction rounds'));
 *
 * `what` names the figure, not the query, because the log is read by whoever is wondering why a
 * number on a screen looks wrong.
 */
export function zeroOnError(logger: WarnLogger, what: string): (e: unknown) => number {
  return (e: unknown) => {
    logger.warn(`${what}: could not be counted, reporting 0 — ${reason(e)}`);
    return 0;
  };
}

/**
 * The same for a lookup that falls back to null.
 *
 * Only for values that are DISPLAYED. If the result decides whether someone may do something, keep
 * the three states apart and fail open deliberately — see the note above.
 */
export function nullOnError<T = null>(logger: WarnLogger, what: string): (e: unknown) => T | null {
  return (e: unknown) => {
    logger.warn(`${what}: could not be read, reporting nothing — ${reason(e)}`);
    return null;
  };
}
