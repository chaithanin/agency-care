import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ALL_CHATS_SQL, CHATS_OF_CONTACTS_SQL } from '../../src/inbox/inbox-respondio.rules';
import { applyInboxDepartmentMigrations } from '../../src/inbox/inbox-departments.migrations';
import { InboxService } from '../../src/inbox/inbox.service';

/**
 * The statements of the mail (2026-12-15) and of the departments, run on Postgres itself (PGlite, as the
 * events tests do), because the memory database only says in code what they are meant to do. The tables
 * are the columns these statements read, as prisma/schema.prisma has them.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
jest.setTimeout(60_000);
const PORT = 58000 + Math.floor(Math.random() * 900);
let srv: ChildProcess;
let db: PrismaClient;

const TABLES = [
  `CREATE TABLE "respondio_contacts" ("id" INTEGER PRIMARY KEY, "first_name" TEXT, "last_name" TEXT, "phone" TEXT, "email" TEXT, "profile_pic" TEXT, "lifecycle" TEXT,
    "status" TEXT, "assignee_id" INTEGER, "blocked" BOOLEAN NOT NULL DEFAULT false, "messages_through" BIGINT)`,
  `CREATE TABLE "respondio_messages" ("id" BIGINT PRIMARY KEY, "contact_id" INTEGER NOT NULL, "channel_id" INTEGER, "traffic" TEXT, "type" TEXT, "subject" TEXT, "text" TEXT,
    "payload" JSONB, "status" TEXT, "sent_at" TIMESTAMP(3))`,
  `CREATE TABLE "respondio_contact_links" ("respondio_contact_id" INTEGER PRIMARY KEY, "customer_lead_id" TEXT, "agency_id" TEXT, "matched_by" TEXT NOT NULL DEFAULT 'email')`,
  `CREATE TABLE "respondio_users" ("id" INTEGER PRIMARY KEY, "first_name" TEXT, "last_name" TEXT, "email" TEXT)`,
  `CREATE TABLE "customer_leads" ("id" TEXT PRIMARY KEY, "next_follow_up_at" TIMESTAMP(3), "owner_ids" TEXT[] DEFAULT ARRAY[]::TEXT[], "owner_name" TEXT)`,
  `CREATE TABLE "agencies" ("id" TEXT PRIMARY KEY)`,
  `CREATE TABLE "users" ("id" TEXT PRIMARY KEY, "email" TEXT)`,
  `CREATE TABLE "employees" ("id" TEXT PRIMARY KEY, "user_id" TEXT, "is_active" BOOLEAN NOT NULL DEFAULT true, "position" TEXT)`,
  `CREATE TABLE "inbox_messages" ("conversation_id" TEXT NOT NULL, "direction" TEXT NOT NULL, "text" TEXT, "sent_at" TIMESTAMP(3) NOT NULL)`,
  `CREATE TABLE "wa_messages" ("phone_number_id" TEXT NOT NULL, "wa_id" TEXT NOT NULL, "direction" TEXT NOT NULL, "text" TEXT, "sent_at" TIMESTAMP(3) NOT NULL)`,
  // as it was before the departments: the column comes from the migration below
  `CREATE TABLE "inbox_conversations" ("id" TEXT PRIMARY KEY, "channel" TEXT NOT NULL, "account_id" TEXT NOT NULL, "contact_id" TEXT NOT NULL)`,
];

beforeAll(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'events', 'pg-server.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((res, rej) => { srv.stdout!.on('data', (d) => String(d).includes('READY') && res()); srv.on('exit', () => rej(new Error('pg server exited'))); });
  db = new PrismaClient({ datasources: { db: { url: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?connection_limit=1&sslmode=disable` } }, log: [] });
  for (const sql of TABLES) await db.$executeRawUnsafe(sql);
  await db.$executeRawUnsafe(`INSERT INTO "inbox_conversations" VALUES ('old', 'line', 'line', 'U1')`);
  await db.$executeRawUnsafe(`INSERT INTO "customer_leads" ("id", "owner_ids") VALUES ('c1', ARRAY['e1'])`);
  await db.$executeRawUnsafe(`INSERT INTO "agencies" VALUES ('ag1')`);
  await db.$executeRawUnsafe(`INSERT INTO "respondio_contacts" ("id", "email", "phone", "lifecycle") VALUES
    (1, 'bob@example.com', NULL, 'Following Up'), (2, 'supplier@example.com', NULL, 'New Lead'), (3, 'ann@example.com', NULL, NULL), (4, 'agent@siam.example', NULL, NULL),
    (5, NULL, '0812345678', 'New Lead'), (6, NULL, NULL, 'Qualified')`);
  await db.$executeRawUnsafe(`INSERT INTO "respondio_contact_links" ("respondio_contact_id", "customer_lead_id", "agency_id") VALUES (3, 'c1', NULL), (4, NULL, 'ag1')`);
  // channel 1 is a Page, 3 a mailbox
  await db.$executeRawUnsafe(`INSERT INTO "respondio_messages" ("id", "contact_id", "channel_id", "traffic", "type", "subject", "text", "payload", "sent_at") VALUES
    (1, 1, 3, 'incoming', 'email', 'Price list', 'Could you send it?', '{"message":{"type":"email","subject":"Price list"}}', now() - interval '3 hours'),
    (2, 1, 3, 'outgoing', 'email', 'Re: Price list', 'Here it is', '{"message":{"type":"email","subject":"Re: Price list"},"sender":{"source":"user"}}', now() - interval '2 hours'),
    (3, 2, 3, 'incoming', 'email', 'Invoice', 'Please pay', '{"message":{"type":"email"}}', now() - interval '2 hours'),
    (4, 3, 3, 'incoming', 'email', 'Viewing', 'Saturday', '{"message":{"type":"email"}}', now() - interval '4 hours'),
    (5, 4, 3, 'incoming', 'email', 'Commission', 'October', '{"message":{"type":"email"}}', now() - interval '5 hours'),
    (6, 5, 3, 'incoming', 'email', 'Hello', 'Call me', '{"message":{"type":"email"}}', now() - interval '1 hours'),
    (7, 6, 1, 'incoming', 'text', NULL, 'Sea view?', '{"message":{"type":"text","text":"Sea view?"}}', now() - interval '6 hours'),
    (8, 6, 1, 'incoming', 'email', 'Forwarded', 'From the Page', '{"message":{"type":"email"}}', now() - interval '5 hours')`);
});

afterAll(async () => {
  await db?.$disconnect();
  srv?.kill();
});

const facts = async (sql: string, ...p: unknown[]) => (await db.$queryRawUnsafe<any[]>(sql, ...p))
  .map((r) => [r.contact_id, r.channel_id, r.traffic, r.text]).sort((a, b) => a[0] - b[0]);

describe('the chats of respond.io, on Postgres', () => {
  it('with a mailbox: the mail of the people worth a look, the newest mail that counts; a chat channel keeps out the mail that reached it', async () => {
    expect(await facts(ALL_CHATS_SQL, [1, 3], [3])).toEqual([
      // 2 (a New Lead with no phone, joined to nobody) is not even looked at; the rest is for mailIsChat
      [1, 3, 'outgoing', 'Here it is'], [3, 3, 'incoming', 'Saturday'], [4, 3, 'incoming', 'October'], [5, 3, 'incoming', 'Call me'], [6, 1, 'incoming', 'Sea view?'],
    ]);
    expect(await facts(CHATS_OF_CONTACTS_SQL, [1, 3], [3], [1, 6])).toEqual([[1, 3, 'outgoing', 'Here it is'], [6, 1, 'incoming', 'Sea view?']]);
  });

  it('with no mailbox, as before: no mail at all', async () => {
    expect(await facts(ALL_CHATS_SQL, [1, 3], [])).toEqual([[6, 1, 'incoming', 'Sea view?']]);
    expect(await facts(CHATS_OF_CONTACTS_SQL, [1], [], [1, 2, 6])).toEqual([[6, 1, 'incoming', 'Sea view?']]);
  });

  it('the days of a mailbox\'s mail find its chat; the words of mail are never looked through', async () => {
    await db.$executeRawUnsafe(`INSERT INTO "inbox_conversations" VALUES ('m1', 'email', 'respondio:3', '1'), ('f6', 'facebook', 'respondio:1', '6')`);
    const byMessage = (f: object) => (InboxService.prototype as any).chatsByMessage.call({ prisma: db }, f) as Promise<string[]>;
    const day = { gte: new Date(Date.now() - 24 * 3600_000), lt: new Date(Date.now() + 3600_000) };
    expect((await byMessage(day)).sort()).toEqual(['f6', 'm1']);
    expect(await byMessage({ gte: new Date(Date.now() - 30 * 24 * 3600_000), lt: new Date(Date.now() - 20 * 24 * 3600_000) })).toEqual([]);
    expect(await byMessage({ text: 'send it' })).toEqual([]);
    expect(await byMessage({ text: 'sea view' })).toEqual(['f6']);
    await db.$executeRawUnsafe(`DELETE FROM "inbox_conversations" WHERE "id" IN ('m1', 'f6')`);
  });
});

describe('the department column, on Postgres', () => {
  it('added once, nullable, indexed; running it again changes nothing and no row is touched', async () => {
    const logged: string[] = [];
    const logger = { log: (m: string) => logged.push(m) } as any;
    await applyInboxDepartmentMigrations(db, logger);
    await applyInboxDepartmentMigrations(db, logger);
    expect(logged).toEqual(['Inbox departments ready', 'Inbox departments ready']);
    const [col] = await db.$queryRawUnsafe<any[]>(`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'inbox_conversations' AND column_name = 'department'`);
    expect(col).toEqual({ data_type: 'text', is_nullable: 'YES', column_default: null });
    const idx = await db.$queryRawUnsafe<any[]>(`SELECT indexname FROM pg_indexes WHERE tablename = 'inbox_conversations' AND indexname = 'inbox_conversations_department_idx'`);
    expect(idx).toHaveLength(1);
    expect(await db.$queryRawUnsafe(`SELECT "id", "channel", "department" FROM "inbox_conversations"`)).toEqual([{ id: 'old', channel: 'line', department: null }]);
  });
});
