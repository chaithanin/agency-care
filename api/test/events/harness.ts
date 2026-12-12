import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import { CanActivate, ExecutionContext, Injectable, INestApplication } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import { IS_PUBLIC_KEY, RolesGuard } from '../../src/auth/guards';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuditService } from '../../src/audit/audit.service';
import { LineService } from '../../src/notification/line.service';
import { applyEventsMigrations } from '../../src/events/events.migrations';
import { EventsController } from '../../src/events/events.controller';
import { EventsSalesController } from '../../src/events/sales.controller';
import { EventsPublicController } from '../../src/events/public.controller';
import { EventsService } from '../../src/events/events.service';
import { RegistrationService } from '../../src/events/registration.service';
import { CheckinService } from '../../src/events/checkin.service';
import { TicketsService } from '../../src/events/tickets.service';
import { EventsNotifyService } from '../../src/events/notify.service';
import { InvitationsService } from '../../src/events/invitations.service';
import { EventsReportsService } from '../../src/events/reports.service';

/** Test-only authentication: the caller is whatever JSON the `x-test-user` header carries (absent = anonymous). Real RolesGuard + real controllers. */
@Injectable()
class HeaderAuthGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const raw = req.headers['x-test-user'];
    if (raw) req.user = JSON.parse(String(raw));
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    return !!req.user; // JwtAuthGuard answers 401 for anonymous; a plain false is a 403 which is enough for the tests
  }
}

export async function startPg(port: number) {
  const srv: ChildProcess = spawn(process.execPath, [path.join(__dirname, 'pg-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((res, rej) => { srv.stdout!.on('data', (d) => String(d).includes('READY') && res()); srv.on('exit', () => rej(new Error('pg server exited'))); });
  const prisma = new PrismaClient({ datasources: { db: { url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?connection_limit=1&sslmode=disable` } }, log: [] });
  await applyEventsMigrations(prisma as any);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS employees (id TEXT PRIMARY KEY, user_id TEXT, team_id TEXT)`);
  return { srv, prisma };
}

export async function startApp(prisma: PrismaClient, port = 0, pre?: (app: INestApplication) => void): Promise<{ app: INestApplication; url: string; line: { sent: unknown[] } }> {
  process.env.EVENTS_ENABLED = '1';
  process.env.EVENTS_TICKET_ENC_KEY ??= Buffer.alloc(32, 7).toString('base64');
  const line = { enabled: false, sent: [] as unknown[], async pushText() { return true; }, async pushFlex() { return true; } };
  @Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
    controllers: [EventsController, EventsSalesController, EventsPublicController],
    providers: [
      { provide: PrismaService, useValue: prisma }, { provide: AuditService, useValue: { log: async () => undefined } }, { provide: LineService, useValue: line },
      EventsService, RegistrationService, CheckinService, TicketsService, EventsNotifyService, InvitationsService, EventsReportsService,
      { provide: APP_GUARD, useClass: HeaderAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard },
    ],
  })
  class HarnessModule {}
  const app = await NestFactory.create(HarnessModule, { logger: ['error'] });
  app.setGlobalPrefix('api');
  pre?.(app);
  await app.listen(port, '127.0.0.1');
  return { app, url: `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}/api`, line };
}
