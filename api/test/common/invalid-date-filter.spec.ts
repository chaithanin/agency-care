import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  InvalidDateFilter, invalidDateFields, invalidDateMessage, isInvalidDateError,
} from '../../src/common/invalid-date.filter';

/**
 * A date the server cannot read answers 400 and names the field, instead of a bare 500.
 *
 * #252 fixed the read side. The write side is the same defect and far wider: 258 handlers across 61
 * controllers take `@Body() body: any` or a `Record<...>`, which the global ValidationPipe skips
 * entirely — it only validates class-typed bodies — and about a hundred places turn a body field
 * into `new Date(...)`.
 *
 * The behaviour was established by experiment, not assumption. An Invalid Date handed to Prisma
 * throws `PrismaClientValidationError` CLIENT-SIDE, before any connection (it threw with the
 * database unreachable), and the message ends:
 *
 *     Invalid value for argument `dueDate`: Provided Date object is invalid. Expected Date.
 *
 * Three properties are what these tests exist for, and all three are easy to lose:
 *
 *   · it must not change a request that currently works — it only ever sees one that already
 *     failed, which is why it is a filter and not a hundred edits;
 *   · any OTHER PrismaClientValidationError must stay a loud 500, because those mean the arguments
 *     THIS server built were wrong, and blaming the caller would hide a bug here;
 *   · Prisma's message carries the server's absolute file path and an excerpt of the source around
 *     the call. It must never reach the caller.
 */

/** The real message, verbatim from the probe that established this. */
const REAL = `
Invalid \`p.task.create()\` invocation in
D:\\github\\agency-care\\api\\.tmp-date-probe2.js:4:22

  2 const p = new PrismaClient({ datasources: { db: { url: 'postgresql://u:p@127.0.0.1:1/none' } } });
  3 (async () => {
→ 4   try { await p.task.create({
        data: {
          title: "t",
          dueDate: new Date("Invalid Date")
                   ~~~~~~~~~~~~~~~~~~~~~~~~
        }
      })

Invalid value for argument \`dueDate\`: Provided Date object is invalid. Expected Date.`;

const validationError = (message: string) =>
  new Prisma.PrismaClientValidationError(message, { clientVersion: '5.22.0' });

function host(method = 'PATCH', url = '/api/tasks/abc') {
  const res = { statusCode: 0, body: null as unknown };
  const http = {
    getRequest: () => ({ method, originalUrl: url }),
    getResponse: () => ({
      status(code: number) { res.statusCode = code; return this; },
      json(payload: unknown) { res.body = payload; return this; },
    }),
  };
  return { sent: res, host: { switchToHttp: () => http } as never };
}

const filter = () => new InvalidDateFilter({ } as never);

afterEach(() => jest.restoreAllMocks());

describe('it recognises the real error, not a guess at it', () => {
  it('the verbatim production message is matched', () => {
    expect(isInvalidDateError(validationError(REAL))).toBe(true);
    expect(invalidDateFields(REAL)).toEqual(['dueDate']);
  });

  it('by TYPE as well as text — a plain Error carrying the same words is not it', () => {
    const impostor = new Error('Invalid value for argument `dueDate`: Provided Date object is invalid.');
    expect(isInvalidDateError(impostor)).toBe(false);
  });

  it('several bad dates in one request are all named, once each', () => {
    const msg = [
      'Invalid value for argument `startDate`: Provided Date object is invalid. Expected Date.',
      'Invalid value for argument `endDate`: Provided Date object is invalid. Expected Date.',
      'Invalid value for argument `startDate`: Provided Date object is invalid. Expected Date.',
    ].join('\n');
    expect(invalidDateFields(msg)).toEqual(['startDate', 'endDate']);
  });
});

