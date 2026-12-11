import { Body, Controller, Get, Headers, HttpCode, Ip, Post } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser, type RequestUser } from '../common/current-user.decorator';
import { AllowReadOnly } from '../auth/guards';
import { DataNoticeService } from './data-notice.service';

export class AcceptDataNoticeDto {
  /** Which version of the words the browser showed (web/src/components/DataNoticeGate.tsx). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  version?: string;
}

/**
 * The daily data-property warning (owner, 2026-12-10). Every signed-in account, no role needed:
 * the warning is for everybody who can see company data.
 */
@Controller('data-notice')
export class DataNoticeController {
  constructor(private readonly notice: DataNoticeService) {}

  /** Has the person at the keyboard accepted today's warning? The day is Asia/Bangkok's. */
  @Get('today')
  today(@CurrentUser() user: RequestUser) {
    return this.notice.today(user);
  }

  /**
   * Accept today's warning. A read-only account must be able to make this one write, or it could
   * never get past the warning.
   */
  @Post('accept')
  @HttpCode(200)
  @AllowReadOnly()
  accept(
    @CurrentUser() user: RequestUser,
    @Body() dto: AcceptDataNoticeDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    return this.notice.accept(user, { ip, userAgent, version: dto?.version });
  }
}
