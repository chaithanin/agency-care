import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { json, urlencoded } from 'express';
import compression from 'compression';
import { join } from 'path';
import { AppModule } from './app.module';
import { securityHeaders } from './common/security-headers';
import { CSP_REPORT_PATH } from './common/csp-report';
import { ZOHO_WEBHOOK_PATH, zohoWebhookText } from './integrations/zoho/zoho-webhook.rules';
import { InvalidDateFilter } from './common/invalid-date.filter';
import { answerUnknownUpgrades } from './realtime/unknown-upgrades';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  // Compress text responses. Nothing on the path did: the frontend build is ~2MB of JS and CSS and
  // every cold load paid the full size over the wire, because Cloud Run passes the body through
  // untouched and no middleware here had ever asked for gzip. Registered first so it wraps both the
  // API and the static web build (ServeStaticModule installs its own middleware later, at app.init).
  // socket.io is excluded on purpose — its long-polling transport streams frames, and a compression
  // buffer in front of them delays delivery. Everything already compressed (images, fonts, zips) is
  // skipped by compression's own filter, which consults the mime type.
  app.use(
    compression({
      filter: (req, res) => (req.path.startsWith('/socket.io/') ? false : compression.filter(req, res)),
    }),
  );

  // เพิ่ม body limit + เก็บ rawBody ไว้ verify LINE webhook signature
  // CSP violation reports arrive as application/csp-report (or reports+json), which the JSON parser
  // below ignores. Parsed here, for that one path only, with a small cap - it is a public endpoint.
  app.use(CSP_REPORT_PATH, json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '64kb' }));
  // Zoho labels its webhook's body as something it is not; on that one path it is read as text first.
  app.use(ZOHO_WEBHOOK_PATH, zohoWebhookText());
  app.use(json({ limit: '10mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
  app.use(urlencoded({ extended: true, limit: '10mb' }));

  // อยู่หลัง reverse proxy (Railway) -> ใช้ X-Forwarded-For เป็น client IP จริง
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // Four security headers on every response (owner, 2026-09-28) — see common/security-headers.ts
  app.use(securityHeaders);

  // API responses must never revalidate to a 304. Express puts an ETag on JSON by default, so a stable
  // endpoint (e.g. the promotion Agency/Project pickers) answers a reload with 304 — which carries NO
  // body, and axios rejects non-2xx, so any caller with a .catch() silently renders an empty list.
  // Disabling the app-level ETag makes res.json always return 200 + body; serve-static keeps its own
  // ETags, so hashed frontend assets are unaffected. no-store also stops the browser reusing old bodies.
  app.getHttpAdapter().getInstance().set('etag', false);
  app.use('/api', (_req: any, res: any, next: any) => { res.set('Cache-Control', 'no-store'); next(); });

  app.setGlobalPrefix('api');

  // CORS: allow all origins (simple permissive config)
  // Frontend is served from same API, so same-origin always works
  // For development/testing, allow cross-origin
  app.enableCors({
    origin: true,  // Accept any origin
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // The pipe above only validates class-typed bodies, and 258 handlers take `any` or a `Record`,
  // so a date a caller cannot have meant reaches Prisma and comes back as a bare 500. This answers
  // 400 and names the field for exactly that case and nothing else — see common/invalid-date.filter.ts.
  app.useGlobalFilters(new InvalidDateFilter(app.getHttpAdapter()));

  // SPA fallback: ส่ง index.html สำหรับ client route (ไม่ใช่ /api และไม่ใช่ไฟล์ static)
  const indexHtml = join(__dirname, '..', 'public', 'index.html');
  app.use((req: any, res: any, next: any) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.includes('.')) {
      return res.sendFile(indexHtml, (err: unknown) => err && next());
    }
    next();
  });

  // ปิด DB connection ให้เรียบร้อยตอน Cloud Run ส่ง SIGTERM (ตอน deploy)
  // ไม่งั้น connection ค้างสะสมทุกครั้งที่ deploy จน Postgres เต็ม (f1-micro มี slot น้อย)
  app.enableShutdownHooks();

  // A WebSocket request on a path nobody serves gets a 404 instead of silence, which made Cloud Run
  // stop using this instance — see realtime/unknown-upgrades.ts.
  answerUnknownUpgrades(app.getHttpServer());

  const port = Number(process.env.PORT) || config.get<number>('API_PORT', 3000);
  await app.listen(port, '0.0.0.0');
  // eslint-disable-next-line no-console
  console.log(`🚀 Agency Care API running on port ${port}`);
}
bootstrap();
