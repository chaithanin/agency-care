import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { MarketingContentController } from '../../src/marketing-content/marketing-content.controller';
import { bangkok } from '../../src/social-center/social-plan.rules';
import {
  DEFAULT_CATEGORIES, MAX_LINKS, WORKING_WEEKDAYS, afterAction, cleanPlan, itemOfPlan, missingFor, monthlyDay, planDays, publishedLinks,
} from '../../src/marketing-content/marketing-content.rules';
import { ROLE_DESIGNS_ON, handOver, roleOfSection } from '../../src/marketing-content/marketing-team.rules';
import {
  MAX_PLAN_COUNT, MONTHLY_PLAN, OLD_CATEGORY_COLORS, PAID_PROJECTS, PLAN_CATEGORIES, PROJECTS, STANDARD_PLAN_MARK, STANDARD_PLAN_MOVE_MARK, baseTitle,
  categoryColor, cleanCount,
  contrast, countOfTitle, inkOn, plansFor, projectSlug, templateOfTitle, titleWithCount, whenText,
} from '../../src/marketing-content/marketing-monthly-plan';

/**
 * The GTG Online Marketing Plan 2026 in the Content Planner (owner, 2027-01-01), against an in-memory
 * database: nothing here reaches a real one.
 *
 *   "every category need to have different color this is a repeated plan that we need to do monthly
 *    plan set recurring task under each position related to the content"
 */

// ── a small in-memory Prisma: just the filters the service uses ────────────────────────────────
type Rec = Record<string, any>;
function matches(row: Rec, where: Rec | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'AND') return (cond as Rec[]).every((c) => matches(row, c));
    if (k === 'OR') return (cond as Rec[]).some((c) => matches(row, c));
    if (k === 'NOT') return !matches(row, cond);
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    if (typeof cond !== 'object' || Array.isArray(cond)) return v === cond;
    return Object.entries(cond as Rec).every(([op, x]) => {
      switch (op) {
        case 'in': return (x as unknown[]).includes(v);
        case 'notIn': return !(x as unknown[]).includes(v);
        case 'has': return Array.isArray(v) && v.includes(x);
        case 'hasSome': return Array.isArray(v) && (x as unknown[]).some((y) => v.includes(y));
        case 'not': return x === null ? v != null : v !== x;
        case 'gte': return v != null && v >= x;
        case 'lte': return v != null && v <= x;
        case 'lt': return v != null && v < x;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
let seq = 0;
function table(rows: Rec[] = [], unique?: (a: Rec, b: Rec) => boolean) {
  const apply = (r: Rec, data: Rec) => { for (const [k, v] of Object.entries(data)) r[k] = v; r.updatedAt = new Date(); };
  const make = (data: Rec) => ({ id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], channels: [], ...data });
  return {
    rows,
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x.id === where.id); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec = {}) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => {
      const row = make(data);
      if (unique && rows.some((r) => unique(r, row))) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      rows.push(row);
      return row;
    },
    createMany: async ({ data, skipDuplicates }: Rec) => {
      let count = 0;
      for (const d of data as Rec[]) {
        const row = make(d);
        if (unique && rows.some((r) => unique(r, row))) { if (skipDuplicates) continue; throw Object.assign(new Error('dup'), { code: 'P2002' }); }
        rows.push(row); count += 1;
      }
      return { count };
    },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; apply(r, data); return r; },
    updateMany: async ({ where, data }: Rec) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => apply(r, data)); return { count: hit.length }; },
    groupBy: async () => [],
  };
}

