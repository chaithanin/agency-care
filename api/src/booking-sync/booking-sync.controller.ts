import { Body, Controller, Delete, Get, HttpCode, Ip, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Public, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { BookingSyncService, SyncKind } from './booking-sync.service';
import { BookingSsoService } from './booking-sso.service';
import { portalEnabled, syncEnabled } from './booking-sso.rules';

class RunDto {
  @IsIn(['agency_users', 'projects']) kind!: SyncKind;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
class LinkDto { @IsString() @MaxLength(64) code!: string }
class ExchangeDto { @IsString() @MaxLength(4000) ticket!: string }

/** Administrators: see the sync, run it, link projects to Booking's codes. */
@Roles('admin', 'super_admin')
@Controller('booking-sync')
export class BookingSyncController {
  constructor(private readonly sync: BookingSyncService) {}

  @Get('status')
  async status() {
    return {
      keyConfigured: this.sync.configured,
      scheduledSyncEnabled: syncEnabled(),
      agencyPortalEnabled: portalEnabled(),
      recentRuns: await this.sync.recentRuns(10),
    };
  }

  /** `dryRun: true` reads Booking and says what it WOULD do; nothing is written (the run itself is recorded). */
  @Post('run')
  run(@CurrentUser() user: RequestUser, @Body() dto: RunDto) {
    return this.sync.run(dto.kind, { dryRun: dto.dryRun, actorId: user.id });
  }

  @Get('runs')
  runs(@Query('limit') limit?: string) {
    return this.sync.recentRuns(limit ? Number(limit) : 20);
  }

  @Get('projects')
  projects() {
    return this.sync.projects();
  }

  @Post('projects/:id/link')
  link(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: LinkDto) {
    return this.sync.linkProject(id, dto.code, user.id);
  }

  @Delete('projects/:id/link')
  unlink(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.sync.unlinkProject(id, user.id);
  }
}

/** The one door an agency account comes in by. Public: it has no session yet; the ticket is the proof. */
@Controller('auth/sso/booking')
export class BookingSsoController {
  constructor(private readonly sso: BookingSsoService) {}

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @HttpCode(200)
  @Post('exchange')
  exchange(@Body() dto: ExchangeDto, @Ip() ip: string) {
    return this.sso.exchange(dto.ticket, ip);
  }
}