describe('every other Prisma validation error is left exactly as it was', () => {
  it('a missing required field stays a 500 — that is a bug HERE, not the caller\'s fault', () => {
    const missing = `
Invalid \`p.task.create()\` invocation in /srv/api/dist/task/task.service.js:12:9

Argument \`title\` is missing.`;
    expect(isInvalidDateError(validationError(missing))).toBe(false);

    const f = filter();
    const sup = jest.spyOn(Object.getPrototypeOf(Object.getPrototypeOf(f)) as any, 'catch')
      .mockImplementation(() => undefined);
    const { sent, host: h } = host();
    f.catch(validationError(missing), h);
    // handed to Nest's own handling, and nothing of ours was written
    expect(sup).toHaveBeenCalledTimes(1);
    expect(sent.statusCode).toBe(0);
    expect(sent.body).toBeNull();
  });

  it('and a wrong type for a non-date argument does too', () => {
    const wrongType = 'Invalid value for argument `carryCount`: Provided String, expected Int.';
    expect(isInvalidDateError(validationError(wrongType))).toBe(false);
  });
});

describe('what the caller is told', () => {
  it('400, with the field named and nothing of the server in it', () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { sent, host: h } = host();
    filter().catch(validationError(REAL), h);

    expect(sent.statusCode).toBe(400);
    const body = sent.body as { statusCode: number; message: string; error: string };
    expect(body.statusCode).toBe(400);
    expect(body.error).toBe('Bad Request');
    expect(body.message).toContain('dueDate');
    expect(body.message).toContain('yyyy-mm-dd');

    // THE POINT: Prisma's message carries an absolute server path and a source excerpt.
    const serialised = JSON.stringify(sent.body);
    expect(serialised).not.toContain('D:\\\\github');
    expect(serialised).not.toContain('.tmp-date-probe');
    expect(serialised).not.toContain('PrismaClient');
    expect(serialised).not.toContain('invocation');
    expect(serialised).not.toContain('postgresql://');
    expect(serialised).not.toContain('~~~');
  });

  it('the REASON is logged, not just the file path — the reason is at the END of the message', () => {
    // The first version of this logged `message.slice(0, 300)`, which kept the server path and the
    // source excerpt and cut the reason off. That is a blank ERROR line, the thing
    // common/catch-cron.ts exists to stop; this test is what caught it.
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { host: h } = host('PATCH', '/api/tasks/abc');
    filter().catch(validationError(REAL), h);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain('PATCH /api/tasks/abc');
    expect(line).toContain('dueDate');
    expect(line).toContain('Provided Date object is invalid');
    expect(line).toContain('p.task.create()'); // which call, so the handler can be found
  });

  it('and the reason survives however long the source excerpt is', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const padded = REAL.replace(
      'Invalid value for argument',
      `${'// a very long source excerpt\n'.repeat(60)}Invalid value for argument`,
    );
    const { host: h } = host();
    filter().catch(validationError(padded), h);
    expect(String(warn.mock.calls[0][0])).toContain('Provided Date object is invalid');
  });

  it('a date error that names no argument still answers 400 rather than falling through', () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { sent, host: h } = host();
    filter().catch(validationError('Provided Date object is invalid. Expected Date.'), h);
    expect(sent.statusCode).toBe(400);
    expect((sent.body as { message: string }).message).toMatch(/not a real date/);
  });

  it('the wording is singular or plural as it should be', () => {
    expect(invalidDateMessage(['startDate'])).toContain('is not a real date');
    expect(invalidDateMessage(['startDate', 'endDate'])).toContain('are not real dates');
    expect(invalidDateMessage([])).toMatch(/A date in this request/);
  });
});

describe('it is actually installed', () => {
  const main = readFileSync(join(__dirname, '..', '..', 'src', 'main.ts'), 'utf8');

  it('registered globally, or it catches nothing at all', () => {
    expect(main).toMatch(/useGlobalFilters\(new InvalidDateFilter\(/);
  });

  it('after the ValidationPipe, which still answers for class-typed bodies', () => {
    // The pipe's own 400s are HttpExceptions and never reach here; this only matters for the
    // reader, who should not conclude the pipe was replaced.
    expect(main.indexOf('useGlobalPipes')).toBeLessThan(main.indexOf('useGlobalFilters'));
    expect(main).toMatch(/forbidNonWhitelisted: true/);
  });
});
