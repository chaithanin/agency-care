import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AdvertisingService } from './advertising.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('advertising-requests')
export class AdvertisingController {
  constructor(private readonly svc: AdvertisingService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query('stage') stage?: string, @Query('scope') scope?: string) {
    return this.svc.list(user, { stage, scope });
  }

  @Get(':id')
  get(@Param('id') id: string) { return this.svc.get(id); }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: any) { return this.svc.create(user, dto); }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.update(user, id, dto); }

  @Post(':id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.submit(user, id); }

  @Post(':id/approve')
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { note?: string }) { return this.svc.approve(user, id, body?.note); }

  @Post(':id/reject')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason: string }) { return this.svc.reject(user, id, body?.reason); }

  @Post(':id/status')
  status(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { stage: string }) { return this.svc.setStatus(user, id, body?.stage); }
}