// made-up people: Freya, Thom and Pook in three of the five roles, the Graphic Designer and Video Creation open
const USERS = [
  { id: 'freya', name: 'Freya', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'thom', name: 'Thom', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'pook', name: 'Pook', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'gina', name: 'Gina', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'nok', name: 'Nok', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
];
const T0 = new Date('2026-12-31T02:00:00Z');
const HOLDERS: [string, string][] = [['marketing_manager', 'freya'], ['seo_web_email', 'thom'], ['online_analyst', 'pook']];

function setup(holders = HOLDERS, masterData: Rec[] = []) {
  const db: Rec = {
    marketingContentItem: table([], (a, b) => !!a.planId && a.planId === b.planId && a.planDay === b.planDay),
    marketingContentPlan: table(),
    marketingApproval: table(),
    marketingContentStep: table(),
    marketingRoleHolder: table(holders.map(([role, userId], i) => ({ id: `h${i}`, role, userId, fromAt: T0, toAt: null, setById: 'boss', endedById: null })), (a, b) => a.role === b.role && a.toAt == null && b.toAt == null),
    attachment: table(),
    taskComment: table(),
    auditLog: table(),
    user: table(USERS.map((u) => ({ ...u }))),
    employee: table(),
    masterData: table(masterData, (a, b) => a.category === b.category && a.code === b.code),
    marketingBudget: table(),
  };
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const sent: { key: string; to: string; title: string; body: string }[] = [];
  const notif = { createInAppFor: jest.fn(async (key: string, to: string, title: string, body: string) => { sent.push({ key, to, title, body }); return { id: 'n' }; }) };
  const audit = { log: jest.fn(async () => undefined) };
  return { db, sent, audit, svc: new MarketingContentService(db as any, audit as any, notif as any) };
}
const me = (id: string, role = 'marketing') => ({ id, name: USERS.find((u) => u.id === id)?.name ?? id, role, activeRole: role, additionalRoles: [], isImpersonated: false, email: '' }) as any;
const today = () => bangkok(Date.now()).day;
const nextMonth = () => { const [y, m] = today().split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };
const ALL_CATS = [...PLAN_CATEGORIES.map((c) => c.code), ...DEFAULT_CATEGORIES.map((c) => c.code)];

// ── the categories and their colours ─────────────────────────────────────────────────────────────

describe('every category has a colour of its own', () => {
  it('the plan\'s 14 task types and the 9 from before: 23 colours, none the same', () => {
    expect(PLAN_CATEGORIES.map((c) => c.code)).toEqual([
      'stories', 'posts', 'video', 'group_shares', 'marketplace', 'gmb', 'blog', 'pr', 'agency_promo', 'price_list', 'construction', 'investment_video', 'newsletter', 'ads',
    ]);
    const colours = ALL_CATS.map((c) => categoryColor(c));
    expect(new Set(colours).size).toBe(23);
    expect(Object.keys(OLD_CATEGORY_COLORS).sort()).toEqual(DEFAULT_CATEGORIES.map((c) => c.code).sort());
  });

  it('the words on every colour read well (at least 4.5 : 1)', () => {
    for (const code of ALL_CATS) {
      const c = categoryColor(code);
      expect(contrast(c, inkOn(c))).toBeGreaterThanOrEqual(4.5);
    }
    // the plan's types are strong colours with white words; the older ones light, with dark words
    expect(PLAN_CATEGORIES.every((c) => inkOn(c.color) === '#FFFFFF')).toBe(true);
    expect(Object.values(OLD_CATEGORY_COLORS).every((c) => inkOn(c) === '#1A1A1A')).toBe(true);
  });

  it('a Master Data colour wins; a category with none gets a steady spare one', () => {
    expect(categoryColor('stories', '#00ff00')).toBe('#00FF00');
    expect(categoryColor('stories', 'green')).toBe('#C2185B');
    expect(categoryColor('team_own')).toBe(categoryColor('team_own'));
    expect(categoryColor('team_own')).toMatch(/^#[0-9A-F]{6}$/);
  });
});

// ── the plan itself ─────────────────────────────────────────────────────────────────────────────

describe('the monthly plan follows the GTG plan and the owner\'s split', () => {
  const by = (key: string) => MONTHLY_PLAN.find((t) => t.key === key)!;

  it('26 repeat plans, one card per task per day, each under its position', () => {
    expect(MONTHLY_PLAN).toHaveLength(26);
    expect(new Set(MONTHLY_PLAN.map((t) => t.title)).size).toBe(26);
    expect(new Set(MONTHLY_PLAN.map((t) => t.key)).size).toBe(26);
    const under = Object.fromEntries(MONTHLY_PLAN.map((t) => [t.key, t.writer]));
    expect(under).toEqual({
      stories_main: 'marketing_manager', ...Object.fromEntries(PROJECTS.map((p) => [`story_${projectSlug(p)}`, 'marketing_manager'])),
      posts_main: 'marketing_manager', construction: 'marketing_manager',
      agency_promo: 'marketing_manager', price_list: 'marketing_manager',
      video_main: 'video_creation', investment_video: 'video_creation', ad_videos: 'video_creation',
      gmb: 'seo_web_email', blogs: 'seo_web_email', pr_1: 'seo_web_email', pr_2: 'seo_web_email', newsletter: 'seo_web_email',
      photo_ads: 'online_analyst', ads_check: 'online_analyst',
    });
    // each plan's type of work is its position's own, so it moves when the person changes
    for (const t of MONTHLY_PLAN) expect(roleOfSection(t.section)).toBe(t.writer);
    // the pictures for posts and ads are the Graphic Designer's, and that place moves with them too
    for (const t of MONTHLY_PLAN.filter((x) => x.designer === 'graphic_designer')) expect(ROLE_DESIGNS_ON.graphic_designer).toContain(t.section);
    expect(by('posts_main').designer).toBe('graphic_designer');
    expect(by('photo_ads').designer).toBe('graphic_designer');
  });

  it('Marketing\'s jobs only: no plan for group shares or Marketplace, which are Online sales\'', () => {
    const cats = new Set(MONTHLY_PLAN.map((t) => t.category));
    expect(cats.has('group_shares')).toBe(false);
    expect(cats.has('marketplace')).toBe(false);
    for (const t of MONTHLY_PLAN) expect(PLAN_CATEGORIES.some((c) => c.code === t.category)).toBe(true);
  });

  it('the counts and days of the plan\'s table', () => {
    expect(by('stories_main')).toMatchObject({ repeat: 'weekly', weekdays: [0, 1, 2, 3, 4, 5, 6], project: null });
    expect(PROJECTS).toHaveLength(11);
    expect(by('posts_main').weekdays).toHaveLength(2); // 2 a week per page
    expect(by('video_main').weekdays).toHaveLength(1); // 1 a week per page
    expect(by('gmb').weekdays).toHaveLength(2); // 2 a week per profile, 13 profiles
    expect(by('blogs').weekdays).toHaveLength(3); // 3 a week per site, 3 sites
    expect(by('agency_promo').weekdays).toEqual([2]); // every Tuesday
    expect([by('pr_1').monthDay, by('pr_2').monthDay]).toEqual([8, 22]); // 2 a month
    expect(by('construction')).toMatchObject({ repeat: 'monthly', monthDay: 15, weekdays: [] });
    expect(by('price_list')).toMatchObject({ repeat: 'monthly', monthDay: 1, weekdays: [...WORKING_WEEKDAYS] });
    expect(by('ads_check')).toMatchObject({ repeat: 'monthly', monthDay: 31 });
    expect(by('photo_ads').brief).toContain(PAID_PROJECTS.join(', '));
    expect(whenText(by('stories_main'))).toBe('Every day at 09:00');
    expect(whenText(by('posts_main'))).toBe('Every Mon, Thu at 11:00');
    expect(whenText(by('price_list'))).toBe('Every month on the first working day at 09:00');
    expect(whenText(by('investment_video'))).toBe('Every month on day 25 (or the next working day) at 17:00');
    expect(whenText(by('ads_check'))).toBe('Every month on the last day at 16:00');
  });

  it('sent for approval a week before it goes out: the design (with the request) 7 days before, the copy 9', () => {
    for (const t of MONTHLY_PLAN.filter((x) => x.key !== 'ads_check')) expect([t.copyLeadDays, t.designLeadDays]).toEqual([9, 7]);
    // the month-end ads check is judged on the day, after the month
    expect([by('ads_check').copyLeadDays, by('ads_check').designLeadDays]).toEqual([0, 0]);
  });

  it('every plan is a plan the planner accepts, the brief in its guideline box and the copy left to write', () => {
    for (const r of plansFor({ marketing_manager: 'freya', seo_web_email: 'thom', online_analyst: 'pook' }, { startsOn: '2027-02-01', approverId: 'boss', loaderId: 'boss' })) {
      const { value, problems } = cleanPlan({ ...r.plan!, workingDay: r.plan!.weekdays.length > 0 && r.plan!.repeat === 'monthly' }, ALL_CATS);
      expect(problems).toEqual([]);
      expect(value!.copyText).toBe('');
      expect(value!.visualGuide).toBe(r.template.brief);
      expect(value!.weekdays).toEqual(r.template.weekdays);
    }
  });
});

describe('who gets each plan today', () => {
  const holders = { marketing_manager: 'freya', seo_web_email: 'thom', online_analyst: 'pook' };
  const rows = plansFor(holders, { startsOn: '2027-02-01', approverId: 'boss', loaderId: 'boss' });
  const of = (key: string) => rows.find((r) => r.template.key === key)!;

  it('a position\'s holder; an open position\'s work with the Marketing manager', () => {
    expect(of('gmb').writer).toEqual({ userId: 'thom', via: 'holder' });
    expect(of('photo_ads').writer).toEqual({ userId: 'pook', via: 'holder' });
    // the Graphic Designer and Video Creation are open: their places are Freya's until someone holds them
    expect(of('photo_ads').designer).toEqual({ userId: 'freya', via: 'manager' });
    expect(of('video_main').writer).toEqual({ userId: 'freya', via: 'manager' });
    expect(of('posts_main').plan).toMatchObject({ ownerId: 'freya', designerId: 'freya' });
    expect(of('stories_main').plan).toMatchObject({ ownerId: 'freya', designerId: null });
  });

  it('nobody in the position or as Marketing manager: the person loading it, until they hand it on', () => {
    const r = plansFor({}, { startsOn: '2027-02-01', approverId: null, loaderId: 'boss' });
    expect(r.every((x) => x.writer.userId === 'boss' && x.writer.via === 'you')).toBe(true);
  });

  it('the approver goes on every plan but the ones they write', () => {
    expect(of('gmb').plan!.approverId).toBe('boss');
    const self = plansFor(holders, { startsOn: '2027-02-01', approverId: 'freya', loaderId: 'boss' });
    expect(self.find((r) => r.template.key === 'stories_main')!.plan!.approverId).toBeNull();
    expect(self.find((r) => r.template.key === 'gmb')!.plan!.approverId).toBe('freya');
  });
});

// ── what one card counts, for the Reports ────────────────────────────────────────────────────

describe('each task says how many pieces one card is, and a card finds its task by its title', () => {
  it('counts the "· N" of the title, else one', () => {
    const count = Object.fromEntries(MONTHLY_PLAN.map((t) => [t.key, t.count]));
    expect(count).toEqual({
      stories_main: 6, ...Object.fromEntries(PROJECTS.map((p) => [`story_${projectSlug(p)}`, 1])), posts_main: 2, construction: 1, agency_promo: 1, price_list: 1,
      video_main: 2, investment_video: 1, ad_videos: 8, gmb: 13, blogs: 3, pr_1: 1, pr_2: 1, newsletter: 1, photo_ads: 12, ads_check: 1,
    });
    expect(countOfTitle('Something · 0x')).toBe(1);
    expect(countOfTitle('  Blogs · 3  ')).toBe(3);
  });

  it('finds the task of a plan, and of a card made from it (" · 5 Jan", " · 5 Sept"), and nothing for a plan made by hand', () => {
    expect(templateOfTitle('Google My Business · 13')?.key).toBe('gmb');
    expect(templateOfTitle('Google My Business · 13 · 5 Jan')?.key).toBe('gmb');
    expect(templateOfTitle('Story – The Cloud · 25 Sept')?.key).toBe('story_the_cloud');
    // the amount the team gave it since is not looked at
    expect(templateOfTitle('Google My Business · 8')?.key).toBe('gmb');
    expect(templateOfTitle('Story – The Cloud · 2 · 5 Jan')?.key).toBe('story_the_cloud');
    expect(templateOfTitle('Stories – main pages · 4 · 1 Feb')?.key).toBe('stories_main');
    expect(templateOfTitle('Newsletter · 3')).toBeNull(); // not a title of the plan's
    expect(templateOfTitle('stories – MAIN pages · 6 · 1 Feb')?.key).toBe('stories_main');
    expect(templateOfTitle('PR / press release (2 of 2) · 22 Feb')?.key).toBe('pr_2');
    expect(templateOfTitle('Weekly project spotlight · 4 Jan')).toBeNull();
    // a card's title is made by itemOfPlan: the same lookup reads it back for every task and every month
    for (const t of MONTHLY_PLAN) {
      for (const day of ['2027-01-05', '2027-09-25', '2027-12-31']) {
        const card = itemOfPlan({ ...plansFor([], { startsOn: '2027-01-01', approverId: null, loaderId: 'u-me' }).find((x) => x.template.key === t.key)!.plan!, id: 'p1' }, day);
        expect(templateOfTitle(card.title)?.key).toBe(t.key);
      }
    }
  });
});

// ── a monthly plan on a working day ────────────────────────────────────────────────────────────

describe('"1st working day" and "last week of the month" with no new kind of repeat', () => {
  it('the 1st, or the next Monday to Friday', () => {
    const W = [...WORKING_WEEKDAYS];
    expect(monthlyDay(2027, 1, 1, W)).toBe(1); // Mon 1 Feb 2027
    expect(monthlyDay(2027, 4, 1, W)).toBe(3); // Sat 1 May 2027 → Mon 3
    expect(monthlyDay(2028, 0, 1, W)).toBe(3); // Sat 1 Jan 2028 → Mon 3
    expect(monthlyDay(2027, 4, 1, [])).toBe(1); // no working day asked: the 1st, whatever it is
    // past the month's end it stays in its month: the last working day before
    expect(monthlyDay(2027, 6, 31, W)).toBe(30); // Sat 31 Jul 2027 → Fri 30
  });

  it('the 25th or the next working day is always in the month\'s last week', () => {
    for (let i = 0; i < 36; i += 1) {
      const y = 2027 + Math.floor(i / 12), m0 = i % 12;
      const last = new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
      const d = monthlyDay(y, m0, 25, [...WORKING_WEEKDAYS]);
      expect(d).toBeGreaterThan(last - 7);
      expect([1, 2, 3, 4, 5]).toContain(new Date(Date.UTC(y, m0, d)).getUTCDay());
    }
  });

  it('planDays follows it; a weekly plan turned monthly does not carry its weekdays over', () => {
    const base = { title: 'Price list', category: 'price_list', ownerId: 'freya', channels: [], repeat: 'monthly', monthDay: 1, time: '09:00', startsOn: '2027-04-01' };
    const wd = cleanPlan({ ...base, workingDay: true }, ALL_CATS).value!;
    expect(wd.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(planDays(wd, '2027-04-01', '2027-06-30')).toEqual(['2027-04-01', '2027-05-03', '2027-06-01']);
    const plain = cleanPlan(base, ALL_CATS).value!;
    expect(planDays(plain, '2027-04-01', '2027-06-30')).toEqual(['2027-04-01', '2027-05-01', '2027-06-01']);
    // a weekly Mon + Thu plan switched to monthly: the weekdays go, it is not a working-day plan
    expect(cleanPlan({ ...base, weekdays: [1, 4] }, ALL_CATS).value!.weekdays).toEqual([]);
    // an edit that does not say keeps what the plan had; one that says off, turns it off
    expect(cleanPlan({ time: '10:00' }, ALL_CATS, wd).value!.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(cleanPlan({ workingDay: false }, ALL_CATS, wd).value!.weekdays).toEqual([]);
  });
});

// ── the links of one card ──────────────────────────────────────────────────────────────────────

describe('one card, several links ("Stories – main pages · 6")', () => {
  it('one per line, or split by spaces or commas; each once; each https', () => {
    expect(publishedLinks('https://fb.com/s/1\nhttps://fb.com/s/2 , https://fb.com/s/1 https://ig.com/s/3')).toEqual({ links: ['https://fb.com/s/1', 'https://fb.com/s/2', 'https://ig.com/s/3'], problem: null });
    expect(publishedLinks('https://fb.com/s/1\nhttp://fb.com/s/2').problem).toMatch(/Every link must start with https/);
    expect(publishedLinks('https://fb.com/s/1\nnot-a-link').problem).toBe('"not-a-link" is not a link');
    expect(publishedLinks('not-a-link').problem).toBe('That is not a link');
    const many = Array.from({ length: MAX_LINKS + 1 }, (_, i) => `https://fb.com/s/${i}`).join('\n');
    expect(publishedLinks(many).problem).toBe(`Paste at most ${MAX_LINKS} links`);
  });

  it('publishing asks for at least one, and keeps them all', () => {
    const item = { title: 'Stories', category: 'stories', approverId: 'boss', copyText: 'x', canvaUrl: null, channels: ['facebook'], section: 'post', status: 'approved' } as any;
    expect(missingFor('publish', item, { url: '' })).toBe('Paste the link to what was published');
    expect(missingFor('publish', item, { url: 'https://fb.com/s/1\nhttps://fb.com/s/2' })).toBeNull();
    const now = new Date('2027-02-01T05:00:00Z');
    expect(afterAction('publish', { version: 1 }, 'freya', { url: ' https://fb.com/s/1\nhttps://fb.com/s/2 ' }, now)).toMatchObject({ publishedUrl: 'https://fb.com/s/1\nhttps://fb.com/s/2' });
    // a card with no online channel keeps a note as it was typed, as before
    expect(afterAction('publish', { version: 1 }, 'freya', { url: 'Handed to Agency Support' }, now)).toMatchObject({ publishedUrl: 'Handed to Agency Support' });
  });
});

// ── the Graphic Designer's place moves with the person ────────────────────────────────────────

describe('the pictures of posts and ads move when the Graphic Designer changes', () => {
  it('only the designer place moves; the writer stays', () => {
    const it = { id: 'a', status: 'draft', ownerId: 'freya', designerId: 'gina', approverId: 'boss' };
    expect(handOver(it, 'gina', 'nok', false, 'design')).toEqual({ patch: { designerId: 'nok' } });
  });

  it('setRole moves a post\'s and an ad\'s designer (items and plans), not the work of other types', async () => {
    const { db, svc } = setup([...HOLDERS, ['graphic_designer', 'gina']]);
    const base = { status: 'draft', approverId: 'boss', publishAt: new Date('2027-02-10T04:00:00Z'), copyDueOn: null, designDueOn: null, taggedIds: [], version: 1 };
    db.marketingContentItem.rows.push(
      { id: 'post', title: 'Post', section: 'post', ownerId: 'freya', designerId: 'gina', ...base },
      { id: 'ad', title: 'Ad', section: 'ads', ownerId: 'pook', designerId: 'gina', ...base },
      { id: 'blog', title: 'Blog', section: 'seo_blog', ownerId: 'thom', designerId: 'gina', ...base },
      { id: 'done', title: 'Old post', section: 'post', ownerId: 'freya', designerId: 'gina', ...base, status: 'published' },
    );
    db.marketingContentPlan.rows.push({ id: 'pl', title: 'Posts', section: 'post', ownerId: 'freya', designerId: 'gina', approverId: 'boss', active: true });
    const r = await svc.setRole(me('boss', 'manager'), 'graphic_designer', { userId: 'nok' });
    const row = (id: string) => db.marketingContentItem.rows.find((x: Rec) => x.id === id);
    expect([row('post').designerId, row('ad').designerId, row('blog').designerId, row('done').designerId]).toEqual(['nok', 'nok', 'gina', 'gina']);
    expect([row('post').ownerId, row('ad').ownerId]).toEqual(['freya', 'pook']);
    expect(db.marketingContentPlan.rows[0].designerId).toBe('nok');
    expect(r).toMatchObject({ moved: 2, plans: 1 });
  });

  it('filling the open position takes the pictures the Marketing manager held for it', async () => {
    const { db, svc } = setup();
    db.marketingContentPlan.rows.push({ id: 'pl', title: 'Posts', section: 'post', ownerId: 'freya', designerId: 'freya', approverId: 'boss', active: true });
    await svc.setRole(me('freya'), 'graphic_designer', { userId: 'gina' });
    expect(db.marketingContentPlan.rows[0]).toMatchObject({ ownerId: 'freya', designerId: 'gina' });
  });
});

// ── the service: preview, load, the calendar's planned days ───────────────────────────────────

describe('loading the monthly plan', () => {
  it('the preview: every plan with its position, its person, its colour and its first days', async () => {
    const { svc } = setup();
    const t = await svc.monthlyTemplate(me('freya'), {});
    expect(t.startsOn).toBe(nextMonth());
    expect(t.canLoad).toBe(true);
    expect(t.plans).toHaveLength(26);
    expect(t.maxCount).toBe(MAX_PLAN_COUNT);
    expect(t.plans.find((p) => p.key === 'story_the_cloud')).toMatchObject({ title: 'Story – The Cloud', count: 1, project: 'The Cloud', exists: false });
    const gmb = t.plans.find((p) => p.key === 'gmb')!;
    expect(gmb).toMatchObject({ roleName: 'SEO / Website / Email marketing', writer: { person: { id: 'thom', name: 'Thom' }, via: 'holder' }, color: '#00695C', ink: '#FFFFFF', exists: false });
    expect(gmb.first).toHaveLength(3);
    expect(t.plans.find((p) => p.key === 'video_main')!.writer).toMatchObject({ person: { id: 'freya' }, via: 'manager' });
    expect(t.categories.every((c) => !c.missing)).toBe(true);
    // a start in the past is not offered: next month's first day instead
    expect((await svc.monthlyTemplate(me('freya'), { startsOn: '2020-01-01' })).startsOn).toBe(nextMonth());
  });

  it('only a manager or the Marketing manager loads it', async () => {
    const { svc } = setup();
    expect((await svc.monthlyTemplate(me('thom'), {})).canLoad).toBe(false);
    await expect(svc.loadMonthly(me('thom'), { startsOn: nextMonth() })).rejects.toThrow('Only a manager or the Marketing manager can load the monthly plan');
  });

  it('makes the 26 repeat plans once: pressing again adds nothing', async () => {
    const { db, svc, audit } = setup();
    const r = await svc.loadMonthly(me('boss', 'manager'), { startsOn: nextMonth(), approverId: 'boss' });
    expect(r.created).toHaveLength(26);
    expect(r.skipped).toEqual([]);
    expect(db.marketingContentPlan.rows).toHaveLength(26);
    const plan = (title: string) => db.marketingContentPlan.rows.find((p: Rec) => p.title === title);
    expect(plan('Price list to agencies – sale + rent')).toMatchObject({ repeat: 'monthly', monthDay: 1, weekdays: [1, 2, 3, 4, 5], category: 'price_list', ownerId: 'freya', designerId: 'freya', approverId: 'boss', createdById: 'boss' });
    expect(plan('Google My Business · 13')).toMatchObject({ section: 'seo_blog', ownerId: 'thom', copyLeadDays: 9, designLeadDays: 7 });
    expect(audit.log).toHaveBeenCalledWith('boss', 'create', 'marketing_content_plan', expect.any(String), expect.objectContaining({ from: 'monthly_plan' }));
    const again = await svc.loadMonthly(me('boss', 'manager'), { startsOn: nextMonth() });
    expect(again.created).toEqual([]);
    expect(again.skipped).toHaveLength(26);
    expect(again.skipped[0].why).toBe('Already a repeat plan');
    expect(db.marketingContentPlan.rows).toHaveLength(26);
  });

  it('only the plans ticked; a start before today or a non-manager approver is refused', async () => {
    const { db, svc } = setup();
    await expect(svc.loadMonthly(me('freya'), { startsOn: '2020-01-01' })).rejects.toThrow('The plan cannot start before today');
    await expect(svc.loadMonthly(me('freya'), { startsOn: nextMonth(), approverId: 'thom' })).rejects.toThrow('The approver must be a manager');
    const r = await svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['gmb', 'blogs'] });
    expect(r.created.map((c) => c.key)).toEqual(['gmb', 'blogs']);
    expect(db.marketingContentPlan.rows).toHaveLength(2);
  });

  it('starting today makes the first three weeks of cards at once, with one note a person', async () => {
    const { db, svc, sent } = setup();
    const r = await svc.loadMonthly(me('boss', 'manager'), { startsOn: today(), keys: ['stories_main', 'story_the_cloud', 'gmb'] });
    expect(r.made).toBeGreaterThan(40); // two daily plans and two days a week, for 22 days
    expect(db.marketingContentItem.rows.every((i: Rec) => i.status === 'draft')).toBe(true);
    const stories = db.marketingContentItem.rows.filter((i: Rec) => i.category === 'stories');
    expect(stories.map((i: Rec) => i.title).every((t: string) => /^(Stories – main pages · 6|Story – The Cloud) · /.test(t))).toBe(true);
    // a project's Story carries its project, for the Project filter
    expect(stories.filter((i: Rec) => i.title.startsWith('Story – The Cloud')).every((i: Rec) => i.project === 'The Cloud')).toBe(true);
    // the plans loaded together make one note a person (26 plans are not 26 notes)
    const toFreya = sent.filter((s) => s.to === 'freya');
    expect(toFreya).toHaveLength(1);
    expect(toFreya[0].title).toMatch(/new content items from 2 repeat plans$/);
    expect(sent.filter((s) => s.to === 'thom')).toHaveLength(1);
  });

  it('the nightly run tells each person once, however many plans made cards', async () => {
    const { db, svc, sent } = setup();
    await svc.loadMonthly(me('boss', 'manager'), { startsOn: nextMonth(), keys: ['stories_main', 'story_the_cloud', 'posts_main'] });
    // the night: the plans were made up to yesterday, and make their next day now
    for (const p of db.marketingContentPlan.rows) { p.madeUntil = null; p.startsOn = new Date(`${today()}T00:00:00Z`); }
    db.marketingContentItem.rows.length = 0;
    sent.length = 0;
    await svc.makeFromPlans();
    const toFreya = sent.filter((s) => s.to === 'freya');
    expect(toFreya).toHaveLength(1);
    expect(toFreya[0].title).toMatch(/new content items from 3 repeat plans$/);
    expect(toFreya[0].body).toContain('Stories – main pages · 6');
  });

  it('a team that keeps its categories in Master Data gets the plan\'s task types added there, with their colours', async () => {
    const { db, svc } = setup(HOLDERS, [{ id: 'm1', category: 'marketing_content_category', code: 'project', nameEn: 'Projects', nameTh: 'Projects', sortOrder: 0, isActive: true, metadata: null }]);
    expect((await svc.monthlyTemplate(me('freya'), {})).categories.filter((c) => c.missing)).toHaveLength(14);
    const r = await svc.loadMonthly(me('freya'), { startsOn: nextMonth() });
    expect(r.categoriesAdded).toHaveLength(14);
    expect(r.created).toHaveLength(26);
    expect(db.masterData.rows.find((m: Rec) => m.code === 'stories')).toMatchObject({ nameEn: 'Stories', isActive: true, metadata: { color: '#C2185B' } });
    const meta = await svc.meta(me('freya'));
    expect(meta.categories.find((c) => c.code === 'stories')).toMatchObject({ color: '#C2185B', ink: '#FFFFFF' });
    expect(meta.categories.find((c) => c.code === 'project')).toMatchObject({ name: 'Projects', color: '#BBDEFB', ink: '#1A1A1A' });
  });

  it('a category the team switched off stays off, and its plans say why', async () => {
    const { svc } = setup(HOLDERS, [
      { id: 'm1', category: 'marketing_content_category', code: 'project', nameEn: 'Projects', nameTh: 'Projects', sortOrder: 0, isActive: true, metadata: null },
      { id: 'm2', category: 'marketing_content_category', code: 'gmb', nameEn: 'GMB', nameTh: 'GMB', sortOrder: 1, isActive: false, metadata: null },
    ]);
    const r = await svc.loadMonthly(me('freya'), { startsOn: nextMonth() });
    expect(r.created).toHaveLength(25);
    expect(r.skipped).toEqual([{ key: 'gmb', title: 'Google My Business · 13', why: 'Choose one of the categories' }]);
  });

  it('the calendar sees the days of the plan whose cards are not made yet', async () => {
    const { svc } = setup();
    await svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['construction', 'pr_1'] });
    const start = nextMonth();
    const end = new Date(Date.parse(`${start}T00:00:00Z`) + 27 * 86_400_000).toISOString().slice(0, 10);
    const r = await svc.plannedDays({ from: start, to: end });
    expect(r.days.map((d) => `${d.day.slice(8)} ${d.title}`)).toEqual(['08 PR / press release (1 of 2)', '15 Construction update']);
    expect(r.days[0]).toMatchObject({ category: 'pr', time: '10:00', section: 'seo_blog' });
  });

  it('the meta says who may load it, and each category\'s colour', async () => {
    const { svc } = setup();
    const m = await svc.meta(me('freya'));
    expect(m.canLoadPlan).toBe(true);
    expect(m.categories.slice(0, 2)).toEqual([
      { code: 'stories', name: 'Stories', color: '#C2185B', ink: '#FFFFFF' },
      { code: 'posts', name: 'Posts', color: '#1565C0', ink: '#FFFFFF' },
    ]);
    expect(m.categories).toHaveLength(23);
    expect((await svc.meta(me('thom'))).canLoadPlan).toBe(false);
  });
});

