import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ROLES_KEY } from '../../src/auth/guards';
import { isMarketingPath } from '../../src/common/marketing-preview';
import { INTERNAL_SECTION } from '../../src/common/internal-only.guard';
import { MarketingChatController } from '../../src/marketing-chat/marketing-chat.controller';
import { MODEL_TAG, MarketingChatService, mayChat } from '../../src/marketing-chat/marketing-chat.service';
import { CONTENT_ROLES } from '../../src/marketing-content/marketing-content.rules';
import type { ChatReply } from '../../src/marketing-chat/marketing-chat.rules';
import type { RequestUser } from '../../src/common/current-user.decorator';

/**
 * The Marketing chat as the person meets it: who may ask, that nothing is written without Confirm,
 * that posting stays with approved items and the Social Center, and that figures are the pages' own.
 * The AI is faked (the provider switch has its own spec); the page services are faked and every
 * call to them is recorded, so "nothing was written" is checked, not assumed.
 */

const generate = jest.fn();
jest.mock('../../src/assistant/gemini-call', () => ({ generate: (...a: unknown[]) => generate(...a) }));
jest.mock('../../src/common/staff-search', () => ({
  staffDirectory: async () => [{ employeeId: 'e-dan', userId: 'u-dan', name: 'Dan Designer', nickname: 'Dan', isActive: true }],
}));

const MARKETER = { id: 'u-nina', role: 'marketing', name: 'Nina' } as unknown as RequestUser;
const BOSS = { id: 'u-boss', role: 'super_admin', name: 'Boss' } as unknown as RequestUser;
const MARKETING_DEPT_STAFF = { id: 'u-st', role: 'staff', deptCode: 'MARKETING', name: 'Staff' } as unknown as RequestUser;
const SELLER = { id: 'u-sell', role: 'sales', name: 'Seller' } as unknown as RequestUser;

type Call = { where: string; args?: unknown[] };

const ITEMS: Record<string, { id: string; title: string; status: string; channels: string[]; copyText: string; hashtags: string | null; project: string | null; publishAt: string | null }> = {
  draft1: { id: 'draft1', title: 'Draft post', status: 'draft', channels: ['facebook'], copyText: 'Hi', hashtags: null, project: null, publishAt: null },
  wait1: { id: 'wait1', title: 'Waiting post', status: 'waiting_approval', channels: ['facebook'], copyText: 'Hi', hashtags: null, project: null, publishAt: null },
  ok1: { id: 'ok1', title: 'Approved post', status: 'approved', channels: ['facebook', 'tiktok'], copyText: 'Great view', hashtags: '#view', project: 'Marina', publishAt: '2099-01-05T03:00:00.000Z' },
  linked: { id: 'linked', title: 'Linked post', status: 'approved', channels: ['facebook'], copyText: 'x', hashtags: null, project: null, publishAt: null },
};

