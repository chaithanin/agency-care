import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { HomeService } from './home.service';

interface ReqUser { user: { id: string } }

@Controller('home')
@UseGuards(JwtAuthGuard)
export class HomeController {
  constructor(private readonly svc: HomeService) {}

  @Get('feed')
  feed(@Req() req: ReqUser, @Query() q: any) {
    return this.svc.feed(req.user.id, q);
  }

  /** รายละเอียดของรายการใน Activity Feed — เปิดเป็น popup ตอนคลิก */
  @Get('feed/:id')
  feedDetail(@Param('id') id: string) {
    return this.svc.feedDetail(id);
  }

  @Get('performance-week')
  performance(@Req() req: ReqUser) {
    return this.svc.performanceWeek(req.user.id);
  }

  @Get('summary')
  summary(@Req() req: ReqUser) {
    return this.svc.summary(req.user.id);
  }

  @Get('overdue')
  overdue(@Req() req: ReqUser) {
    return this.svc.overdue(req.user.id);
  }

  @Get('leaderboard')
  leaderboard(@Req() req: ReqUser, @Query('metric') metric = 'activity') {
    return this.svc.leaderboard(metric, req.user.id);
  }

  @Get('pending-replies')
  pendingReplies(@Req() req: ReqUser) {
    return this.svc.pendingReplies(req.user.id);
  }

  @Get('team')
  team(@Query('teamId') teamId?: string, @Query('role') role?: string) {
    return this.svc.team({ teamId, role });
  }
}
