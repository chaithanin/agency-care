import { readFileSync } from 'fs';
import { join } from 'path';
import { HomeService } from '../../src/home/home.service';
import {
  ONLINE_SOURCES, OnlineRow, chatLine, onlineCard, onlineFeedSql, onlineSourceOf, onlineSourcesFor,
} from '../../src/home/feed-online.rules';
import { ONLINE_FEED_SOURCES, feedTypeOf, onlineSourceChoices } from '../../../web/src/utils/onlineFeed';

/**
 * Home feed, "Online leads" (owner, 2026-12-15): the online leads' activity on Zoho, respond.io,
 * Facebook, WhatsApp and Instagram, which were not sources of the feed.
 *
 * What these tests hold:
 *  - it reads only the tables already filled here (no call goes out), in one statement;
 *  - only online leads, and of those only the viewer's: a seller their own, as the customer list;
 *  - respond.io only for a manager, and for nobody while it is hidden;
 *  - a chat card says how many messages and who answered, never what was written;
 *  - every card opens the customer, so it needs no detail loader of its own.
 */

const FROM = new Date('2026-12-01T00:00:00Z');
const TO = new Date('2026-12-15T17:00:00Z');
const ALL = [...ONLINE_SOURCES];
const ask = (over: Partial<Parameters<typeof onlineFeedSql>[0]> = {}) =>
  onlineFeedSql({ from: FROM, to: TO, leadIds: null, person: null, sources: ALL, take: 40, ...over })!;

describe('where a lead came from', () => {
  it('the five sources, read as the customer list reads its origins', () => {
    expect(onlineSourceOf('zoho_import', null)).toBe('zoho');
    expect(onlineSourceOf('meta_lead_ads', null)).toBe('facebook');
    expect(onlineSourceOf('meta_lead_ads', 'instagram')).toBe('instagram');
    expect(onlineSourceOf('meta_message', 'facebook')).toBe('facebook');
    expect(onlineSourceOf('meta_message', 'instagram')).toBe('instagram');
    expect(onlineSourceOf('meta_whatsapp', null)).toBe('whatsapp');
    expect(onlineSourceOf('respondio', 'whatsapp')).toBe('respondio');
  });

  it('any other way in is none of them (negative)', () => {
    expect(onlineSourceOf('venio_import', null)).toBeNull();
    expect(onlineSourceOf(null, null)).toBeNull();
  });
});

describe('which sources a viewer reads', () => {
  it('all five for a manager while respond.io is shown; four for anybody else', () => {
    expect(onlineSourcesFor(undefined, { respondIo: true })).toEqual(ALL);
    expect(onlineSourcesFor('all', { respondIo: false })).toEqual(['zoho', 'facebook', 'instagram', 'whatsapp']);
  });

  it('one asked for; respond.io asked by somebody who may not open it is nothing', () => {
    expect(onlineSourcesFor('WhatsApp', { respondIo: false })).toEqual(['whatsapp']);
    expect(onlineSourcesFor('respondio', { respondIo: false })).toEqual([]);
  });

  it('a source nobody knows is refused, not read as all (negative)', () => {
    expect(onlineSourcesFor('tiktok', { respondIo: true })).toBeUndefined();
  });
});