describe('the routes', () => {
  it('the preview, the load and the planned days are planner routes', () => {
    const names = Object.getOwnPropertyNames(MarketingContentController.prototype);
    expect(names).toEqual(expect.arrayContaining(['template', 'loadTemplate', 'planDays']));
    const path = (m: string) => Reflect.getMetadata('path', (MarketingContentController.prototype as any)[m]);
    expect([path('template'), path('loadTemplate'), path('planDays')]).toEqual(['plans/template', 'plans/template', 'plans/days']);
  });
});

// ── 2027-01-02: a Story a day for each project, the amounts, the standard plan at the deploy ───

describe('a Story a day for every project (owner, 2027-01-02: "story make it every projects 1 story per day")', () => {
  const stories = MONTHLY_PLAN.filter((t) => t.key.startsWith('story_'));

  it('one plan per project, every day, with its project for the Project filter', () => {
    expect(stories.map((t) => t.project)).toEqual([...PROJECTS]);
    for (const t of stories) {
      expect(t).toMatchObject({ category: 'stories', section: 'post', writer: 'marketing_manager', repeat: 'weekly', weekdays: [0, 1, 2, 3, 4, 5, 6], count: 1 });
      expect(t.title).toBe(`Story – ${t.project}`);
      expect(t.brief).toContain(`1 Story today on the ${t.project} page.`);
    }
    // the old single card for the eleven is gone
    expect(MONTHLY_PLAN.some((t) => /project pages/.test(t.title))).toBe(false);
    expect(projectSlug('LOVE IT Wongamat Beach')).toBe('love_it_wongamat_beach');
  });

  it('the plan it makes carries the project, and so does each card', () => {
    const plan = plansFor({ marketing_manager: 'freya' }, { startsOn: '2027-02-01', approverId: null, loaderId: 'boss' }).find((x) => x.template.key === 'story_the_cloud')!.plan!;
    expect(plan).toMatchObject({ title: 'Story – The Cloud', project: 'The Cloud', ownerId: 'freya' });
    expect(itemOfPlan({ ...plan, id: 'p1' }, '2027-02-03')).toMatchObject({ title: 'Story – The Cloud · 3 Feb', project: 'The Cloud' });
  });
});

