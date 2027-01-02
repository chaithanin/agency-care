import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { PushService } from './push.service';

interface ReqUser { user: { id: string } }

@Controller('push')
export class PushController {
  constructor(private readonly svc: PushService) {}

  // public key is safe to expose (used by browser to subscribe)
  @Get('vapid-public-key')
  vapidKey() {
    return { key: this.svc.publicKey };
  }

  @Post('subscribe')
  @UseGuards(JwtAuthGuard)
  subscribe(@Req() req: ReqUser, @Body() body: { subscription: any; userAgent?: string }) {
    return this.svc.subscribe(req.user.id, body.subscription, body.userAgent);
  }

  @Post('unsubscribe')
  @UseGuards(JwtAuthGuard)
  unsubscribe(@Body() body: { endpoint: string }) {
    return this.svc.unsubscribe(body.endpoint);
  }

  // let a user fire a test push to their own devices - at any hour: they asked for it just now
  @Post('test')
  @UseGuards(JwtAuthGuard)
  test(@Req() req: ReqUser) {
    return this.svc.sendToUser(req.user.id, {
      title: 'Test notification 🔔',
      body: 'Push notifications are working — you will receive new task alerts on mobile',
      link: '/notifications',
      requireInteraction: true,
    }, { anyTime: true });
  }
}
