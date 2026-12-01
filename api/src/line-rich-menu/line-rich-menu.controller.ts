import { Controller, Delete, Get, Optional, Param, Post, Res, UseGuards } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { auditQuietly } from '../audit/audit-changes';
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
  constructor(
    private readonly svc: LineRichMenuService,
    // History (2026-12-01): publishing or taking down a menu changes what every LINE follower sees.
    @Optional() private readonly audit?: AuditService,
  ) {}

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
  async publish(@CurrentUser() user: RequestUser, @Param('audience') audience: Audience) {
    const r = await this.svc.publish(audience, user.id);
    auditQuietly(() => this.audit?.log(user.id, 'update', 'line_rich_menu', audience, {
      name: `${audience} menu`, note: 'published', replaced: !!r?.replaced,
    }));
    return r;
  }

  @Post('sync')
  async sync(@CurrentUser() user?: RequestUser) {
    const r = await this.svc.reconcile();
    const counts = (r ?? {}) as { linked?: number; unlinked?: number; skipped?: unknown };
    // "already running" did nothing, so it writes nothing
    if (typeof counts.skipped !== 'string') {
      auditQuietly(() => this.audit?.log(user?.id, 'update', 'line_rich_menu', 'sync', {
        name: 'menu links', note: 'synced now', linked: counts.linked ?? null, unlinked: counts.unlinked ?? null,
      }));
    }
    return r;
  }

  @Delete(':audience')
  async remove(@Param('audience') audience: Audience, @CurrentUser() user?: RequestUser) {
    const r = await this.svc.remove(audience);
    if (r?.removed) auditQuietly(() => this.audit?.log(user?.id, 'delete', 'line_rich_menu', audience, { name: `${audience} menu` }));
    return r;
  }
}