describe('how many one card is, up or down (owner: "option to fix the amount of the post increase or decrease")', () => {
  it('the title says it: "· N" from 2, none for one piece; the amount stays between 1 and 50', () => {
    expect(titleWithCount('Stories – main pages · 6', 8)).toBe('Stories – main pages · 8');
    expect(titleWithCount('Stories – main pages · 6', 1)).toBe('Stories – main pages');
    expect(titleWithCount('Story – The Cloud', 2)).toBe('Story – The Cloud · 2');
    expect(titleWithCount('Blogs · 3', 0)).toBe('Blogs');
    expect(titleWithCount('Blogs · 3', 500)).toBe(`Blogs · ${MAX_PLAN_COUNT}`);
    expect(baseTitle(' Google My Business · 13 ')).toBe('Google My Business');
    expect(countOfTitle(titleWithCount('Google My Business · 13', 20))).toBe(20);
    expect([cleanCount(3), cleanCount('7'), cleanCount(0), cleanCount(51), cleanCount(2.5), cleanCount('x'), cleanCount(null)]).toEqual([3, 7, null, null, null, null, null]);
  });

  it('a changed amount goes in the title, and the brief says it is not the plan\'s own', () => {
    const rows = plansFor({ marketing_manager: 'freya' }, { startsOn: '2027-02-01', approverId: null, loaderId: 'boss', counts: { stories_main: 8, gmb: 13, blogs: 99 } });
    const of = (k: string) => rows.find((r) => r.template.key === k)!.plan!;
    expect(of('stories_main').title).toBe('Stories – main pages · 8');
    expect(of('stories_main').visualGuide).toMatch(/^How many: 8 \(the plan's standard is 6\)\.\n6 Stories today/);
    expect(of('gmb').title).toBe('Google My Business · 13'); // the same as the plan's: nothing said
    expect(of('gmb').visualGuide).not.toMatch(/^How many/);
    expect(of('blogs').title).toBe('Blogs · 3'); // not 1 to 50: the plan's own
  });

  it('the load takes the amounts; one that is not 1 to 50 is refused; a plan of the task at another amount counts as there', async () => {
    const { db, svc } = setup();
    await expect(svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['gmb'], counts: { gmb: 0 } })).rejects.toThrow('How many must be a whole number from 1 to 50');
    await expect(svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['gmb'], counts: [5] })).rejects.toThrow('The amounts must be a list of plans and numbers');
    const r = await svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['gmb', 'story_the_cloud'], counts: { gmb: 10, story_the_cloud: 2 } });
    expect(r.created.map((c) => c.title)).toEqual(['Story – The Cloud · 2', 'Google My Business · 10']);
    expect(db.marketingContentPlan.rows.find((p: Rec) => p.title === 'Story – The Cloud · 2')).toMatchObject({ project: 'The Cloud' });
    // pressing again, at the plan's own amounts: the tasks are there already
    const again = await svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['gmb', 'story_the_cloud'] });
    expect(again.created).toEqual([]);
    expect(again.skipped.map((s) => s.why)).toEqual(['Already a repeat plan', 'Already a repeat plan']);
    const t = await svc.monthlyTemplate(me('freya'), {});
    expect(t.plans.filter((p) => p.exists).map((p) => p.key).sort()).toEqual(['gmb', 'story_the_cloud']);
  });

  it('a plan changed to another amount later keeps being found as its task', async () => {
    const { db, svc } = setup();
    await svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['posts_main'] });
    const p = db.marketingContentPlan.rows[0];
    await svc.savePlan(me('freya'), p.id, { title: titleWithCount(p.title, 3) });
    expect(db.marketingContentPlan.rows[0].title).toBe('Posts – main pages · 3');
    expect((await svc.monthlyTemplate(me('freya'), {})).plans.find((x) => x.key === 'posts_main')!.exists).toBe(true);
  });
});