function world(opts: { env?: Record<string, string>; linkedState?: string } = {}) {
  const calls: Call[] = [];
  const rec = (where: string) => (...args: unknown[]) => { calls.push({ where, args }); };
  const prisma = {
    $queryRawUnsafe: async () => [{ sum: BigInt(0), n: BigInt(0) }],
    $executeRawUnsafe: async (...args: unknown[]) => { rec('usage')(...args); return 1; },
    marketingContentItem: {
      findMany: async () => [{ id: 'ok1', title: 'Approved post' }],
      create: async (...a: unknown[]) => { rec('WRITE marketingContentItem.create')(...a); return {}; },
    },
    socialPost: {
      findFirst: async (q: { where: { context: { equals: string } } }) => (q.where.context.equals === 'linked' ? { id: 'post-9', approvalState: opts.linkedState ?? 'approved', platforms: ['facebook'] } : null),
      update: async (...a: unknown[]) => { rec('WRITE socialPost.update')(...a); return {}; },
    },
  };
  const env: Record<string, string> = { GEMINI_RELAY_URL: 'https://relay.example', ...(opts.env ?? {}) };
  const config = { get: (k: string) => env[k] };
  const content = {
    meta: async () => ({ categories: [{ code: 'project', name: 'Project' }, { code: 'offer', name: 'Promotion / Offer' }], people: [{ id: 'u-nina', name: 'Nina Writer' }, { id: 'u-dan', name: 'Dan Designer' }] }),
    one: async (_me: unknown, id: string) => { if (!ITEMS[id]) throw new NotFoundException('Content item not found'); return ITEMS[id]; },
    list: async () => ({ items: [
      { status: 'published', publishDay: '2027-01-03' }, { status: 'approved', publishDay: '2027-01-04' }, { status: 'draft', publishDay: '2027-01-20', late: { copy: true } },
      { status: 'cancelled', publishDay: '2027-01-05' },
    ] }),
    create: rec('WRITE content.create'), savePlan: rec('WRITE content.savePlan'), update: rec('WRITE content.update'),
  };
  const seo = {
    meta: async () => ({ weeks: [{ weekFrom: '2026-12-21', weekTo: '2026-12-27', status: 'ready' }, { weekFrom: '2026-12-14', weekTo: '2026-12-20', status: 'ready' }] }),
    week: async (weekTo: string) => ({ week: { weekTo }, summary: { keywords: 40, onPage1: 12, up: 5, down: 3, new: 1, gone: 0, notInGoogle: 8, impressions: 1200, clicks: 90 } }),
  };
  const ads = {
    snapshot: async () => ({ live: true, capturedAt: '2027-01-02', currency: 'THB', dataThrough: '2027-01-01', campaignDays: [
      { campaignId: 'c1', campaign: 'A', date: '2026-12-20', spend: 1000, impressions: 5000, clicks: 100, linkClicks: 80, leads: 10, results: 10 },
      { campaignId: 'c2', campaign: 'B', date: '2027-01-01', spend: 500, impressions: 2000, clicks: 40, linkClicks: 30, leads: 5, results: 5 },
      { campaignId: 'c1', campaign: 'A', date: '2026-11-01', spend: 9999, impressions: 1, clicks: 1, linkClicks: 1, leads: 1, results: 1 },
    ] }),
  };
  const socialAccounts = { list: async () => ({ accounts: [{ id: 'acc-fb', platform: 'facebook', name: 'GTG Page', connectionType: 'meta' }, { id: 'acc-ig', platform: 'instagram', name: 'GTG IG', connectionType: 'meta' }] }) };
  const socialPosts = {
    create: async (...a: unknown[]) => { rec('WRITE socialPosts.create')(...a); return { id: 'post-new' }; },
    submit: async (...a: unknown[]) => { rec('WRITE socialPosts.submit')(...a); return { ok: true }; },
  };
  const svc = new MarketingChatService(prisma as never, config as never, content as never, seo as never, ads as never, socialAccounts as never, socialPosts as never);
  const writes = () => calls.filter((c) => c.where.startsWith('WRITE'));
  const usage = () => calls.filter((c) => c.where === 'usage');
  return { svc, calls, writes, usage };
}

const answer = (o: unknown) => generate.mockResolvedValue(JSON.stringify(o));
beforeEach(() => generate.mockReset());

