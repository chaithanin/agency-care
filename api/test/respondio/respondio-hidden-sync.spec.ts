import { readFileSync } from 'fs';
import { join } from 'path';
import { createHmac } from 'crypto';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { RespondIoHiddenGuard } from '../../src/common/feature-hidden.guard';
import { RespondIoWebhookController } from '../../src/respondio/respondio-webhook.controller';
import { FIRST_ANSWERS_SQL, GIVE_SELLERS_SQL, NEXT_CONTACTS_SQL, SAVE_CONTACTS_SQL, SAVE_MESSAGES_SQL, SELLER_OF_CONTACT_SQL, customerInRespondIoSql } from '../../src/respondio/respondio-store';
import { onlineOriginOf, onlineOrigins, originSql, Params, queueFilters, queueSql } from '../../src/online-sale/online-queue.rules';
import { lastContactSql } from '../../src/online-sale/last-contact';

const api = (...p: string[]) => readFileSync(join(__dirname, '../../', ...p), 'utf8');

describe('the webhook', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });
  const body = { event_type: 'contact.created', contact: { id: 1 } };
  const rawBody = Buffer.from(JSON.stringify(body));
  const send = async (sync: any, key = 'k') => {
    const res: any = { code: 0, status(c: number) { this.code = c; return this; }, send() { return this; }, json() { return this; } };
    await new RespondIoWebhookController(sync).receive({ body, rawBody } as never, createHmac('sha256', key).update(rawBody).digest('base64'), res);
    return res.code;
  };
  const sync = (o = {}) => ({ off: () => null, take: jest.fn(async () => ({ taken: true })), ...o });

  it('is behind the same switch as every respond.io route: a 404 while it is hidden', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, RespondIoWebhookController)).toContain(RespondIoHiddenGuard);
  });
  it('refuses everything until a key is set, and then everything not signed with it', async () => {
    const s = sync();
    expect(await send(s)).toBe(403);
    process.env.RESPONDIO_WEBHOOK_KEYS = 'k';
    expect(await send(s, 'other')).toBe(403);
    expect(s.take).not.toHaveBeenCalled();
    expect(await send(s)).toBe(200);
    expect(s.take).toHaveBeenCalledWith({ contact: { id: 1 } });
  });
  it('a failure is a 500, so respond.io sends it again; switched off it is thanked and dropped', async () => {
    process.env.RESPONDIO_WEBHOOK_KEYS = 'k';
    expect(await send(sync({ take: async () => { throw new Error('database'); } }))).toBe(500);
    const off = sync({ off: () => 'switched off' });
    expect(await send(off)).toBe(200);
    expect(off.take).not.toHaveBeenCalled();
  });
});

describe('hidden, the Online pages hold no trace of respond.io', () => {
  const ctx = (showRespondIo: boolean) => ({ employeeId: null, now: new Date(), endOfToday: new Date(), pileIds: [], showRespondIo });
  const everything = queueFilters({ view: 'all', search: 'respond lead', seller: 'e1', origin: 'respondio,zoho' });
  it('the list, its search, its seller filter and the last contact do not touch its tables', () => {
    expect(queueSql(everything, ctx(true)).sql).toContain('respondio_contacts');
    const hidden = queueSql(everything, ctx(false));
    expect(hidden.sql).not.toMatch(/respond/i);
    expect(JSON.stringify(hidden.params)).not.toContain('"respondio"');
    expect(lastContactSql(['a'], [], new Date(), true).sql).toContain('respondio_messages');
    expect(lastContactSql(['a'], [], new Date(), false).sql).not.toMatch(/respond/i);
  });
  it('its leads read as any other lead made here, and a saved link to it finds nothing', () => {
    expect(onlineOriginOf('respondio', 'line', true)).toBe('respondio');
    expect(onlineOriginOf('respondio', 'line', false)).toBe('created');
    expect(onlineOrigins(false).some((o) => o.key === 'respondio')).toBe(false);
    expect(originSql(['respondio'], new Params(), false)).toBe('false');
  });
});

