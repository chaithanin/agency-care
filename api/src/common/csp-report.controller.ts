import { Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/guards';
import { CspReportLog, parseCspReports } from './csp-report';

/**
 * Where the browser sends what the report-only CSP would have blocked (csp-report.ts).
 *
 * Public: a browser sends these with no Authorization header, from the sign-in page too. It reads
 * nothing and writes nothing but a log line, answers 204 to anything, and the global rate limit
 * plus the 64 KB body cap in main.ts bound what a stranger can make it do.
 */
@Controller('csp-report')
export class CspReportController {
  private readonly logger = new Logger('CSP');
  private readonly log = new CspReportLog();

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 120 } })
  @Post()
  @HttpCode(204)
  report(@Body() body: unknown): void {
    for (const v of parseCspReports(body)) {
      const line = this.log.record(v);
      if (line) this.logger.warn(line);
    }
  }
}