describe('who may use it', () => {
  it('the route carries the Content Planner\'s roles, keeps agency accounts out, and is not under the administrator-only paths', () => {
    expect(Reflect.getMetadata(ROLES_KEY, MarketingChatController)).toEqual([...CONTENT_ROLES]);
    expect(Reflect.getMetadata(INTERNAL_SECTION, MarketingChatController)).toBe('The Marketing chat');
    expect(Reflect.getMetadata('path', MarketingChatController)).toBe('marketing-chat');
    expect(isMarketingPath('/api/marketing-chat/ask')).toBe(false);
  });

  it('the server checks again: marketing, managers, the Marketing department; not a seller', async () => {
    expect(mayChat(MARKETER)).toBe(true);
    expect(mayChat(MARKETING_DEPT_STAFF)).toBe(true);
    expect(mayChat(SELLER)).toBe(false);
    const { svc, usage } = world();
    await expect(svc.ask(SELLER, { message: 'hello there' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.sendToSocial(SELLER, 'ok1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(generate).not.toHaveBeenCalled();
    expect(usage()).toHaveLength(0);
  });

  it('switched off with MARKETING_CHAT_ENABLED=false', async () => {
    const { svc } = world({ env: { MARKETING_CHAT_ENABLED: 'false' } });
    await expect(svc.ask(MARKETER, { message: 'hello there' })).rejects.toBeInstanceOf(NotFoundException);
    expect(svc.status(MARKETER).chat).toBe(false);
  });

  it('status: the three chips, the ones without a key not connected, posting only for the administrator', () => {
    const { svc } = world();
    const s = svc.status(MARKETER);
    expect(s.chat).toBe(true);
    expect(s.providers.map((p) => [p.id, p.connected, p.note])).toEqual([
      ['gemini', true, null], ['openai', false, 'Not connected yet - add the key'], ['claude', false, 'Not connected yet - add the key'],
    ]);
    expect(s.canPost).toBe(false);
    expect(svc.status(BOSS).canPost).toBe(true);
  });

  it('an AI without its key is refused, and nothing is asked of any AI', async () => {
    const { svc } = world();
    const r = await svc.ask(MARKETER, { message: 'write captions', provider: 'claude' });
    expect(r.refused).toBe(true);
    expect(r.text).toBe('Claude is not connected yet - add the key. Pick another AI.');
    expect(generate).not.toHaveBeenCalled();
  });
});

describe('nothing is written without the person', () => {
  it('fill: a NEW item window gets its fields, nothing is saved', async () => {
    answer({ tool: 'fill_page', args: { title: 'Marina sunset reel', section: 'video', category: 'project', owner: 'Nina', copyText: 'Golden hour at Marina.' }, reply: 'Filled it in.' });
    const { svc, writes, usage } = world();
    const r = await svc.ask(MARKETER, { message: 'make this a reel about Marina at sunset by Nina', page: { path: '/marketing/content', item: { id: null, status: null, form: {} } } });
    expect(r.fill?.fields).toEqual({ title: 'Marina sunset reel', section: 'video', category: 'project', ownerId: 'u-nina', copyText: 'Golden hour at Marina.' });
    expect(r.action).toBeNull();
    expect(r.text).toMatch(/press Save/);
    expect(writes()).toEqual([]);
    // the one row written: usage, tagged, without the question
    expect(usage()).toHaveLength(1);
    const [sql, ...params] = usage()[0].args as [string, ...unknown[]];
    expect(sql).toMatch(/INSERT INTO "assistant_questions"/);
    expect(sql).toMatch(/NULL,\$2/); // question_redacted is NULL
    expect(params[0]).toBe('u-nina');
    expect(String(params[6])).toMatch(new RegExp(`^${MODEL_TAG}gemini:`));
    expect(params).not.toContain('make this a reel about Marina at sunset by Nina');
  });

  it('fill with no item window open becomes a new-item card to Confirm', async () => {
    answer({ tool: 'fill_page', args: { title: 'Offer banner', category: 'offer' } });
    const { svc, writes } = world();
    const r = await svc.ask(MARKETER, { message: 'a banner for the offer', page: { path: '/marketing/seo-ranking' } });
    expect(r.fill).toBeNull();
    expect(r.action?.kind).toBe('create_item');
    expect(writes()).toEqual([]);
  });

  it('items, plans, tasks and repeating tasks are cards; the page services are never called to write', async () => {
    const { svc, writes } = world();
    answer({ tool: 'make_item', args: { title: 'New post', category: 'project' } });
    expect((await svc.ask(MARKETER, { message: 'new post' })).action).toMatchObject({ kind: 'create_item', body: { title: 'New post', ownerId: 'u-nina' } });
    answer({ tool: 'make_plan', args: { title: 'Weekly story', category: 'project', repeat: 'weekly', weekdays: 'Tue', time: '11:00' } });
    expect((await svc.ask(MARKETER, { message: 'weekly story' })).action).toMatchObject({ kind: 'create_plan', body: { repeat: 'weekly', weekdays: [2] } });
    answer({ tool: 'make_task', args: { title: 'Shoot the pool', assignee: 'Dan', due: '2027-01-06' } });
    expect((await svc.ask(MARKETER, { message: 'task for Dan' })).action).toMatchObject({ kind: 'create_task', body: { assignedToId: 'e-dan', dueDate: '2027-01-06' } });
    answer({ tool: 'make_task', args: { title: 'Reply to comments', repeat: 'daily', due: '2027-01-04', until: '2027-01-08' } });
    expect((await svc.ask(MARKETER, { message: 'every day' })).action).toMatchObject({ kind: 'create_task', repeats: 5, body: { isRecurring: true, recurringFreq: 'daily' } });
    expect(writes()).toEqual([]);
  });

  it('CONTROL: a fake that writes on ask is noticed', async () => {
    const w = world();
    (w.svc as unknown as { content: { create: (...a: unknown[]) => unknown } }).content.create('x');
    expect(w.writes()).toHaveLength(1);
  });
});

describe('posting after approval only', () => {
  it('a draft or an item waiting for approval is refused in words, even for the administrator', async () => {
    const { svc, writes } = world();
    answer({ tool: 'post_item', args: {} });
    const r = await svc.ask(BOSS, { message: 'post it', page: { path: '/marketing/content', item: { id: 'draft1', status: 'draft' } } });
    expect(r.refused).toBe(true);
    expect(r.text).toMatch(/is not approved yet \(it is Draft\)/);
    expect(r.action).toBeNull();
    answer({ tool: 'post_item', args: {} });
    expect((await svc.ask(BOSS, { message: 'post it', page: { path: '/x', item: { id: 'wait1', status: 'waiting_approval' } } })).text).toMatch(/Waiting for approval/);
    expect(writes()).toEqual([]);
  });

  it('an approved item, but the person cannot open the Social Center: refused', async () => {
    const { svc } = world();
    answer({ tool: 'post_item', args: { item: 'Approved post' } });
    const r = await svc.ask(MARKETER, { message: 'post the approved post' });
    expect(r.text).toMatch(/only the system administrator/);
    expect(r.action).toBeNull();
  });

  it('approved, for the administrator: step 1 is a card to send it to the Social Center for ITS approval', async () => {
    const { svc, writes } = world();
    answer({ tool: 'post_item', args: { item: 'Approved post' } });
    const r = await svc.ask(BOSS, { message: 'post it' });
    expect(r.action).toMatchObject({ kind: 'send_to_social', itemId: 'ok1' });
    expect(r.action?.summary.find((s) => s.label === 'Goes to')?.value).toBe('Facebook');
    expect(writes()).toEqual([]);
  });

  it('Confirm of step 1 checks again on the server, then makes the post, links it and sends it for approval', async () => {
    const { svc, writes } = world();
    await expect(svc.sendToSocial(BOSS, 'draft1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.sendToSocial(MARKETER, 'ok1')).rejects.toThrow(/only the system administrator/);
    expect(writes()).toEqual([]);
    const r = await svc.sendToSocial(BOSS, 'ok1');
    expect(r).toEqual({ postId: 'post-new', state: 'pending', problem: null });
    expect(writes().map((w) => w.where)).toEqual(['WRITE socialPosts.create', 'WRITE socialPost.update', 'WRITE socialPosts.submit']);
    expect(writes()[0].args?.[1]).toEqual({ title: 'Approved post', body: 'Great view', hashtags: '#view', platforms: ['facebook'], project: 'Marina' });
    expect(writes()[1].args?.[0]).toEqual({ where: { id: 'post-new' }, data: { context: { contentItemId: 'ok1' } } });
  });

  it('a post already made from the item is not made twice', async () => {
    const { svc, writes } = world({ linkedState: 'pending' });
    expect(await svc.sendToSocial(BOSS, 'linked')).toMatchObject({ postId: 'post-9', state: 'pending' });
    expect(writes()).toEqual([]);
  });

  it('step 2 waits for the Social Center\'s own approval', async () => {
    const { svc } = world({ linkedState: 'pending' });
    answer({ tool: 'post_item', args: {} });
    const r = await svc.ask(BOSS, { message: 'schedule it', page: { path: '/marketing/content', item: { id: 'linked', status: 'approved' } } });
    expect(r.text).toMatch(/waits for the Social Center's approval/);
    expect(r.action).toBeNull();
  });

  it('step 2, once approved there: a card to schedule it on the accounts at the time asked (Bangkok)', async () => {
    const { svc, writes } = world({ linkedState: 'approved' });
    answer({ tool: 'post_item', args: { when: '2027-01-10 18:00' } });
    const r = await svc.ask(BOSS, { message: 'schedule it', page: { path: '/marketing/content', item: { id: 'linked', status: 'approved' } } });
    expect(r.action).toEqual(expect.objectContaining({ kind: 'schedule_post', body: { postId: 'post-9', accountIds: ['acc-fb'], intendedAt: '2027-01-10T11:00:00.000Z' } }));
    expect(writes()).toEqual([]);
  });
});

describe('figures come from the pages, never from the AI', () => {
  it('ads: the Marketing Report\'s snapshot, last 30 days to its last day', async () => {
    const { svc } = world();
    answer({ tool: 'figures', args: { topic: 'ads' }, reply: 'You spent a lot.' });
    const r = await svc.ask(MARKETER, { message: 'ads figures' });
    const card = r.cards[0] as { rows: { label: string; value: unknown }[]; link: string };
    const v = (l: string) => card.rows.find((x) => x.label === l)?.value;
    expect(v('Spend')).toBe(1500);
    expect(v('Leads')).toBe(15);
    expect(v('Cost per lead')).toBe(100);
    expect(card.link).toBe('/reports?section=marketing');
  });

  it('seo: the latest week of SEO Ranking', async () => {
    const { svc } = world();
    answer({ tool: 'figures', args: { topic: 'seo' } });
    const r = await svc.ask(MARKETER, { message: 'seo' });
    expect(r.cards[0]).toMatchObject({ kind: 'figures', title: 'SEO, week 2026-12-21 to 2026-12-27', link: '/marketing/seo-ranking' });
  });

  it('posting and planner: counted from the planner\'s own list, cancelled left out', async () => {
    const { svc } = world();
    answer({ tool: 'figures', args: { topic: 'planner', from: '2027-01-01', to: '2027-01-31' } });
    const r = await svc.ask(MARKETER, { message: 'planner' });
    const rows = (r.cards[0] as { rows: { label: string; value: unknown }[] }).rows;
    expect(rows.find((x) => x.label === 'Planned')?.value).toBe(3);
    expect(rows.find((x) => x.label === 'Late')?.value).toBe(1);
  });

  it('ideas are the AI\'s own words, marked as such', async () => {
    const { svc } = world();
    answer({ tool: 'ideas', args: { kind: 'captions', items: ['Sunsets, daily.', 'Your pool, your rules.'] } });
    const r = await svc.ask(MARKETER, { message: 'captions' }) as ChatReply;
    expect(r.cards[0]).toEqual({ kind: 'ideas', title: 'Captions', use: 'copyText', items: ['Sunsets, daily.', 'Your pool, your rules.'], by: 'Gemini' });
    expect(r.text).toMatch(/Written by Gemini/);
  });
});

describe('failures are said in words', () => {
  it('the AI failing is a refused answer, recorded, not a crash', async () => {
    generate.mockRejectedValue(new Error('relay answered 502'));
    const { svc, usage } = world();
    const r = await svc.ask(MARKETER, { message: 'hello there' });
    expect(r).toMatchObject({ refused: true, text: 'Gemini did not answer: relay answered 502.' });
    expect(usage()).toHaveLength(1);
  });

  it('an answer that is no tool', async () => {
    generate.mockResolvedValue('Sure! Here are some thoughts...');
    const { svc } = world();
    expect((await svc.ask(MARKETER, { message: 'hello there' })).text).toMatch(/did not give an answer I can use/);
  });

  it('a page service refusing is said in its words', async () => {
    answer({ tool: 'post_item', args: { item: 'x' } });
    const { svc } = world();
    (svc as unknown as { prisma: { marketingContentItem: { findMany: () => Promise<unknown[]> } } }).prisma.marketingContentItem.findMany = async () => [{ id: 'gone', title: 'Gone' }];
    const r = await svc.ask(BOSS, { message: 'post it' });
    expect(r).toMatchObject({ refused: true, text: 'Content item not found' });
  });
});