describe('the statement', () => {
  it('reads the stored tables only: leads, Zoho, the inbox and respond.io', () => {
    const { sql } = ask();
    for (const t of ['customer_leads', 'zoho_activities', 'inbox_messages', 'inbox_conversations', 'respondio_messages', 'respondio_contact_links']) {
      expect(sql).toContain(`"${t}"`);
    }
  });

  it('every source joins the lead, and only online leads count', () => {
    const { sql } = ask();
    const parts = sql.split('UNION ALL');
    expect(parts).toHaveLength(4);
    for (const part of parts) expect(part).toContain(`l."lead_type" = 'online' AND l."data_scope" <> 'legacy'`);
  });

  it('a manager reads every lead; a seller only the leads in their sight', () => {
    expect(ask().sql).not.toContain('l."id" = ANY');
    const seller = ask({ leadIds: ['lead-1', 'lead-2'] });
    expect(seller.sql.split('UNION ALL').every((part) => /l\."id" = ANY \(\$\d+::text\[\]\)/.test(part))).toBe(true);
    expect(seller.params).toContainEqual(['lead-1', 'lead-2']);
  });

  it('a seller with no leads reads nothing, and nothing is asked', () => {
    expect(onlineFeedSql({ from: FROM, to: TO, leadIds: [], person: null, sources: ALL, take: 40 })).toBeNull();
    expect(onlineFeedSql({ from: FROM, to: TO, leadIds: null, person: null, sources: [], take: 40 })).toBeNull();
  });

  it('one person: the leads they own or close', () => {
    const { sql, params } = ask({ person: { employeeId: 'e-phak', userId: 'u-phak' } });
    expect(sql).toMatch(/\$\d+ = ANY \(l\."owner_ids"\) OR l\."closer_ids" && \$\d+::text\[\]/);
    expect(params).toContain('e-phak');
    expect(params).toContainEqual(['e-phak', 'u-phak']);
  });

  it('respond.io is read only when it is one of the sources', () => {
    expect(ask({ sources: ['zoho', 'facebook', 'instagram', 'whatsapp'] }).sql).not.toContain('respondio_messages');
    const only = ask({ sources: ['respondio'] }).sql;
    expect(only).toContain('respondio_messages');
    expect(only).not.toContain('zoho_activities');
    expect(only).not.toContain('inbox_messages');
  });

  it('the inbox part leaves out respond.io\'s copies, group chats and deleted chats, and reads no words', () => {
    const chat = ask({ sources: ['facebook'] }).sql.split('UNION ALL').find((p) => p.includes('inbox_messages'))!;
    expect(chat).toContain(`c."account_id" NOT LIKE 'respondio:%'`);
    expect(chat).toContain('c."group_kind" IS NULL');
    expect(chat).toContain('c."deleted_at" IS NULL');
    expect(chat).not.toMatch(/m\."text"|"last_text"/);
  });

  it('respond.io\'s part reads no words either', () => {
    const rio = ask({ sources: ['respondio'] }).sql.split('UNION ALL').find((p) => p.includes('respondio_messages'))!;
    expect(rio).not.toMatch(/m\."text"|"payload"|"subject"/);
  });

  it('each source is capped, and so is the whole', () => {
    const { sql } = ask({ take: 25 });
    expect(sql.match(/LIMIT 25\b/g)).toHaveLength(5);
    expect(ask({ take: 9999 }).sql).toContain('LIMIT 500');
  });
});

const row = (over: Partial<OnlineRow>): OnlineRow => ({
  src: 'arrived', at: new Date('2026-12-14T03:00:00Z'), lead_id: 'lead-1', lead_name: 'Mr Lee', a: null, b: null, by_name: null,
  title: null, body: null, status: null, ins: null, outs: null, ref: 'lead-1', ...over,
});

describe('the cards', () => {
  it('a new lead says where from, with its form and campaign', () => {
    const c = onlineCard(row({ a: 'meta_lead_ads', b: 'instagram' }), { formName: 'Pattaya condo', campaignName: 'Dec promo' });
    expect(c).toMatchObject({
      id: 'ol-new-lead-1', type: 'online', kind: 'online_new', source: 'instagram', actor: 'Instagram Lead Ads',
      title: 'New lead from Instagram Lead Ads, form "Pattaya condo"', description: 'Campaign: Dec promo', customerName: 'Mr Lee', link: '/customers/lead-1',
    });
  });

  it('a Zoho call says what and by whom, and opens the customer\'s Zoho tab', () => {
    const c = onlineCard(row({ src: 'zoho', a: 'Calls', b: 'Outbound', status: 'Completed', by_name: 'Anna', title: 'Follow up', body: 'Wants a 2-bed', ref: 'Calls:9' }));
    expect(c).toMatchObject({ id: 'ol-zoho-Calls:9', kind: 'zoho', actor: 'Anna', title: 'Call (Zoho): Follow up', link: '/customers/lead-1?tab=Zoho' });
    expect(c.description).toBe('Outbound · Completed\nWants a 2-bed');
  });

  it('a chat card counts the messages and names who answered, never the words', () => {
    const c = onlineCard(row({ src: 'chat', a: 'whatsapp', ins: 3, outs: 1, by_name: 'Phak', ref: 'conv1:2026-12-14' }));
    expect(c).toMatchObject({ kind: 'whatsapp', source: 'whatsapp', title: 'WhatsApp chat: 3 messages from the customer · 1 reply', description: 'Answered by Phak', link: '/customers/lead-1?tab=WhatsApp' });
    const fb = onlineCard(row({ src: 'chat', a: 'facebook', ins: 1, outs: 0, ref: 'conv2:2026-12-14' }));
    expect(fb).toMatchObject({ kind: 'facebook', actor: 'Facebook', title: 'Facebook chat: 1 message from the customer', link: '/customers/lead-1' });
  });

  it('a respond.io card names its channel and opens the customer\'s conversations', () => {
    const c = onlineCard(row({ src: 'respondio', a: 'whatsapp', b: 'City Garden', ins: 2, outs: 2, ref: '7:3:2026-12-14' }));
    expect(c).toMatchObject({ kind: 'respondio', source: 'respondio', link: '/customers/lead-1?tab=Conversations' });
    expect(c.title).toMatch(/^respond\.io chat on .*City Garden.*: 2 messages from the customer · 2 replies$/);
  });

  it('chatLine', () => {
    expect(chatLine(0, 2)).toBe('2 replies');
    expect(chatLine(0, 0)).toBe('Messages');
  });
});