describe('the standard plan, loaded once at the deploy (owner chose "Load it for me at the deploy")', () => {
  const withLock = (s: ReturnType<typeof setup>) => { s.db.$executeRaw = jest.fn(async () => 1); return s; };

  it('the 26 plans from the first of next month, no approver, each to its position; then never again', async () => {
    const s = withLock(setup());
    const r = await s.svc.loadStandardPlan();
    expect(r).toMatchObject({ created: 26, startsOn: nextMonth(), why: 'loaded' });
    expect(s.db.$executeRaw).toHaveBeenCalledTimes(1); // the lock: one instance at a time
    const plans = s.db.marketingContentPlan.rows;
    expect(plans).toHaveLength(26);
    expect(plans.every((p: Rec) => p.approverId === null && p.active === true)).toBe(true);
    expect(plans.every((p: Rec) => p.startsOn.toISOString().slice(0, 10) === nextMonth())).toBe(true);
    const by = (t: string) => plans.find((p: Rec) => p.title === t);
    expect(by('Google My Business · 13')).toMatchObject({ ownerId: 'thom', createdById: 'freya' });
    expect(by('Story – LOVE IT Wongamat Beach')).toMatchObject({ ownerId: 'freya', project: 'LOVE IT Wongamat Beach' });
    expect(by('Video – main pages · 2')).toMatchObject({ ownerId: 'freya' }); // Video Creation is open: the Marketing manager
    // the mark, and one note to the Marketing manager
    expect(s.db.auditLog.rows.filter((a: Rec) => a.entity === STANDARD_PLAN_MARK.entity && a.entityId === STANDARD_PLAN_MARK.entityId)).toHaveLength(1);
    expect(s.sent.filter((n) => /standard marketing plan is loaded: 26 repeat plans/.test(n.title)).map((n) => n.to)).toEqual(['freya']);
    expect(s.audit.log).toHaveBeenCalledWith(undefined, 'create', 'marketing_content_plan', expect.any(String), expect.objectContaining({ from: 'standard_plan' }));
    // the next start: nothing, even after the team changed or paused plans
    plans[0].title = 'Stories – main pages · 9'; plans[1].active = false;
    const again = await s.svc.loadStandardPlan();
    expect(again).toMatchObject({ created: 0, why: 'loaded before' });
    expect(s.db.marketingContentPlan.rows).toHaveLength(26);
  });

  it('a plan the team loaded by hand is left, at whatever amount; the rest are added', async () => {
    const s = withLock(setup());
    await s.svc.loadMonthly(me('freya'), { startsOn: nextMonth(), keys: ['gmb'], counts: { gmb: 10 } });
    const r = await s.svc.loadStandardPlan();
    expect(r.created).toBe(25);
    expect(s.db.marketingContentPlan.rows.filter((p: Rec) => templateOfTitle(p.title)?.key === 'gmb').map((p: Rec) => p.title)).toEqual(['Google My Business · 10']);
  });

  it('with no Marketing manager, the first super admin gets them; with nobody at all, nothing and no mark', async () => {
    const s = withLock(setup([]));
    s.db.user.rows.push({ id: 'owner', name: 'Owner', role: 'super_admin', additionalRoles: [], isActive: true, photoUrl: null, employee: null });
    const r = await s.svc.loadStandardPlan();
    expect(r.created).toBe(26);
    expect(s.db.marketingContentPlan.rows.every((p: Rec) => p.ownerId === 'owner' && p.createdById === 'owner')).toBe(true);
    const none = withLock(setup([]));
    expect(await none.svc.loadStandardPlan()).toMatchObject({ created: 0, why: 'nobody to give it to (no Marketing manager and no super admin)' });
    expect(none.db.auditLog.rows).toHaveLength(0);
  });

  it('when the mark is there already, or another instance left it while this one waited, it stops', async () => {
    const s = withLock(setup());
    s.db.auditLog.rows.push({ id: 'm', entity: STANDARD_PLAN_MARK.entity, entityId: STANDARD_PLAN_MARK.entityId, action: 'create' });
    expect(await s.svc.loadStandardPlan()).toMatchObject({ created: 0, why: 'loaded before' });
    const t = withLock(setup());
    // the other instance finishes while this one waits for the lock
    t.db.$executeRaw = jest.fn(async () => { t.db.auditLog.rows.push({ id: 'm2', entity: STANDARD_PLAN_MARK.entity, entityId: STANDARD_PLAN_MARK.entityId, action: 'create' }); return 1; });
    expect(await t.svc.loadStandardPlan()).toMatchObject({ created: 0, why: 'loaded before' });
    expect(t.db.marketingContentPlan.rows).toHaveLength(0);
  });

  it('runs after the database changes, off the boot, once per start, and not in tests', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../src/marketing-content/marketing-content.service.ts'), 'utf8') as string;
    const boot = src.slice(src.indexOf('onApplicationBootstrap() {'), src.indexOf('async loadStandardPlan('));
    expect(boot).toContain("process.env.JEST_WORKER_ID || process.env.MARKETING_STANDARD_PLAN === 'off'");
    expect(boot).toContain('this.prisma.migrationsDone');
    expect(boot).toMatch(/t\.unref\(\)/);
    expect(src).toContain("SELECT pg_advisory_xact_lock(hashtext('marketing_standard_plan'))");
    const s = setup();
    expect(() => s.svc.onApplicationBootstrap()).not.toThrow(); // under jest: nothing is scheduled
  });
});

