import { ArgumentsHost, Catch, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/**
 * A date the server cannot read answers 400 and says which field, instead of a bare 500.
 *
 * ## Why this is a filter and not a hundred edits
 *
 * #252 fixed the read side: sixteen list endpoints turned `?to=garbage` into a 500 because the app
 * has no exception filter at all. The write side is the same defect and much wider — **258 handlers
 * across 61 controllers take `@Body() body: any` or a `Record<...>`, which the global
 * ValidationPipe skips entirely** (it only validates class-typed bodies), and about a hundred
 * places turn a body field into a `new Date(...)`. Converting those to DTOs is a refactor with a
 * live-traffic risk of its own: `forbidNonWhitelisted` is on, so a DTO that forgets a field the
 * frontend already sends starts rejecting a request that works today.
 *
 * This fixes the whole class in one place and **cannot break a request that currently works**,
 * because it only ever changes the response to a request that already fails. That property is the
 * reason for its shape — the same reason the cron lease fails open.
 *
 * ## How it knows, without guessing
 *
 * Established by experiment rather than assumption. An `Invalid Date` handed to Prisma throws
 * `PrismaClientValidationError` **client-side, before any connection** — it threw with the database
 * unreachable — and the message ends:
 *
 *     Invalid value for argument `dueDate`: Provided Date object is invalid. Expected Date.
 *
 * So the case is identified by the error's TYPE plus that exact sentence, and the field name comes
 * out of the message. Any other `PrismaClientValidationError` — a missing required field, a wrong
 * type — is left exactly as it was: those mean the arguments this server built were wrong, which is
 * a bug here and must stay a loud 500 rather than be blamed on the caller.
 *
 * ## What is NOT sent to the caller
 *
 * Prisma's message carries the server's absolute file path and an excerpt of the source around the
 * call. Nest's default handler never shows it, and neither does this: the reply is built from the
 * argument name alone. The full message is logged, so a genuine bug stays visible on the server.
 *
 * ## Known gap, left deliberately
 *
 * A bad date that never reaches Prisma still fails differently — `new Date('x').toISOString()`
 * throws `RangeError: Invalid time value`, and that same error can come from the server's own date
 * arithmetic, where 400 would be a lie. Narrowing it needs a per-site change, so it is left.
 */

const INVALID_DATE = 'Provided Date object is invalid';
const ARGUMENT = /Invalid value for argument `([A-Za-z0-9_]+)`: Provided Date object is invalid/g;

/** The field names Prisma named, in order, without duplicates. Empty if it named none. */
export function invalidDateFields(message: string): string[] {
  const out: string[] = [];
  for (const m of message.matchAll(ARGUMENT)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

export function isInvalidDateError(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientValidationError && String(e.message).includes(INVALID_DATE);
}

/** What the caller is told. Never includes Prisma's message, which carries server paths. */
export function invalidDateMessage(fields: string[]): string {
  if (!fields.length) return 'A date in this request is not a real date. Send dates as yyyy-mm-dd.';
  const list = fields.join(', ');
  const verb = fields.length === 1 ? 'is not a real date' : 'are not real dates';
  return `${list} ${verb}. Send dates as yyyy-mm-dd, or leave the field out to clear it.`;
}

/** `prisma.task.create()` — the first line names the call, which is what locates the handler. */
export function callSiteOf(message: string): string {
  return /Invalid `([^`]+)` invocation/.exec(message)?.[1] ?? 'a Prisma call';
}

/**
 * Every "Invalid value for argument ..." sentence, which is where Prisma puts the reason — at the
 * END of the message, after the source excerpt.
 */
export function reasonsOf(message: string): string {
  const reasons = [...message.matchAll(/Invalid value for argument[^\n]*/g)].map((m) => m[0].trim());
  return reasons.length ? reasons.join(' ') : message.replace(/\s+/g, ' ').trim().slice(-200);
}

@Catch(Prisma.PrismaClientValidationError)
export class InvalidDateFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('InvalidDate');

  catch(exception: Prisma.PrismaClientValidationError, host: ArgumentsHost) {
    if (!isInvalidDateError(exception)) {
      // Not a date: a missing or mistyped argument this server built. Nest's own handling, so the
      // 500 stays exactly as loud as it is today.
      return super.catch(exception, host);
    }

    const raw = String(exception.message);
    const fields = invalidDateFields(raw);
    const req = host.switchToHttp().getRequest();
    // The call site first, then the REASON. Not a flat truncation of the message: Prisma puts the
    // "Invalid value for argument" sentence LAST, after a source excerpt, so cutting the message at
    // a fixed length logs the file path and throws the reason away — a blank ERROR line of the kind
    // common/catch-cron.ts was written to stop. My own test caught this.
    this.logger.warn(
      `${req?.method ?? '?'} ${req?.originalUrl ?? req?.url ?? '?'} sent an unreadable date`
      + `${fields.length ? ` (${fields.join(', ')})` : ''}`
      + ` — ${callSiteOf(raw)}: ${reasonsOf(raw)}`,
    );

    const res = host.switchToHttp().getResponse();
    return res.status(400).json({
      statusCode: 400,
      message: invalidDateMessage(fields),
      error: 'Bad Request',
    });
  }
}