describe('what the statements may touch', () => {
  it('a seller is given only to a customer this sync made, that has none, and that nobody here decided about', () => {
    const q = GIVE_SELLERS_SQL.replace(/\s+/g, ' ');
    expect(q).toContain(`l."data_source" = $1::text AND l."external_record_id" = $2::text || c."id"::text`);
    expect(q).toContain(`cardinality(l."owner_ids") = 0 AND COALESCE(l."owner_name", '') = ''`);
    expect(q).toContain(`NOT EXISTS (SELECT 1 FROM "audit_logs" a WHERE a."entity" = 'customer_lead' AND a."entity_id" = l."id" AND a."action" = 'assign')`);
  });
  it('a respond.io user is one of us only by the e-mail of exactly one active employee; only a seller gets a customer', () => {
    for (const q of [GIVE_SELLERS_SQL, SELLER_OF_CONTACT_SQL, customerInRespondIoSql()]) expect(q).toMatch(/WHERE se\."is_active"[\s\S]*HAVING count\(\*\) = 1/);
    for (const q of [GIVE_SELLERS_SQL, SELLER_OF_CONTACT_SQL]) expect(q).toContain(`s.position IN ('sales', 'closer', 'online_sale')`);
  });
  it('a page is stored in one statement that writes only what differs', () => {
    for (const q of [SAVE_CONTACTS_SQL, SAVE_MESSAGES_SQL]) expect(q).toMatch(/ON CONFLICT \("id"\) DO UPDATE[\s\S]*IS DISTINCT FROM/);
    // how far the messages were read belongs to the reader, never to a contact's own page
    expect(SAVE_CONTACTS_SQL).not.toContain('messages_');
  });
  it('an answer is one of our people, not a workflow, after the customer reached out', () => {
    expect(FIRST_ANSWERS_SQL).toContain(`IN ('user', 'echo')`);
    expect(FIRST_ANSWERS_SQL).toContain(`l."first_contacted_at" IS NULL`);
    expect(api('src/respondio/respondio-sync.service.ts')).toContain('markFirstContact(this.prisma, r.lead_id, new Date(r.at))');
  });
  it('whoever was never read comes first', () => expect(NEXT_CONTACTS_SQL).toContain(`COALESCE(c."messages_checked_at", 'epoch'::timestamp)`));
});

describe('the new columns', () => {
  const ddl = api('src/prisma/prisma.service.ts');
  const schema = api('prisma/schema.prisma');
  it.each([
    ['respondio_contacts', 'blocked', 'BOOLEAN NOT NULL DEFAULT false'], ['respondio_contacts', 'messages_through', 'BIGINT'], ['respondio_contacts', 'messages_cursor', 'TEXT'],
    ['respondio_contacts', 'messages_newest', 'BIGINT'], ['respondio_contacts', 'messages_checked_at', 'TIMESTAMP(3)'], ['respondio_sync_runs', 'detail', 'JSONB'],
  ])('%s.%s is made at the start and is in the schema', (table, column, type) => {
    expect(ddl).toContain(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" ${type}`);
    expect(new RegExp(`model \\w+ \\{[^}]*(@map\\("${column}"\\)|\\n\\s+${column}\\s)[^}]*@@map\\("${table}"\\)`).test(schema)).toBe(true);
  });
  it('the start-up repairs of old messages write only rows that get a value', () => {
    const repairs = [...ddl.matchAll(/UPDATE "respondio_messages"\s+SET "(type|subject|text)" = [\s\S]*?`/g)];
    expect(repairs.map((m) => m[1])).toEqual(expect.arrayContaining(['type', 'subject', 'text']));
    for (const m of repairs) expect(m[0]).toMatch(/IS NULL AND "payload" IS NOT NULL\s+AND coalesce\([\s\S]*\) IS NOT NULL`/);
  });
});
