import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { bangkok } from '../../src/social-center/social-plan.rules';
import { SECTIONS, addDays, mayAct, remindersFor, type ItemState, type ReminderItem } from '../../src/marketing-content/marketing-content.rules';
import {
  FIRST_POSITIONS, approverOf, asHeld, designerRoleOf, fillPatch, managerPatch, openPlaces, openRolesOf, placesOf, stepCountsAs, type Holders,
} from '../../src/marketing-content/marketing-team.rules';
import { WAITING_SOURCES } from '../../src/to-me/to-me.waiting';
import { cardPeople, heldPlaces, isOnItem, type ContentItem, type PlannerMeta } from '../../../web/src/pages/marketing/contentPlanner';

/**
 * An open position's work is the position's (owner, 2027-01-02):
 *
 *   "dont put all the task under freya put it under the responsibility role that need to provide the
 *    work contents or report or anything. Relate his name to the Relate topic like all plan for video to
 *    video. Show it under their place. But yes she need to approve it."
 *
 * Their choices: "The position's, Freya approves", "Read it as the position's" (no database change: the
 * work stays stored on the Marketing manager's id, the app reads it as the position's) and "Managers +
 * Marketing manager" may still do its steps. Against an in-memory database: nothing reaches a real one.
 */

// ── a small in-memory Prisma (as in content-team.spec.ts): just the filters the service uses ───────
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
        case 'contains': return typeof v === 'string' && v.toLowerCase().includes(String(x).toLowerCase());
        case 'mode': return true;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
let seq = 0;
function table(rows: Rec[] = [], unique?: (a: Rec, b: Rec) => boolean) {
  const apply = (r: Rec, data: Rec) => {
    // Prisma's { push } on a list column, as the morning run claims a reminder
    for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === 'object' && 'push' in v ? [...(r[k] ?? []), v.push] : v;
    r.updatedAt = new Date();
  };
  return {
    rows,
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x.id === where.id); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec = {}) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => {
      const row = { id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], channels: [], ...data };
      if (unique && rows.some((r) => unique(r, row))) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; apply(r, data); return r; },
    updateMany: async ({ where, data }: Rec) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => apply(r, data)); return { count: hit.length }; },
    groupBy: async () => [],
  };
}

