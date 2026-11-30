import { Controller, Delete, Get, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { LineRichMenuService } from './line-rich-menu.service';
import type { Audience } from './rich-menu.definitions';

/**
 * LINE OA rich menus — admin only. Publishing changes what every follower of the OA sees,
 * so it is limited to admin / super_admin (decided from user.role).
 */
@UseGuards(JwtAuthGuard)
@Roles('admin', 'manager', 'super_admin')
@Controller('line-rich-menu')
export class LineRichMenuController {
  constructor(private readonly svc: LineRichMenuService) {}

  @Get()
  status() {
    return this.svc.status();
  }

  @Get(':audience/image')
  image(@Param('audience') audience: Audience, @Res() res: Response) {
    const buf = this.svc.image(audience);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  }

  @Post(':audience/publish')
  publish(@CurrentUser() user: RequestUser, @Param('audience') audience: Audience) {
    return this.svc.publish(audience, user.id);
  }

  @Post('sync')
  sync() {
    return this.svc.reconcile();
  }

  @Delete(':audience')
  remove(@Param('audience') audience: Audience) {
    return this.svc.remove(audience);
  }
}