type Row = Record<string, any>;
function service(sight: Row, rows: Row[] = []) {
  const asked: { sql: string; params: unknown[] }[] = [];
  const prisma: Row = new Proxy({}, {
    get: (_t, model: string) => {
      if (model === '$queryRawUnsafe') return async (sql: string, ...params: unknown[]) => { asked.push({ sql, params }); return rows; };
      return new Proxy({}, {
        get: (_m, op: string) => async (args: Row) => {
          if (model === 'employee' && op === 'findFirst') return sight.employee ?? null;
          if (model === 'metaLeadEvent') return [{ customerLeadId: 'lead-1', formName: 'Form A', campaignName: null }].filter((e) => args.where.customerLeadId.in.includes(e.customerLeadId));
          return op === 'count' ? 0 : op.endsWith('Many') ? [] : null;
        },
      });
    },
  });
  const sightSvc = { sightFor: async () => sight.sight };
  return { svc: new HomeService(prisma as never, {} as never, sightSvc as never), asked };
}

describe('HomeService.feed, type "online"', () => {
  const MANAGER = { id: 'u-m', role: 'manager' } as never;
  const SELLER = { id: 'u-s', role: 'sales' } as never;
  const OLD_ENV = process.env.RESPONDIO_HIDDEN;
  afterEach(() => { process.env.RESPONDIO_HIDDEN = OLD_ENV; });

  it('a manager: one statement over every lead, respond.io included while shown; the forms read once', async () => {
    process.env.RESPONDIO_HIDDEN = 'false';
    const { svc, asked } = service({ sight: { all: true } }, [row({ a: 'meta_lead_ads' })]);
    const feed = await svc.feed(MANAGER, { type: 'online' });
    expect(asked).toHaveLength(1);
    expect(asked[0].sql).toContain('respondio_messages');
    expect(asked[0].sql).not.toContain('l."id" = ANY');
    expect(feed).toMatchObject([{ id: 'ol-new-lead-1', title: 'New lead from Facebook Lead Ads, form "Form A"' }]);
  });

  it('while respond.io is hidden, not even a manager reads it', async () => {
    process.env.RESPONDIO_HIDDEN = 'true';
    const { svc, asked } = service({ sight: { all: true } });
    await svc.feed(MANAGER, { type: 'online' });
    expect(asked[0].sql).not.toContain('respondio_messages');
  });

  it('a seller: only their own leads, and never respond.io', async () => {
    process.env.RESPONDIO_HIDDEN = 'false';
    const sight = { all: false, employeeIds: ['e-s'], userIds: ['u-s'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] };
    const { svc, asked } = service({ sight });
    // sightIds reads the seller's leads through prisma; here none come back, so nothing is asked
    expect(await svc.feed(SELLER, { type: 'online' })).toEqual([]);
    expect(asked).toHaveLength(0);
    expect(await svc.feed(SELLER, { type: 'online', source: 'respondio' })).toEqual([]);
  });

  it('a source nobody knows is refused', async () => {
    const { svc } = service({ sight: { all: true } });
    await expect(svc.feed(MANAGER, { type: 'online', source: 'tiktok' })).rejects.toThrow(/Choose Zoho/);
  });

  it('"All" stays as it was: online activity is its own view', async () => {
    const { svc, asked } = service({ sight: { all: true } });
    await svc.feed(MANAGER, {});
    expect(asked.filter((a) => a.sql.includes('zoho_activities'))).toHaveLength(0);
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'HomePage.tsx'), 'utf8');

  it('offers "Online leads" in the feed filter, asking for the online view', () => {
    expect(page).toContain("'Deal', ONLINE_FEED_FILTER]");
    expect(feedTypeOf('Online leads')).toBe('online');
    expect(feedTypeOf('General Note')).toBe('conversation');
    expect(feedTypeOf('Deal')).toBe('deal');
  });

  it('the source chips are the server\'s five, respond.io only for whom may open it', () => {
    expect(ONLINE_FEED_SOURCES.map((s) => s.key)).toEqual([...ONLINE_SOURCES]);
    expect(onlineSourceChoices(false).map((s) => s.key)).not.toContain('respondio');
    expect(page).toContain("onlineSourceChoices(can(user, ADMIN_ROLES) && featureOn(user, 'respondIo'))");
    expect(page).toContain('if (onlineView && feedSource) params.source = feedSource;');
  });
});