// made-up people: Freya is Marketing manager, Thom and Pook hold two positions; Graphic Designer and Video Creation are open
const USERS = [
  { id: 'freya', name: 'Freya', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'thom', name: 'Thom', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'pook', name: 'Pook', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'nok', name: 'Nok', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'mia', name: 'Mia', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
];
const FROM = new Date('2026-01-01T00:00:00Z');
const HOLDERS: [string, string][] = [['marketing_manager', 'freya'], ['seo_web_email', 'thom'], ['online_analyst', 'pook']];

function setup(holders: [string, string][] = HOLDERS) {
  const db: Rec = {
    marketingContentItem: table([], (a, b) => !!a.planId && a.planId === b.planId && a.planDay === b.planDay),
    marketingContentPlan: table(),
    marketingApproval: table(),
    marketingContentStep: table(),
    marketingRoleHolder: table(holders.map(([role, userId], i) => ({ id: `h${i}`, role, userId, fromAt: FROM, toAt: null, setById: 'boss', endedById: null })), (a, b) => a.role === b.role && a.toAt == null && b.toAt == null),
    // no rows: the five first positions
    marketingPosition: table(),
    attachment: table(),
    taskComment: table(),
    auditLog: table(),
    user: table(USERS.map((u) => ({ ...u }))),
    employee: table(),
    masterData: table(),
    marketingBudget: table(),
  };
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const sent: { key: string; to: string; title: string; body: string }[] = [];
  const notif = { createInAppFor: jest.fn(async (key: string, to: string, title: string, body: string) => { sent.push({ key, to, title, body }); return { id: 'n' }; }) };
  const audit = { log: jest.fn(async () => undefined) };
  const svc = new MarketingContentService(db as any, audit as any, notif as any);
  const row = (id: string) => db.marketingContentItem.rows.find((x: Rec) => x.id === id);
  return { db, sent, svc, row };
}
const me = (id: string, role = 'marketing') => ({ id, name: USERS.find((u) => u.id === id)?.name ?? id, role, activeRole: role, additionalRoles: [], isImpersonated: false, email: '' }) as any;
const today = () => bangkok(Date.now()).day;
const H = (pairs: [string, string][] = HOLDERS): Holders => Object.fromEntries(pairs);
const allDuties = (d: Rec) => [...d.overdue, ...d.dueToday, ...d.upcoming, ...d.later];

// ── the rule ─────────────────────────────────────────────────────────────────────────────────────

describe('the rule: which places an open position holds', () => {
  const at = (section: string | null, ownerId: string, designerId: string | null, holders = H()) => openPlaces({ section, ownerId, designerId }, holders);

  it('a video the Marketing manager holds on paper is all Video Creation\'s ("all plan for video to video")', () => {
    expect(at('video', 'freya', null)).toEqual({ write: 'video_creation', design: 'video_creation', managerId: 'freya' });
    expect(at('video', 'freya', 'freya')).toEqual({ write: 'video_creation', design: 'video_creation', managerId: 'freya' });
    // someone else writes the script: only the shooting and editing is the position's
    expect(at('video', 'thom', 'freya')).toEqual({ write: null, design: 'video_creation', managerId: 'freya' });
  });

  it('the pictures of posts, ads and design work are the Graphic Designer\'s; the copy of her own posts stays hers', () => {
    expect(at('design', 'thom', 'freya')).toMatchObject({ write: null, design: 'graphic_designer' });
    expect(at('post', 'freya', 'freya')).toMatchObject({ write: null, design: 'graphic_designer' });
    expect(at('ads', 'pook', 'freya')).toMatchObject({ write: null, design: 'graphic_designer' });
    // a design job stored on her twice, or with nobody designing, is the position's whole
    expect(at('design', 'freya', 'freya')).toMatchObject({ write: 'graphic_designer', design: 'graphic_designer' });
    expect(at('design', 'freya', null)).toMatchObject({ write: 'graphic_designer', design: 'graphic_designer' });
  });

  it('an open writing position holds the copy; the design follows where nobody designs', () => {
    const noAnalyst = H([['marketing_manager', 'freya'], ['seo_web_email', 'thom']]);
    expect(at('ads', 'freya', 'freya', noAnalyst)).toMatchObject({ write: 'online_analyst', design: 'graphic_designer' });
    expect(at('report', 'freya', null, noAnalyst)).toMatchObject({ write: 'online_analyst', design: 'online_analyst' });
  });

  it('NEGATIVE: her own work stays hers, and so does anything whose position has someone', () => {
    const none = { write: null, design: null };
    // Stories: her own position, no designer
    expect(at('post', 'freya', null)).toMatchObject(none);
    // she writes a brief for a designer who is somebody
    expect(at('design', 'freya', 'thom')).toMatchObject(none);
    // a design brief she writes while the position is open stays hers when someone else designs it
    expect(at('video', 'freya', 'thom')).toMatchObject(none);
    // the positions have holders
    const full = H([...HOLDERS, ['graphic_designer', 'nok'], ['video_creation', 'mia']]);
    for (const s of SECTIONS) expect(at(s, 'freya', 'freya', full)).toMatchObject(none);
    // work of a position that has someone, with her on it as a person
    expect(at('seo_blog', 'freya', null)).toMatchObject(none);
    // no type, no Marketing manager
    expect(at(null, 'freya', 'freya')).toMatchObject(none);
    expect(at('video', 'freya', null, H([['seo_web_email', 'thom']]))).toEqual({ write: null, design: null, managerId: null });
  });

  it('the position that designs each type', () => {
    expect(['post', 'ads', 'design', 'video', 'seo', 'report'].map((s) => designerRoleOf(s))).toEqual(['graphic_designer', 'graphic_designer', 'graphic_designer', 'video_creation', null, null]);
    expect(openRolesOf('post', H())).toEqual({ write: null, writeDoes: null, design: 'graphic_designer' });
  });

  it('she approves the position\'s work; a picked approver still does; she never approves her own copy', () => {
    const p = openPlaces({ section: 'video', ownerId: 'freya', designerId: null }, H());
    expect(approverOf({ ownerId: 'freya', approverId: null }, p)).toBe('freya');
    expect(approverOf({ ownerId: 'freya', approverId: 'boss' }, p)).toBe('boss');
    // the pictures of her own post are the Graphic Designer's, the copy is hers: any manager decides it, as before
    const post = openPlaces({ section: 'post', ownerId: 'freya', designerId: 'freya' }, H());
    expect(approverOf({ ownerId: 'freya', approverId: null }, post)).toBeNull();
    // the banner Thom writes: the design is the position's, she approves it
    const banner = openPlaces({ section: 'design', ownerId: 'thom', designerId: 'freya' }, H());
    expect(approverOf({ ownerId: 'thom', approverId: null }, banner)).toBe('freya');
    expect(approverOf({ ownerId: 'thom', approverId: null }, openPlaces({ section: 'seo', ownerId: 'thom', designerId: null }, H()))).toBeNull();
  });

  it('an item as the duties read it: the position in its places, never written back', () => {
    const video = { id: 'v', section: 'video', ownerId: 'freya', designerId: null, approverId: null };
    expect(asHeld(video, H())).toEqual({ ...video, ownerId: 'position:video_creation', approverId: 'freya' });
    expect(video.ownerId).toBe('freya');
    const banner = { id: 'b', section: 'design', ownerId: 'thom', designerId: 'freya', approverId: null };
    expect(asHeld(banner, H())).toEqual({ ...banner, designerId: 'position:graphic_designer', approverId: 'freya' });
    const story = { id: 's', section: 'post', ownerId: 'freya', designerId: null, approverId: null };
    expect(asHeld(story, H())).toBe(story);
  });
});

describe('mayAct: managers and the Marketing manager do an open position\'s steps, and she decides it', () => {
  const state = (over: Partial<ItemState> = {}): ItemState => ({
    status: 'waiting_approval', ownerId: 'freya', designerId: null, approverId: null, createdById: 'freya', taggedIds: [], copyText: 'Words',
    canvaUrl: null, channels: [], title: 'Project video', category: 'project', section: 'video', ...over,
  });
  const actor = (id: string, role = 'marketing') => ({ id, role, activeRole: role, additionalRoles: [] }) as any;
  const held = (over: Partial<ItemState> = {}) => { const s = state(over); return { ...s, open: openPlaces(s, H()) }; };

  it('she approves the position\'s work although she is its writer on paper; a manager may too', () => {
    expect(mayAct('approve', held(), actor('freya'))).toBeNull();
    expect(mayAct('ask_changes', held(), actor('freya'))).toBeNull();
    expect(mayAct('approve', held(), actor('boss', 'manager'))).toBeNull();
  });

  it('NEGATIVE: her own copy is still not hers to decide, a picked approver still decides, and others cannot', () => {
    expect(mayAct('approve', state({ section: 'post' }), actor('freya'))).toBe('The person who writes it cannot decide it');
    expect(mayAct('approve', held({ section: 'post', designerId: 'freya' }), actor('freya'))).toBe('The person who writes it cannot decide it');
    expect(mayAct('approve', held({ approverId: 'boss' }), actor('freya'))).toBe('Only the approver picked for this item can decide it');
    expect(mayAct('approve', held(), actor('thom'))).toBe('No approver is chosen for it: a manager decides it');
    expect(mayAct('copy_ready', held({ status: 'draft', createdById: 'pook' }), actor('thom'))).toBe('Only the people on this item, or a manager, can move it');
    // without the rule (an item whose positions all have someone) nothing changes
    expect(mayAct('approve', state(), actor('freya'))).toBe('The person who writes it cannot decide it');
  });

  it('its steps: the Marketing manager and managers', () => {
    for (const a of ['copy_ready', 'design_ready', 'submit', 'cancel', 'to_draft'] as const) {
      expect(mayAct(a, held({ status: 'draft', createdById: 'pook' }), actor('freya'))).toBeNull();
      expect(mayAct(a, held({ status: 'draft', createdById: 'pook' }), actor('boss', 'manager'))).toBeNull();
    }
  });
});

describe('reminders: nobody is reminded of an open position\'s copy or design; its approval goes to her', () => {
  const now = Date.parse('2027-01-10T01:00:00Z');
  const day = bangkok(now).day;
  const item = (over: Partial<ReminderItem> = {}): ReminderItem => ({
    id: 'v', title: 'Project video', status: 'draft', ownerId: 'freya', designerId: null, approverId: null, section: 'video',
    publishAt: null, copyDueOn: new Date(`${day}T00:00:00Z`), designDueOn: new Date(`${day}T00:00:00Z`), submittedAt: null, remindersSent: [], ...over,
  });

  it('copy and design due today: none for a position\'s places', () => {
    expect(remindersFor(item(), now).map((r) => r.userId)).toEqual(['freya', 'freya']);
    expect(remindersFor(asHeld(item(), H()), now)).toEqual([]);
    // the banner: Thom still hears of his copy, nobody of the position's design
    const banner = asHeld(item({ section: 'design', ownerId: 'thom', designerId: 'freya' }), H());
    expect(remindersFor(banner, now).map((r) => [r.kind, r.userId])).toEqual([['copy_today', 'thom']]);
  });

  it('waiting a day for approval: the reminder goes to her', () => {
    const waiting = asHeld(item({ status: 'waiting_approval', submittedAt: new Date(now - 25 * 3_600_000) }), H());
    expect(remindersFor(waiting, now).map((r) => [r.kind, r.userId])).toEqual([['approval_waiting', 'freya']]);
  });
});

// ── the service: Team, duties, reports, reminders, To me ────────────────────────────────────────

async function seed() {
  const s = setup();
  const d = today();
  // Video Creation is open: its work is stored on Freya and read as the position's
  const video = await s.svc.create(me('freya'), { title: 'Project video', section: 'video', copyDueOn: d, designDueOn: d, publishAt: `${addDays(d, 3)}T10:00`, copyText: 'Script' });
  // Thom writes a banner; its design is the Graphic Designer's (open)
  const banner = await s.svc.create(me('thom'), { title: 'Banner', section: 'design', ownerId: 'thom', designDueOn: d });
  // Freya's own Story
  const story = await s.svc.create(me('freya'), { title: 'Story', section: 'post', copyDueOn: d, publishAt: `${addDays(d, 3)}T10:00` });
  return { ...s, video, banner, story, d };
}

describe('the service reads an open position\'s work as the position\'s', () => {
  it('the database keeps her id: the item window shows the position in her place', async () => {
    const { video, banner, story, row } = await seed();
    expect(row(video.id)).toMatchObject({ ownerId: 'freya', designerId: null });
    expect(row(banner.id)).toMatchObject({ ownerId: 'thom', designerId: 'freya' });
    expect(video.owner?.id).toBe('freya');
    expect(video.held).toEqual({ write: { code: 'video_creation', name: 'Video Creation' }, design: { code: 'video_creation', name: 'Video Creation' }, approver: { id: 'freya', name: 'Freya', photoUrl: null } });
    expect(banner.held).toMatchObject({ write: null, design: { code: 'graphic_designer' }, approver: { id: 'freya' } });
    expect(story.held).toBeNull();
  });

  it('saving the item never changes who is stored in its places', async () => {
    const { svc, video, row } = await seed();
    await svc.update(me('freya'), video.id, { title: 'Project video, cut 2', version: row(video.id).version });
    expect(row(video.id)).toMatchObject({ title: 'Project video, cut 2', ownerId: 'freya', designerId: null });
  });

  it('nobody is told "given to you" of a position\'s place', async () => {
    const { sent } = await seed();
    // Freya made the video and the story herself; Thom made the banner, whose design is the position's
    expect(sent.filter((x) => x.key === 'marketing_content_assigned')).toEqual([]);
  });

  it('My duties: her own work, not the position\'s; its approval is hers', async () => {
    const { svc, video, banner, story, row } = await seed();
    const mine = allDuties(await svc.duties(me('freya')));
    // the Story is hers to write and make (no designer: the writer makes it)
    expect(mine.map((x) => [x.itemId, x.kind]).sort()).toEqual([[story.id, 'design'], [story.id, 'write_copy']]);
    Object.assign(row(video.id), { status: 'waiting_approval', submittedAt: new Date() });
    Object.assign(row(banner.id), { status: 'waiting_approval', submittedAt: new Date() });
    const after = allDuties(await svc.duties(me('freya')));
    expect(after.map((x) => [x.itemId, x.kind]).sort()).toEqual([[banner.id, 'approve'], [story.id, 'design'], [story.id, 'write_copy'], [video.id, 'approve']].sort());
    // Thom keeps his own duties as before
    expect(allDuties(await svc.duties(me('thom')))).toEqual([]);
  });

  it('Team: each open position\'s card has its figures and list, says she approves; her card counts her own work and what waits for her', async () => {
    const { svc, video, banner, story, row, d } = await seed();
    Object.assign(row(banner.id), { status: 'waiting_approval', submittedAt: new Date() });
    const t = await svc.team(me('boss', 'manager'), { from: addDays(d, -10), to: addDays(d, 20) });
    const role = (code: string) => t.roles.find((r: Rec) => r.role === code)!;
    const vc = role('video_creation');
    expect(vc).toMatchObject({ holderId: null, approverId: 'freya', routesToId: 'freya' });
    // the video's script and its shooting, both due today
    expect(vc.openLine).toMatchObject({ person: { id: 'position:video_creation', name: 'Video Creation (open)' }, today: 2, open: 2 });
    expect(vc.openLine!.duties.map((x: Rec) => [x.itemId, x.kind]).sort()).toEqual([[video.id, 'design'], [video.id, 'write_copy']]);
    const gd = role('graphic_designer');
    expect(gd.openLine).toMatchObject({ person: { id: 'position:graphic_designer' }, open: 0 });
    // a position with someone in it has no line of its own
    expect(role('seo_web_email').openLine).toBeNull();
    expect(role('marketing_manager').openLine).toBeNull();
    const freya = t.lines.find((l: Rec) => l.person.id === 'freya')!;
    // her Story (write and make) and the banner to approve: the card shows Open 2, To approve 1
    expect(freya).toMatchObject({ open: 3, toApprove: 1 });
    expect(freya.duties.map((x: Rec) => [x.itemId, x.kind]).sort()).toEqual([[banner.id, 'approve'], [story.id, 'design'], [story.id, 'write_copy']].sort());
    // the position's line is not listed as a person
    expect(t.lines.some((l: Rec) => String(l.person.id).startsWith('position:'))).toBe(false);
  });

  it('the Board\'s person filter finds a position\'s items; hers shows her own work, not the position\'s', async () => {
    const { svc, video, banner, story, row } = await seed();
    Object.assign(row(banner.id), { status: 'waiting_approval', submittedAt: new Date() });
    const d = today();
    const ids = async (personId: string) => (await svc.list(me('boss', 'manager'), { from: addDays(d, -10), to: addDays(d, 20), personId })).items.map((i: Rec) => i.id).sort();
    expect(await ids('position:video_creation')).toEqual([video.id]);
    expect(await ids('position:graphic_designer')).toEqual([banner.id]);
    // the page reads the same from the cards it has
    const list = (await svc.list(me('boss', 'manager'), { from: addDays(d, -10), to: addDays(d, 20) })).items as unknown as ContentItem[];
    const on = (who: string) => list.filter((i) => isOnItem(i, who)).map((i) => i.id).sort();
    expect(on('position:video_creation')).toEqual([video.id]);
    // her approving it is the Team tab's "To approve", not a place on it (or all of it would be under her again)
    expect(on('freya')).toEqual([story.id]);
    expect(on('thom')).toEqual([banner.id]);
    expect(await ids('freya')).toEqual([story.id]);
    expect(await ids('thom')).toEqual([banner.id]);
    // its card shows the position in its places, and her as the one who approves
    const card = (id: string) => cardPeople(list.find((i) => i.id === id)!);
    expect(card(video.id)).toEqual({ owner: { id: 'position:video_creation', name: 'Video Creation (open)', photoUrl: null }, designer: null, approver: { id: 'freya', name: 'Freya', photoUrl: null } });
    expect(card(banner.id)).toMatchObject({ owner: { id: 'thom' }, designer: { name: 'Graphic Designer (open)' }, approver: { id: 'freya' } });
    expect(card(story.id)).toMatchObject({ owner: { id: 'freya' }, designer: null, approver: null });
  });

  it('the morning: no copy or design reminder to her for the position\'s places; her Story and her approvals still come', async () => {
    const { svc, sent, video, row, d } = await seed();
    const res = await svc.morning();
    expect(res.sent).toBeGreaterThan(0);
    const due = sent.filter((x) => x.key === 'marketing_content_due');
    expect(due.map((x) => [x.to, x.body])).toEqual([['freya', expect.stringContaining('Story')]]);
    // its approval waits a day: she hears of it
    Object.assign(row(video.id), { status: 'waiting_approval', submittedAt: new Date(Date.now() - 25 * 3_600_000) });
    sent.length = 0;
    await svc.morning();
    expect(sent.filter((x) => x.key === 'marketing_content_approval').map((x) => x.to)).toEqual(['freya']);
    // the day it goes out she hears of it too: nobody else would
    Object.assign(row(video.id), { status: 'approved', publishAt: new Date(`${d}T03:00:00Z`) });
    sent.length = 0;
    await svc.morning();
    expect(sent.filter((x) => x.key === 'marketing_content_due').map((x) => [x.to, x.body])).toEqual([['freya', expect.stringContaining('Project video')]]);
  });

  it('the overdue digest does not count the position\'s late work as hers', async () => {
    const { svc, sent, video, story, row, d } = await seed();
    Object.assign(row(video.id), { copyDueOn: new Date(`${addDays(d, -3)}T00:00:00Z`), remindersSent: ['copy_today:x'] });
    Object.assign(row(story.id), { copyDueOn: new Date(`${addDays(d, 2)}T00:00:00Z`) });
    await svc.morning();
    expect(sent.filter((x) => x.key === 'marketing_content_overdue')).toEqual([]);
  });

  it('submitting the position\'s work tells her; her decision tells nobody in the position\'s place', async () => {
    const { svc, sent, video, row } = await seed();
    Object.assign(row(video.id), { status: 'design_ready', category: 'project' });
    sent.length = 0;
    await svc.act(me('boss', 'manager'), video.id, 'submit', {});
    expect(sent.map((x) => [x.key, x.to])).toEqual([['marketing_content_approval', 'freya']]);
    sent.length = 0;
    const out = await svc.act(me('freya'), video.id, 'approve', {});
    expect(out.status).toBe('approved');
    expect(sent.filter((x) => x.key === 'marketing_content_decided')).toEqual([]);
  });

  it('a manager or she may do the position\'s steps; they count under the position in the reports', async () => {
    const { svc, video, banner, row, d } = await seed();
    await svc.act(me('freya'), video.id, 'copy_ready', {});
    await svc.act(me('boss', 'manager'), video.id, 'design_ready', {});
    expect(row(video.id).status).toBe('design_ready');
    const rep = await svc.reports(me('boss', 'manager'), { from: addDays(d, -10), to: addDays(d, 20) });
    const vc = rep.people.find((p: Rec) => p.person.id === 'position:video_creation')!;
    expect(vc).toMatchObject({ person: { name: 'Video Creation (open)' }, roles: [{ code: 'video_creation', name: 'Video Creation' }], open: [video.id] });
    // a step is its place's, whoever pressed it: both count under the position, none under her
    expect(vc.steps).toBe(2);
    const freya = rep.people.find((p: Rec) => p.person.id === 'freya');
    expect(freya?.open ?? []).not.toContain(video.id);
    expect(freya?.steps ?? 0).toBe(0);
    const gd = rep.people.find((p: Rec) => p.person.id === 'position:graphic_designer')!;
    expect(gd.open).toEqual([banner.id]);
    expect(rep.items[video.id]).toMatchObject({ owner: { name: 'Video Creation (open)' } });
    expect(rep.items[banner.id]).toMatchObject({ owner: { name: 'Thom' }, designer: { name: 'Graphic Designer (open)' } });
    const section = rep.sections.find((x: Rec) => x.code === 'video')!;
    expect(section).toMatchObject({ roleName: 'Video Creation', ownerId: null, routesToId: 'freya' });
  });

  it('To me: her approvals of the position\'s work are there, with the position as its writer; never her own copy', async () => {
    const { db, video, banner, story, row } = await seed();
    for (const it of [video, banner, story]) Object.assign(row(it.id), { status: 'waiting_approval', submittedAt: new Date() });
    const src = WAITING_SOURCES.find((x) => x.name === 'content items for approval')!;
    const user = (id: string, role = 'marketing') => ({ id, email: '', name: id, role, activeRole: role, additionalRoles: [], isImpersonated: false }) as never;
    const hers = await src.read(db as never, user('freya'));
    expect(hers.map((x) => [x.id, x.who?.name]).sort()).toEqual([[`content:${banner.id}`, 'Thom'], [`content:${video.id}`, 'Video Creation (open)']].sort());
    // a manager still sees what has no approver, as before; Thom sees nothing
    const boss = await src.read(db as never, user('boss', 'manager'));
    expect(boss.map((x) => x.id)).toEqual(expect.arrayContaining([`content:${banner.id}`, `content:${story.id}`]));
    expect(await src.read(db as never, user('thom'))).toEqual([]);
  });
});

// ── someone is Set in the position: the work moves to them ──────────────────────────────────────

describe('setting someone in an open position moves exactly the places read as its own', () => {
  it('Video Creation: the video moves whole; the Graphic Designer\'s banner and her Story stay', async () => {
    const { svc, video, banner, story, row } = await seed();
    const r = await svc.setRole(me('freya'), 'video_creation', { userId: 'mia' });
    expect(r.moved).toBe(1);
    expect(row(video.id)).toMatchObject({ ownerId: 'mia', designerId: null });
    expect(row(banner.id)).toMatchObject({ ownerId: 'thom', designerId: 'freya' });
    expect(row(story.id)).toMatchObject({ ownerId: 'freya', designerId: null });
    // now it is Mia's: no longer the position's
    expect((await svc.one(me('freya'), video.id)).held).toBeNull();
  });

  it('Graphic Designer: the pictures of posts and the design jobs move; a brief she writes for Thom stays hers', async () => {
    const { svc, banner, story, row } = await seed();
    const post = await svc.create(me('freya'), { title: 'Post with a picture', section: 'post', designerId: 'freya' });
    const brief = await svc.create(me('freya'), { title: 'Freya writes this brief', section: 'design', designerId: 'thom' });
    const whole = await svc.create(me('freya'), { title: 'Design job', section: 'design' });
    expect(row(whole.id)).toMatchObject({ ownerId: 'freya', designerId: null });
    const r = await svc.setRole(me('freya'), 'graphic_designer', { userId: 'nok' });
    expect(r.moved).toBe(3);
    expect(row(banner.id)).toMatchObject({ ownerId: 'thom', designerId: 'nok' });
    expect(row(post.id)).toMatchObject({ ownerId: 'freya', designerId: 'nok' });
    expect(row(whole.id)).toMatchObject({ ownerId: 'nok', designerId: null });
    expect(row(brief.id)).toMatchObject({ ownerId: 'freya', designerId: 'thom' });
    expect(row(story.id)).toMatchObject({ ownerId: 'freya', designerId: null });
    expect(r.left).toEqual([]);
  });

  it('repeat plans move the same way', async () => {
    const { svc, db } = setup();
    db.marketingContentPlan.rows.push(
      { id: 'pv', title: 'Weekly video', section: 'video', ownerId: 'freya', designerId: 'freya', approverId: null, active: true, version: 1 },
      { id: 'pp', title: 'Daily Story', section: 'post', ownerId: 'freya', designerId: null, approverId: null, active: true, version: 1 },
    );
    const r = await svc.setRole(me('boss', 'manager'), 'video_creation', { userId: 'mia' });
    expect(r.plans).toBe(1);
    expect(db.marketingContentPlan.rows.map((p: Rec) => [p.id, p.ownerId, p.designerId])).toEqual([['pv', 'mia', 'mia'], ['pp', 'freya', null]]);
  });

  it('a new Marketing manager: the places the one before held for open positions go to the new one, and stay the positions\'', async () => {
    const { svc, video, banner, story, row } = await seed();
    await svc.setRole(me('boss', 'manager'), 'marketing_manager', { userId: 'mia' });
    expect(row(video.id)).toMatchObject({ ownerId: 'mia' });
    expect(row(banner.id)).toMatchObject({ ownerId: 'thom', designerId: 'mia' });
    // her own Story moves with her position, as before
    expect(row(story.id)).toMatchObject({ ownerId: 'mia' });
    const held = await svc.one(me('boss', 'manager'), video.id);
    expect(held.held).toMatchObject({ write: { code: 'video_creation' }, approver: { id: 'mia' } });
  });

  it('fillPatch and managerPatch: an item whose writer would then approve their own copy is listed back', () => {
    const it = { id: 'a', status: 'draft', section: 'design', ownerId: 'freya', designerId: null, approverId: 'nok' };
    expect(fillPatch(it, 'graphic_designer', 'nok', H())).toEqual({ conflict: 'Its writer would approve their own copy' });
    expect(fillPatch({ ...it, approverId: 'boss' }, 'graphic_designer', 'nok', H())).toEqual({ patch: { ownerId: 'nok' } });
    expect(fillPatch({ ...it, status: 'published' }, 'graphic_designer', 'nok', H())).toBeNull();
    expect(fillPatch(it, 'video_creation', 'mia', H())).toBeNull();
    expect(managerPatch({ ...it, approverId: 'mia' }, 'mia', H(), FIRST_POSITIONS, true)).toEqual({ conflict: 'Its writer would approve their own copy' });
    expect(managerPatch({ ...it, approverId: null }, 'mia', H(), FIRST_POSITIONS, true)).toEqual({ patch: { ownerId: 'mia' } });
    expect(managerPatch({ ...it, section: 'post' }, 'mia', H(), FIRST_POSITIONS, true)).toBeNull();
  });
});

describe('a finished step counts under the position it was done for', () => {
  const history = [
    { role: 'marketing_manager', userId: 'freya', fromAt: FROM, toAt: null },
    { role: 'video_creation', userId: 'mia', fromAt: new Date('2027-01-05T00:00:00Z'), toAt: null },
  ];
  const video = { section: 'video', ownerId: 'mia', designerId: null };
  it('her step while the position was open counts under it; after Mia came, hers again; decisions stay the approver\'s', () => {
    expect(stepCountsAs({ step: 'write_copy', userId: 'freya', doneAt: new Date('2027-01-03T00:00:00Z') }, video, history)).toBe('position:video_creation');
    expect(stepCountsAs({ step: 'design', userId: 'freya', doneAt: new Date('2027-01-03T00:00:00Z') }, video, history)).toBe('position:video_creation');
    expect(stepCountsAs({ step: 'write_copy', userId: 'freya', doneAt: new Date('2027-01-06T00:00:00Z') }, video, history)).toBe('freya');
    expect(stepCountsAs({ step: 'approve', userId: 'freya', doneAt: new Date('2027-01-03T00:00:00Z') }, video, history)).toBe('freya');
    expect(stepCountsAs({ step: 'write_copy', userId: 'boss', doneAt: new Date('2027-01-03T00:00:00Z') }, video, history)).toBe('boss');
  });
  it('NEGATIVE: her copy of a brief someone else designs stays hers; her own posts\' copy stays hers', () => {
    const at = new Date('2027-01-03T00:00:00Z');
    expect(stepCountsAs({ step: 'write_copy', userId: 'freya', doneAt: at }, { section: 'design', ownerId: 'freya', designerId: 'thom' }, history)).toBe('freya');
    expect(stepCountsAs({ step: 'write_copy', userId: 'freya', doneAt: at }, { section: 'post', ownerId: 'freya', designerId: 'nok' }, history)).toBe('freya');
    expect(stepCountsAs({ step: 'design', userId: 'freya', doneAt: at }, { section: 'post', ownerId: 'freya', designerId: 'freya' }, history)).toBe('position:graphic_designer');
  });
});

// ── the page reads a form by the same rule ──────────────────────────────────────────────────────

describe('the page\'s heldPlaces agrees with the server\'s rule', () => {
  const sets: [string, Holders][] = [
    ['two open', H()],
    ['all filled', H([...HOLDERS, ['graphic_designer', 'nok'], ['video_creation', 'mia']])],
    ['only the designer open', H([...HOLDERS, ['video_creation', 'mia']])],
    ['analyst open too', H([['marketing_manager', 'freya'], ['seo_web_email', 'thom']])],
    ['no Marketing manager', H([['seo_web_email', 'thom']])],
  ];
  it.each(sets)('%s', (_name, holders) => {
    const meta = {
      sections: SECTIONS.map((code) => ({ code, open: openRolesOf(code, holders) })),
      roles: FIRST_POSITIONS.map((p) => ({ code: p.id, holderId: holders[p.id] ?? null })),
    } as unknown as Pick<PlannerMeta, 'sections' | 'roles'>;
    for (const section of SECTIONS) {
      for (const ownerId of ['freya', 'thom']) {
        for (const designerId of [null, 'freya', 'thom']) {
          const server = placesOf({ ownerId, designerId }, openRolesOf(section, holders), holders.marketing_manager);
          expect({ section, ownerId, designerId, ...heldPlaces({ section, ownerId, designerId: designerId ?? '' }, meta) }).toEqual({ section, ownerId, designerId, ...server });
        }
      }
    }
  });
});