describe('the standard plan starts on 3 January (owner chose "Start tomorrow, 3 Jan")', () => {
  const withLock = (s: ReturnType<typeof setup>) => { s.db.$executeRaw = jest.fn(async () => 1); return s; };
  const JAN2 = Date.parse('2027-01-02T03:00:00Z'); // 10:00 in Bangkok, the day the owner chose
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const loaded = async () => { const s = withLock(setup()); await s.svc.loadStandardPlan(JAN2); return s; };

  it('moves the 26 plans from 1 February to 3 January and makes their cards for 3 to 23 January, once', async () => {
    const s = await loaded();
    expect(s.db.marketingContentPlan.rows.every((p: Rec) => day(p.startsOn) === '2027-02-01')).toBe(true);
    expect(s.db.marketingContentItem.rows).toHaveLength(0); // February is more than three weeks away
    const notesBefore = s.sent.length;
    const r = await s.svc.startStandardPlanSooner(JAN2);
    expect(r).toMatchObject({ moved: 26, startsOn: '2027-01-03', why: 'moved' });
    expect(s.db.marketingContentPlan.rows.every((p: Rec) => day(p.startsOn) === '2027-01-03')).toBe(true);
    const items = s.db.marketingContentItem.rows;
    expect(r.made).toBe(items.length);
    const days = items.map((it: Rec) => it.planDay as string).sort();
    expect(days[0]).toBe('2027-01-03');
    expect(days[days.length - 1]).toBe('2027-01-23');
    // each project's Story every day from the 3rd to the 23rd, under its project
    const story = s.db.marketingContentPlan.rows.find((p: Rec) => p.title === 'Story – The Cloud');
    const stories = items.filter((it: Rec) => it.planId === story.id);
    expect(stories).toHaveLength(21);
    expect(stories.every((it: Rec) => it.project === 'The Cloud')).toBe(true);
    // nothing is born late: copy and design fall due today at the earliest
    expect(items.every((it: Rec) => day(it.copyDueOn) >= '2027-01-02' && day(it.designDueOn) >= '2027-01-02')).toBe(true);
    // one note a person, however many plans made cards
    const notes = s.sent.slice(notesBefore);
    expect(notes.length).toBeGreaterThan(0);
    expect(new Set(notes.map((n) => n.to)).size).toBe(notes.length);
    // the mark, then never again
    expect(s.db.auditLog.rows.filter((a: Rec) => a.entity === STANDARD_PLAN_MOVE_MARK.entity && a.entityId === STANDARD_PLAN_MOVE_MARK.entityId)).toHaveLength(1);
    expect(s.audit.log).toHaveBeenCalledWith(undefined, 'update', 'marketing_content_plan', expect.any(String), expect.objectContaining({ from: 'standard_plan_start', was: '2027-02-01', startsOn: '2027-01-03' }));
    expect(await s.svc.startStandardPlanSooner(JAN2)).toMatchObject({ moved: 0, why: 'moved before' });
    expect(s.db.marketingContentItem.rows).toHaveLength(items.length);
  });

  it('leaves a plan the team moved, paused or began, and a plan of their own', async () => {
    const s = await loaded();
    const rows = s.db.marketingContentPlan.rows;
    rows[0].startsOn = new Date('2027-01-20T00:00:00Z'); // moved by hand
    rows[1].active = false; // paused
    rows[2].madeUntil = '2027-02-05'; // its cards begun
    rows.push({ id: 'own', title: 'Our own launch plan', active: true, madeUntil: null, startsOn: new Date('2027-02-01T00:00:00Z') });
    const r = await s.svc.startStandardPlanSooner(JAN2);
    expect(r.moved).toBe(23);
    expect(day(rows[0].startsOn)).toBe('2027-01-20');
    expect(day(rows[1].startsOn)).toBe('2027-02-01');
    expect(day(rows[2].startsOn)).toBe('2027-02-01');
    expect(day(rows.find((p: Rec) => p.id === 'own').startsOn)).toBe('2027-02-01');
  });

  it('after 3 January it starts today; before the standard plan is loaded it waits, with no mark', async () => {
    const s = await loaded();
    expect(await s.svc.startStandardPlanSooner(Date.parse('2027-01-05T03:00:00Z'))).toMatchObject({ moved: 26, startsOn: '2027-01-05' });
    const t = withLock(setup());
    expect(await t.svc.startStandardPlanSooner(JAN2)).toMatchObject({ moved: 0, why: 'the standard plan is not loaded yet' });
    expect(t.db.auditLog.rows).toHaveLength(0);
  });

  it('stops when another instance moved it while this one waited for the lock', async () => {
    const s = await loaded();
    s.db.$executeRaw = jest.fn(async () => { s.db.auditLog.rows.push({ id: 'm2', entity: STANDARD_PLAN_MOVE_MARK.entity, entityId: STANDARD_PLAN_MOVE_MARK.entityId, action: 'update' }); return 1; });
    expect(await s.svc.startStandardPlanSooner(JAN2)).toMatchObject({ moved: 0, why: 'moved before' });
    expect(s.db.marketingContentPlan.rows.every((p: Rec) => day(p.startsOn) === '2027-02-01')).toBe(true);
  });

  it('runs at start-up right after the load, each in its own try', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../src/marketing-content/marketing-content.service.ts'), 'utf8') as string;
    const ready = src.slice(src.indexOf('private async standardPlanWhenReady('), src.indexOf('async startStandardPlanSooner('));
    expect(ready.indexOf('await this.loadStandardPlan()')).toBeGreaterThan(0);
    expect(ready.indexOf('await this.startStandardPlanSooner()')).toBeGreaterThan(ready.indexOf('await this.loadStandardPlan()'));
    expect(ready.match(/try \{/g)).toHaveLength(2);
  });
});
