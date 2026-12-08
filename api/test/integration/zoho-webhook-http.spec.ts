import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { AddressInfo } from 'net';
import { INestApplication, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json, urlencoded } from 'express';
import { ZohoController } from '../../src/integrations/zoho/zoho.controller';
import { ZohoService } from '../../src/integrations/zoho/zoho.service';
import { ZohoImportService } from '../../src/integrations/zoho/zoho-import.service';
import { ZohoSyncService } from '../../src/integrations/zoho/zoho-sync.service';
import { ZOHO_WEBHOOK_PATH, readWebhookBody, zohoWebhookText } from '../../src/integrations/zoho/zoho-webhook.rules';

/**
 * Zoho's webhook over real HTTP, through the parsers main.ts installs (2026-12-08). Zoho does not say
 * how it labels a webhook's body; the one captured from Zoho CRM is JSON labelled as a form. The
 * controller's own tests pass it a ready-made object, so they could not see that such a call got 401.
 */
const SECRET = 'a+b&c=d%20"é'; // characters a form parser would change
const FORM = 'application/x-www-form-urlencoded;charset=UTF-8';
const fromWebhook = jest.fn(async (t: any) => ({ status: 'applied', ...t }));

@Module({
  controllers: [ZohoController],
  providers: [
    { provide: ZohoService, useValue: {} },
    { provide: ZohoImportService, useValue: {} },
    { provide: ZohoSyncService, useValue: { fromWebhook } },
  ],
})
class WebhookOnlyModule {}

let app: INestApplication;
let url: string;
let warn: jest.SpyInstance;

beforeAll(async () => {
  app = await NestFactory.create(WebhookOnlyModule, { logger: false });
  app.use(ZOHO_WEBHOOK_PATH, zohoWebhookText());
  app.use(json({ limit: '10mb' }));
  app.use(urlencoded({ extended: true, limit: '10mb' }));
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}${ZOHO_WEBHOOK_PATH}`;
});
afterAll(() => app.close());
beforeEach(() => {
  process.env.ZOHO_WEBHOOK_SECRET = SECRET;
  fromWebhook.mockClear();
  warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { delete process.env.ZOHO_WEBHOOK_SECRET; warn.mockRestore(); });

const post = async (body: any, headers: Record<string, string> = {}) => {
  const r = await fetch(url, { method: 'POST', body, headers });
  return { status: r.status, body: await r.json() };
};
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

describe('the Zoho webhook over HTTP', () => {
  const fields = { id: '5725767000012345678', secret: SECRET };
  const asJson = JSON.stringify(fields);

  it.each<[string, any, Record<string, string>]>([
    ['multipart form-data', form(fields), {}],
    ['a form', new URLSearchParams(fields).toString(), { 'Content-Type': FORM }],
    ['JSON labelled as a form (captured from Zoho CRM)', asJson, { 'Content-Type': FORM }],
    ['JSON', asJson, { 'Content-Type': 'application/json' }],
    ['JSON labelled as text', asJson, { 'Content-Type': 'text/plain;charset=UTF-8' }],
    ['JSON with no label', Buffer.from(asJson), {}],
  ])('a correct call is taken as %s', async (_name, body, headers) => {
    const r = await post(body, headers);
    expect(r).toMatchObject({ status: 200, body: { ok: true, status: 'applied' } });
    expect(fromWebhook).toHaveBeenCalledTimes(1);
    expect(fromWebhook).toHaveBeenCalledWith({ module: 'Leads', id: fields.id });
  });

  it('Contacts, named in the form, is taken as Contacts', async () => {
    expect((await post(form({ ...fields, module: 'Contacts' }))).status).toBe(200);
    expect(fromWebhook).toHaveBeenCalledWith({ module: 'Contacts', id: fields.id });
  });

  it('a wrong or missing secret is 401 in every shape, and the log says which - never the secret', async () => {
    const bad = { id: '5001', secret: 'guessed-value' };
    expect((await post(form(bad))).status).toBe(401);
    expect((await post(JSON.stringify(bad), { 'Content-Type': FORM })).status).toBe(401);
    expect(warn).toHaveBeenLastCalledWith(expect.stringMatching(/wrong secret from .* \(application\/x-www-form-urlencoded\)$/));
    expect((await post(form({ id: '5001' }))).status).toBe(401);
    expect(warn).toHaveBeenLastCalledWith(expect.stringMatching(/missing secret from .* \(multipart\/form-data\)$/));
    expect((await fetch(url, { method: 'POST' })).status).toBe(401);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('guessed-value');
    expect(logged).not.toContain(SECRET);
    expect(fromWebhook).not.toHaveBeenCalled();
  });

  it('a malformed body reaches nothing: 401 with no readable secret, 400 when the header proves the caller', async () => {
    expect((await post('{"id":"5001","secret":', { 'Content-Type': 'application/json' })).status).toBe(401);
    expect((await post('{"id":', { 'Content-Type': 'application/json', 'X-Webhook-Secret': 'x' })).status).toBe(401);
    process.env.ZOHO_WEBHOOK_SECRET = 'plain-secret';
    expect((await post('{"id":', { 'Content-Type': 'application/json', 'X-Webhook-Secret': 'plain-secret' })).status).toBe(400);
    expect((await post(form({ id: '${Leads.Lead Id}', secret: 'plain-secret' }))).status).toBe(400);
    expect(fromWebhook).not.toHaveBeenCalled();
  });

  it('a file, too many fields or a very large body is refused', async () => {
    const f = form(fields);
    f.append('file', new Blob(['x']), 'x.txt');
    expect((await post(f)).status).toBe(400);
    const many = form(fields);
    for (let i = 0; i < 30; i++) many.append(`f${i}`, 'x');
    expect((await post(many)).status).toBeGreaterThanOrEqual(400);
    expect((await fetch(url, { method: 'POST', body: 'x'.repeat(70 * 1024), headers: { 'Content-Type': 'application/json' } })).status).toBe(413);
    expect(fromWebhook).not.toHaveBeenCalled();
  });
});

it('main.ts reads the webhook as text before the general parsers can consume it', () => {
  const main = readFileSync(join(__dirname, '..', '..', 'src', 'main.ts'), 'utf8');
  const at = main.indexOf('app.use(ZOHO_WEBHOOK_PATH, zohoWebhookText());');
  expect(at).toBeGreaterThan(0);
  expect(at).toBeLessThan(main.indexOf("app.use(json({ limit: '10mb'"));
  expect(at).toBeLessThan(main.indexOf('app.use(urlencoded('));
});

it('readWebhookBody: an object as it is, text by its content, anything else nothing', () => {
  const o = { id: '1' };
  expect(readWebhookBody(o)).toBe(o);
  expect(readWebhookBody(' {"id":"1"} ')).toEqual({ id: '1' });
  expect(readWebhookBody('id=1&secret=a%2Bb')).toEqual({ id: '1', secret: 'a+b' });
  expect(readWebhookBody('{oops')).toEqual({});
  for (const x of [undefined, null, '', 5]) expect(readWebhookBody(x)).toEqual({});
});
