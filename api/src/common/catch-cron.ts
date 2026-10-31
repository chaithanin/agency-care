import { Logger } from '@nestjs/common';
import { describeError } from './swallow';
import { claimCronRun, registerCronJob } from './cron-lock';

/**
 * The decorator every scheduled job carries. It does two things, and the second one was added
 * later: it reports what went wrong, and it stops a second instance running the same tick.
 *
 * ── Why both live here ───────────────────────────────────────────────────────
 *
 * Because the reason given below for putting the error handling in one decorator is the same
 * reason the once-per-tick rule belongs in it. There is exactly one list of scheduled jobs that is
 * guaranteed complete — the one `cron-errors.spec.ts` enforces, where every `@Cron` handler must
 * be decorated here. A separate `@RunOnce()` would be a second list, and the job that forgot it
 * would send twice in silence. See common/cron-lock.ts for what that silence cost on 31 Oct 2026.
 *
 * ── Make a scheduled job say what went wrong (owner's decision, 2026-10-08) ──
 *
 * Found by sweeping production logs: **`[Scheduler] PrismaClientKnownRequestError:` sixty times in
 * fourteen days, with nothing after the colon.** An ERROR line that names no job, no reason and no
 * record is unactionable — and it is logged at the one severity an alert selects on.
 *
 * It is not one bad job. 48 distinct Bangkok times across 60 events, spread over the whole day with
 * no clustering: it is whichever cron happens to run while the database is busy (this instance is
 * an f1-micro with a one-connection pool). So the gap is structural — **37 of 56 `@Cron` handlers
 * had no try/catch** — and anything that throws out of one of them lands in the same blank line.
 *
 * The blank message comes from `@nestjs/schedule`'s own `new Logger('Scheduler')`, which logs the
 * error object and nothing else. That cannot be improved from here, so the error has to be caught
 * before it reaches the library.
 *
 * ── Why a decorator and not 37 try/catch blocks ───────────────────────────────
 *
 * One place holds the message, so every job reports the same way and a new job gets it by adding
 * one line. The alternative was the same six lines written out 37 times, where the thirty-eighth
 * would be forgotten — which is how this started. `cron-errors.spec.ts` therefore asserts that
 * EVERY `@Cron` handler is either decorated here or has its own try/catch, so the next one cannot
 * slip through silently.
 *
 * ── What it does and does not do ──────────────────────────────────────────────
 *
 * It logs and then STOPS the error, which is right for a scheduled run: the job's next tick will
 * try again, and a throw would only reach the library's blank line. It is therefore for `@Cron`
 * handlers alone — never put it on a method a controller calls, because an API caller must see its
 * own failure rather than a silent `undefined`, and because the lease would answer "already ran"
 * to a person pressing a button. Checked, at the time the lease was added: no controller and no
 * other service calls any method decorated here; every one of them is reached only by `@Cron`.
 *
 * The message carries the class and method names, so the log says which job failed even though the
 * library's context says only "Scheduler". It uses the service's own `logger` when it has one, so
 * the line keeps the context that service already logs under, and `describeError` because an error
 * with an empty `message` is exactly the case that produced the blank lines.
 */

const fallback = new Logger('Cron');

/** How often the job this decorates is scheduled. Everything here runs at most once a minute. */
const DEFAULT_EVERY_SECONDS = 60;

export interface CatchCronOptions {
  /**
   * The job's own interval, for jobs that run more often than once a minute. The lease holds other
   * instances off for HALF of it, so this must not be shorter than the real schedule: a value
   * below the true interval lets a duplicate through, and one far above it swallows a tick.
   */
  everySeconds?: number;
}

export function CatchCron(options: CatchCronOptions = {}): MethodDecorator {
  const holdMs = Math.max(1, (options.everySeconds ?? DEFAULT_EVERY_SECONDS) * 1000) / 2;

  return (target: object, key: string | symbol, descriptor: PropertyDescriptor): PropertyDescriptor => {
    const original = descriptor.value;
    // Not a method (a getter, or a property) — leave it exactly as it was rather than break it.
    if (typeof original !== 'function') return descriptor;

    const where = `${target?.constructor?.name ?? 'Cron'}.${String(key)}`;
    // Collected as the class is defined, so the health view has the complete list of scheduled
    // jobs without anybody maintaining one. See cron-lock.ts.
    registerCronJob(where);

    descriptor.value = async function wrapped(this: Record<string, unknown>, ...args: unknown[]) {
      // Another instance of another revision already ran this tick. Returning `undefined` is what
      // a skipped run looks like to the scheduler, which ignores the value either way.
      if (!(await claimCronRun(where, holdMs))) return undefined;
      try {
        return await original.apply(this, args);
      } catch (e) {
        // The service's own logger keeps the context it already logs under; `instanceof` rather
        // than a duck-type check so a field that merely happens to be called `logger` is ignored.
        const log = this?.logger instanceof Logger ? this.logger : fallback;
        log.error(`${where} failed: ${describeError(e)}`);
        return undefined;
      }
    };
    return descriptor;
  };
}
