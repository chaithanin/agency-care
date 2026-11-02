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

/**
 * Something printable for any thrown value — never an empty string (2026-10-07).
 *
 * Found in production: `[GalleryAlarmScheduler] appointment alarm run failed:` and nothing after the
 * colon. Twice. The code was `${(e as Error).message}`, which is correct-looking and produces
 * NOTHING when the thrown Error carries an empty message — and for a scheduled job the log line is
 * the only record that exists. A failure that cannot be described cannot be investigated, which
 * makes it worse than one that was never caught.
 *
 * The version of this helper written earlier the same day had the same hole: `e instanceof Error ?
 * e.message : String(e)` returns '' for `new Error()`. So it falls back in order — the message, the
 * error's name, the first line of its stack, the constructor's name, the stringified value — and
 * ends at a literal rather than at nothing.
 */
export function describeError(e: unknown, max = 200): string {
  const pick = (): string => {
    if (e instanceof Error) {
      if (e.message?.trim()) return e.message;
      if (e.name?.trim() && e.name !== 'Error') return e.name;
      const firstStackLine = String(e.stack ?? '').split('\n')[0]?.trim();
      if (firstStackLine) return firstStackLine;
      return e.constructor?.name || 'Error';
    }
    if (e === null) return 'null';
    if (e === undefined) return 'undefined';
    if (typeof e === 'object') {
      const s = String((e as { message?: unknown }).message ?? '').trim();
      if (s) return s;
      try {
        const json = JSON.stringify(e);
        if (json && json !== '{}') return json;
      } catch { /* circular — fall through to the constructor name */ }
      return (e as object).constructor?.name || 'object';
    }
    const s = String(e).trim();
    return s || typeof e;
  };
  /**
   * Collapsed to ONE line before truncating (2026-11-02).
   *
   * Prisma's messages begin with a newline — `\nInvalid \`prisma.$executeRawUnsafe()\` invocation:\n
   * Can't reach database server at ...`. A log line ending in a newline is split by Cloud Logging
   * into separate entries, and the continuation entries contain none of the words the first one
   * does. So this, in production on 31 Oct:
   *
   *     WARN [CronLock] ... running it anyway: PrismaClientKnownRequestError:
   *
   * looked like the blank line this helper exists to prevent, and the reason — a transient
   * `Can't reach database server` — was two entries further down where a query filtered on
   * "CronLock" could never find it. It cost me a wrong diagnosis before I read the raw payload.
   *
   * Collapsing also stops the 200-character budget being spent on leading whitespace.
   */
  return pick().replace(/\s+/g, ' ').trim().slice(0, max);
}

const reason = (e: unknown) => describeError(e);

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
