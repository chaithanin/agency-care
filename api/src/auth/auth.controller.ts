import { Body, Controller, Delete, Get, Ip, Param, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto, RefreshDto } from './dto/login.dto';
import { Public, Roles } from './guards';
import { CurrentUser } from '../common/current-user.decorator';
import { ExternalAllowed } from '../common/external-access.guard';

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  // login เข้มกว่า: 10 ครั้ง/นาที ต่อ IP
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post('login')
  login(@Body() dto: LoginDto, @Ip() ip: string) {
    return this.auth.login(dto.email, dto.password, ip);
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  // An agency account must be able to ask who it is — the only authenticated /auth route it needs.
  @ExternalAllowed()
  @Get('me')
  me(@CurrentUser('id') userId: string) {
    return this.auth.me(userId);
  }

  @Patch('switch-role')
  switchRole(@CurrentUser('id') userId: string, @Body('role') role: string) {
    return this.auth.switchRole(userId, role);
  }

  @Get('line-link-token')
  getLineLinkToken(@CurrentUser('id') userId: string) {
    return this.auth.generateLineLinkToken(userId);
  }

  @Public()
  @Post('link-line')
  linkLine(@Body() body: { token: string; lineUserId?: string; pictureUrl?: string; idToken?: string }) {
    return this.auth.linkLine(body.token, body.lineUserId, body.pictureUrl, body.idToken);
  }

  @Delete('unlink-line')
  unlinkLine(@CurrentUser('id') userId: string) {
    return this.auth.unlinkLine(userId);
  }

  @Get('telegram-link-token')
  getTelegramLinkToken(@CurrentUser('id') userId: string) {
    return this.auth.generateTelegramLinkToken(userId);
  }

  @Delete('unlink-telegram')
  unlinkTelegram(@CurrentUser('id') userId: string) {
    return this.auth.unlinkTelegram(userId);
  }

  @Get('whatsapp-link-token')
  getWhatsAppLinkToken(@CurrentUser('id') userId: string) {
    return this.auth.generateWhatsAppLinkToken(userId);
  }

  @Delete('unlink-whatsapp')
  unlinkWhatsApp(@CurrentUser('id') userId: string) {
    return this.auth.unlinkWhatsApp(userId);
  }

  @Get('wecom-link-url')
  getWeComLinkUrl(@CurrentUser('id') userId: string) {
    return this.auth.generateWeComLinkUrl(userId);
  }

  @Delete('unlink-wecom')
  unlinkWeCom(@CurrentUser('id') userId: string) {
    return this.auth.unlinkWeCom(userId);
  }

  @Post('impersonate/:targetId')
  @Roles('admin', 'super_admin')
  impersonate(@CurrentUser('id') adminId: string, @Param('targetId') targetId: string) {
    return this.auth.impersonate(adminId, targetId);
  }
}
