import { Controller, Get, Query, Res, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { WeComService } from './wecom.service';
import { Public } from '../auth/guards';

@Controller('wecom')
export class WeComController {
  private readonly logger = new Logger(WeComController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly db: PrismaService,
    private readonly wecom: WeComService,
    private readonly jwt: JwtService,
  ) {}

  /** OAuth callback — WeChat Work จะ redirect กลับมาพร้อม code + state(=link token) */
  @Public()
  @Get('oauth-callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Res() res: Response) {
    const appUrl = this.config.get<string>('APP_URL') ?? 'https://agency-care-1027220843311.asia-east2.run.app';
    const done = (ok: boolean, text: string) =>
      res.status(200).send(
        `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;text-align:center;padding:40px;color:#111">` +
        `<div style="font-size:48px">${ok ? '✅' : '❌'}</div><h2>${text}</h2>` +
        `<p><a href="${appUrl}/line-connection">Back to app</a></p></body>`,
      );
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; employeeId: string; purpose: string }>(state, {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      });
      if (payload.purpose !== 'wecom-link') throw new Error('bad purpose');
      const userId = await this.wecom.getUserIdByCode(code);
      if (!userId) return done(false, 'Could not read your WeChat Work ID. Please try again inside the WeChat Work app.');
      await this.db.employee.updateMany({ where: { wecomUserId: userId, NOT: { id: payload.employeeId } }, data: { wecomUserId: null } });
      await this.db.employee.update({ where: { id: payload.employeeId }, data: { wecomUserId: userId } });
      return done(true, 'WeChat Work linked successfully! You can close this page.');
    } catch (e) {
      this.logger.warn(`WeCom oauth-callback failed: ${String(e).slice(0, 120)}`);
      return done(false, 'Link expired or invalid. Open the app and try "Connect WeChat Work" again.');
    }
  }
}
