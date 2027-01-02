import { RequestMethod } from '@nestjs/common';
import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import { MarketingContentController } from '../../src/marketing-content/marketing-content.controller';
import { MARKETING_CONTENT_MIGRATION_STATEMENTS } from '../../src/marketing-content/marketing-content.migrations';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';
import { ATTACHABLE } from '../../src/attachments/attachments.rules';
import { RECORD_TYPES, recordPage } from '../../src/record-chat/record-chat.rules';
import { isMarketingPath } from '../../src/common/marketing-preview';
import { CSP_REPORT_ONLY } from '../../src/common/csp-report';
import { ROLES_KEY } from '../../src/auth/guards';

/**
 * The Content Planner's service against an in-memory database: nothing here reaches a real one.
 * Owner, 2026-12-30: one approver picked on each item; marketing staff and managers; reminders; repeat plans.
 */

// This spec's days (copy due 2 Jan 2027, design 3 Jan, publishing 5 Jan) were written on 2 Jan 2027. Only the
// clock is fixed to that morning so they never turn late by themselves, as they did at Bangkok midnight
// on 3 Jan; timers and promises stay real.
beforeAll(() => {
  jest.useFakeTimers({
    now: new Date('2027-01-02T03:00:00Z'),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
});
afterAll(() => jest.useRealTimers());

// ── a small in-memory Prisma: just the filters the service uses ─────────────────────────────────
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
        case 'startsWith': return typeof v === 'string' && v.startsWith(String(x));
        case 'mode': return true;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
let seq = 0;
function table(rows: Rec[] = [], unique?: (a: Rec, b: Rec) => boolean) {
  const apply = (r: Rec, data: Rec) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && 'push' in v) r[k] = [...(r[k] ?? []), (v as Rec).push];
      else r[k] = v;
    }
    r.updatedAt = new Date();
  };
  return {
    rows,
    // copies, as Prisma returns them: a row read is not changed by a later write
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x.id === where.id); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => {
      const row = { id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], channels: [], ...data };
      if (unique && rows.some((r) => unique(r, row))) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      rows.push(row);
      return row;
    },
    createMany: async ({ data, skipDuplicates }: Rec) => {
      let count = 0;
      for (const d of data as Rec[]) {
        const row = { id: `id${++seq}`, createdAt: new Date(), updatedAt: new Date(), version: 1, remindersSent: [], ...d };
        if (unique && rows.some((r) => unique(r, row))) { if (skipDuplicates) continue; throw Object.assign(new Error('dup'), { code: 'P2002' }); }
        rows.push(row); count += 1;
      }
      return { count };
    },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; apply(r, data); return r; },
    updateMany: async ({ where, data }: Rec) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => apply(r, data)); return { count: hit.length }; },
    groupBy: async ({ by, where }: Rec) => {
      const m = new Map<string, number>();
      for (const r of rows.filter((x) => matches(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) ?? 0) + 1);
      return [...m.entries()].map(([k, n]) => ({ [by[0]]: k, _count: { _all: n } }));
    },
  };
}

const USERS = [
  { id: 'writer', name: 'Mint', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'designer', name: 'Ploy', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'other', name: 'Other Manager', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'seller', name: 'Seller', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'gone', name: 'Left', role: 'marketing', additionalRoles: [], isActive: false, photoUrl: null, employee: null },
];

function setup() {
  const db: Rec = {
    marketingContentItem: table([], (a, b) => !!a.planId && a.planId === b.planId && a.planDay === b.planDay),
    marketingContentPlan: table(),
    marketingApproval: table([], (a, b) => a.subjectKind === b.subjectKind && a.subjectId === b.subjectId && a.version === b.version && a.step === b.step),
    marketingContentStep: table(),
    // the partial unique index: one current holder per role
    marketingRoleHolder: table([], (a, b) => a.role === b.role && a.toAt == null && b.toAt == null),
    attachment: table(),
    // the card's latest update: the item's chat lines and its audit trail
    taskComment: table(),
    auditLog: table(),
    user: table(USERS.map((u) => ({ ...u }))),
    employee: table(),
    masterData: table(),
    marketingBudget: table([{ id: 'bud1', period: '2027-01', scopeName: 'All ads', scopeKind: 'all', approvedSatang: 5_000_000n, state: 'approved' }]),
  };
  // an interactive transaction: the callback gets the same tables (the fake is not atomic, the service
  // checks the item's write before it writes the decision, which is what the stale-press test proves)
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const sent: { key: string; to: string; title: string; body: string; link?: string }[] = [];
  const notif = { createInAppFor: jest.fn(async (key: string, to: string, title: string, body: string, _t: string, link?: string) => { sent.push({ key, to, title, body, link }); return { id: 'n' }; }) };
  const audit = { log: jest.fn(async () => undefined) };
  const svc = new MarketingContentService(db as any, audit as any, notif as any);
  return { db, svc, sent, notif };
}

const me = (id: string, role = 'marketing') => ({ id, name: USERS.find((u) => u.id === id)?.name ?? id, role, activeRole: role, additionalRoles: [], isImpersonated: false, email: '' }) as any;
const NEW = { title: 'Sea view launch', category: 'project', ownerId: 'writer', designerId: 'designer', approverId: 'boss', channels: ['facebook'], publishAt: '2027-01-05T10:00', copyDueOn: '2027-01-02', designDueOn: '2027-01-03' };

describe('making and editing an item', () => {
  it('makes it as a draft, tells the designer and the approver, not the person who made it', async () => {
    const { svc, sent, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW });
    expect(it).toMatchObject({ status: 'draft', owner: { name: 'Mint' }, approver: { name: 'Khun Boss' }, publishDay: '2027-01-05', publishTime: '10:00' });
    expect(db.marketingContentItem.rows[0].createdById).toBe('writer');
    expect(sent.map((s) => `${s.key}>${s.to}`)).toEqual(['marketing_content_assigned>designer', 'marketing_content_assigned>boss']);
    expect(sent[0].link).toBe(`/marketing/content?item=${it.id}`);
  });

  it('NEGATIVE: an approver who is not a manager, a person who left, a writer who approves their own', async () => {
    const { svc } = setup();
    await expect(svc.create(me('writer'), { ...NEW, approverId: 'seller' })).rejects.toThrow('The approver must be a manager, an admin or the super admin');
    await expect(svc.create(me('writer'), { ...NEW, designerId: 'gone' })).rejects.toThrow('Choose an active member of staff to design it');
    await expect(svc.create(me('writer'), { ...NEW, approverId: 'writer' })).rejects.toThrow('The approver cannot be the person who writes it');
    await expect(svc.create(me('writer'), { ...NEW, marketingBudgetId: 'nope' })).rejects.toThrow('That Ad Budget is not there any more');
  });

  it('NEGATIVE: somebody who is not on the item and not in the planner cannot open or change it', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { ...NEW });
    await expect(svc.one(me('seller', 'sales'), it.id)).rejects.toThrow(/Only the marketing team/);
    await expect(svc.update(me('seller', 'sales'), it.id, { title: 'x' })).rejects.toThrow(/Only the marketing team/);
    await expect(svc.act(me('seller', 'sales'), it.id, 'copy_ready', {})).rejects.toThrow(/Only the marketing team/);
  });

  it('an approved item whose copy changes goes back to Design ready, to be approved again', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW, copyText: 'Hello', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' });
    Object.assign(db.marketingContentItem.rows[0], { status: 'approved', decidedById: 'boss', decidedAt: new Date() });
    const after = await svc.update(me('writer'), it.id, { copyText: 'Hello again' });
    expect(after).toMatchObject({ status: 'design_ready', version: 2, reapprove: true, decidedBy: null });
  });

  it('NEGATIVE: while it waits for approval its copy cannot change; an edit against an old state is refused', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW, copyText: 'Hello' });
    db.marketingContentItem.rows[0].status = 'waiting_approval';
    await expect(svc.update(me('writer'), it.id, { copyText: 'Changed' })).rejects.toThrow(/waiting for approval/);
    // the dates may still move
    await expect(svc.update(me('writer'), it.id, { designDueOn: '2027-01-04' })).resolves.toMatchObject({ designDueOn: '2027-01-04' });
  });
});

describe('a part-filled item (owner, 2026-12-31)', () => {
  // "make item as save even if you dont fill full data ... show in the Callander view and list plan view.
  //  And if you click on it on the item after save it can open and you can edit the details inside"
  const JAN = { from: '2027-01-01', to: '2027-01-31' };

  it('saves with only a title: a draft, written by whoever made it, no category yet', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('designer'), { title: 'Songkran idea' });
    expect(it).toMatchObject({ status: 'draft', title: 'Songkran idea', category: '', categoryName: 'No category yet', publishDay: null, owner: { id: 'designer' }, approver: null });
    expect(db.marketingContentItem.rows).toHaveLength(1);
  });

  it('with no title it is "Untitled"; the page may send every field empty but one', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { title: '', category: '', channels: [], project: '', publishAt: null, copyDueOn: null, designDueOn: null, designerId: null, approverId: null, copyText: 'Words before a title', hashtags: null, visualGuide: '', canvaUrl: null, budget: null, budgetNote: null, marketingBudgetId: null, approach: 'organic', ownerId: 'writer' });
    expect(it).toMatchObject({ title: 'Untitled', copyText: 'Words before a title', status: 'draft' });
  });

  it('NEGATIVE: nothing typed at all is refused, and nothing is written', async () => {
    const { svc, db } = setup();
    await expect(svc.create(me('writer'), {})).rejects.toThrow('Type a title, or anything about it, before saving');
    await expect(svc.create(me('writer'), { title: '   ', approach: 'organic', ownerId: 'writer', channels: [] })).rejects.toThrow('Type a title, or anything about it, before saving');
    expect(db.marketingContentItem.rows).toHaveLength(0);
  });

  it('an item with no day is on the list for every month: the board and the calendar both have it', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { title: 'Songkran idea' });
    for (const range of [JAN, { from: '2027-04-01', to: '2027-04-30' }]) {
      const list = await svc.list(me('writer'), range);
      expect(list.items.map((x) => x.id)).toContain(it.id);
    }
    // and a person on the planner who is not on it sees it too
    expect((await svc.list(me('boss', 'manager'), JAN)).items.map((x) => x.id)).toContain(it.id);
  });

  it('opened again it has everything as saved; an edit saves again and the rest stays', async () => {
    const { svc, db } = setup();
    const made = await svc.create(me('writer'), { title: 'Half done', channels: ['instagram'], publishAt: '2027-01-12T18:30', budget: '2,500', visualGuide: 'Sunset, logo bottom right' });
    const opened = await svc.one(me('writer'), made.id);
    expect(opened).toMatchObject({ title: 'Half done', channels: ['instagram'], publishDay: '2027-01-12', publishTime: '18:30', budget: 2500, visualGuide: 'Sunset, logo bottom right', category: '' });
    await svc.update(me('writer'), made.id, { category: 'project', copyText: 'Now with words' });
    const again = await svc.one(me('writer'), made.id);
    expect(again).toMatchObject({ title: 'Half done', category: 'project', copyText: 'Now with words', publishDay: '2027-01-12', publishTime: '18:30', budget: 2500, channels: ['instagram'] });
    // the page sends the whole form back: what did not change writes nothing
    const writes = jest.spyOn(db.marketingContentItem, 'updateMany');
    await svc.update(me('writer'), made.id, { title: 'Half done', category: 'project', copyText: 'Now with words', channels: ['instagram'], publishAt: '2027-01-12T18:30', budget: '2500' });
    expect(writes).not.toHaveBeenCalled();
    // control: one real change is written
    await svc.update(me('writer'), made.id, { title: 'Half done, nearly' });
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it('NEGATIVE: an "Untitled" draft with no category is not sent for approval until it has both', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { copyText: 'Words', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit', approverId: 'boss' });
    await svc.act(me('writer'), it.id, 'copy_ready', {});
    await svc.act(me('writer'), it.id, 'design_ready', {});
    await expect(svc.act(me('writer'), it.id, 'submit', {})).rejects.toThrow('Give it a title first');
    await svc.update(me('writer'), it.id, { title: 'Sea view' });
    await expect(svc.act(me('writer'), it.id, 'submit', {})).rejects.toThrow('Choose a category first');
    await svc.update(me('writer'), it.id, { category: 'project' });
    expect((await svc.act(me('writer'), it.id, 'submit', {})).status).toBe('waiting_approval');
  });
});

describe('the approval', () => {
  async function waiting() {
    const s = setup();
    const it = await s.svc.create(me('writer'), { ...NEW, copyText: 'Hello', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' });
    await s.svc.act(me('writer'), it.id, 'copy_ready', {});
    await s.svc.act(me('designer'), it.id, 'design_ready', {});
    s.sent.length = 0;
    await s.svc.act(me('writer'), it.id, 'submit', {});
    return { ...s, id: it.id };
  }

  it('sending it tells the approver; approving tells the writer and the designer and keeps the decision', async () => {
    const { svc, sent, db, id } = await waiting();
    expect(sent.map((s) => `${s.key}>${s.to}`)).toEqual(['marketing_content_approval>boss']);
    sent.length = 0;
    const done = await svc.act(me('boss', 'manager'), id, 'approve', { note: 'Nice' });
    expect(done).toMatchObject({ status: 'approved', decidedBy: { name: 'Khun Boss' }, decisionNote: 'Nice' });
    expect(done.decisions).toEqual([expect.objectContaining({ version: 1, decision: 'approved', note: 'Nice' })]);
    expect(sent.map((s) => `${s.key}>${s.to}`)).toEqual(['marketing_content_decided>writer', 'marketing_content_decided>designer']);
    expect(db.marketingApproval.rows[0]).toMatchObject({ subjectKind: 'content', subjectId: id, version: 1, step: 1, decision: 'approved', deciderId: 'boss' });
  });

  it('NEGATIVE: another manager, the designer and the writer cannot decide it', async () => {
    const { svc, id, db } = await waiting();
    await expect(svc.act(me('other', 'manager'), id, 'approve', {})).rejects.toThrow('Only the approver picked for this item can decide it');
    await expect(svc.act(me('designer'), id, 'approve', {})).rejects.toThrow('Only the approver picked for this item can decide it');
    await expect(svc.act(me('writer'), id, 'approve', {})).rejects.toThrow('The person who writes it cannot decide it');
    expect(db.marketingApproval.rows).toEqual([]);
    expect(db.marketingContentItem.rows[0].status).toBe('waiting_approval');
  });

  it('changes asked: the note goes to the writer and designer, the version goes up, and the next decision is a new one', async () => {
    const { svc, sent, id } = await waiting();
    sent.length = 0;
    const back = await svc.act(me('boss', 'manager'), id, 'ask_changes', { note: 'Bigger price' });
    expect(back).toMatchObject({ status: 'changes_asked', version: 2, decisionNote: 'Bigger price' });
    expect(sent[0]).toMatchObject({ key: 'marketing_content_decided', to: 'writer', title: 'Changes asked: Sea view launch', body: 'Khun Boss: Bigger price' });
    await svc.act(me('writer'), id, 'submit', {});
    const ok = await svc.act(me('boss', 'manager'), id, 'approve', {});
    expect(ok.decisions.map((d: any) => `${d.version}:${d.decision}`)).toEqual(['1:rejected', '2:approved']);
  });

  it('NEGATIVE: asking for changes without saying what is refused; publishing needs the link of what went out', async () => {
    const { svc, id } = await waiting();
    await expect(svc.act(me('boss', 'manager'), id, 'ask_changes', { note: '  ' })).rejects.toThrow('Say what needs to change');
    await svc.act(me('boss', 'manager'), id, 'approve', {});
    await expect(svc.act(me('writer'), id, 'publish', {})).rejects.toThrow('Paste the link to what was published');
    await expect(svc.act(me('writer'), id, 'publish', { url: 'http://x.example' })).rejects.toThrow('https://');
    await expect(svc.act(me('writer'), id, 'publish', { url: 'https://www.facebook.com/p/1' })).resolves.toMatchObject({ status: 'published', publishedUrl: 'https://www.facebook.com/p/1' });
    await expect(svc.act(me('writer'), id, 'boom', {})).rejects.toThrow('Unknown action');
  });

  it('NEGATIVE: two people pressing at once - the second is told it changed, nothing is written twice', async () => {
    const { svc, id, db } = await waiting();
    const row = db.marketingContentItem.rows[0];
    // the approver's page still shows "waiting"; meanwhile the writer cancelled it
    const stale = { ...row };
    row.status = 'cancelled';
    const realFind = db.marketingContentItem.findUnique;
    db.marketingContentItem.findUnique = async () => stale;
    await expect(svc.act(me('boss', 'manager'), id, 'ask_changes', { note: 'x' })).rejects.toThrow(/changed this item just now/);
    db.marketingContentItem.findUnique = realFind;
    expect(row.status).toBe('cancelled');
    expect(db.marketingApproval.rows).toEqual([]); // no decision kept for a press that did not land
  });
});

describe('the morning reminders', () => {
  const at = (s: string) => new Date(`${s}+07:00`).getTime();

  it('copy due tomorrow goes to the writer once, however often the run repeats', async () => {
    const { svc, sent } = setup();
    await svc.create(me('boss', 'manager'), { ...NEW });
    sent.length = 0;
    await svc.morning(at('2027-01-01T09:00'));
    await svc.morning(at('2027-01-01T09:05'));
    expect(sent.filter((s) => s.key === 'marketing_content_due').map((s) => `${s.title}>${s.to}`)).toEqual(['Copy due tomorrow>writer']);
  });

  it('an overdue duty is counted for its person; a published item reminds nobody', async () => {
    const { svc, sent, db } = setup();
    await svc.create(me('boss', 'manager'), { ...NEW });
    await svc.create(me('boss', 'manager'), { ...NEW, title: 'Done one' });
    db.marketingContentItem.rows[1].status = 'published';
    sent.length = 0;
    await svc.morning(at('2027-01-04T09:00'));
    expect(sent.filter((s) => s.key === 'marketing_content_overdue').map((s) => `${s.to}:${s.body}`)).toEqual([
      'writer:1 of your Content Planner duties is past the due day', 'designer:1 of your Content Planner duties is past the due day',
    ]);
    expect(sent.some((s) => s.body.includes('Done one'))).toBe(false);
  });
});

describe('repeat plans', () => {
  const PLAN = { title: 'Monday tips', category: 'education', ownerId: 'writer', designerId: 'designer', approverId: 'boss', channels: ['facebook'], repeat: 'weekly', weekdays: [1], time: '11:00', startsOn: '2026-01-01' };

  it('saving a plan makes its next three weeks at once; running again makes nothing twice', async () => {
    const { svc, db } = setup();
    const { made } = await svc.savePlan(me('writer'), null, PLAN);
    expect(made).toBeGreaterThanOrEqual(3);
    expect(made).toBeLessThanOrEqual(4);
    const rows = db.marketingContentItem.rows;
    expect(rows.every((r: Rec) => r.status === 'draft' && r.planId && r.ownerId === 'writer' && r.approverId === 'boss')).toBe(true);
    // a second run the same night, with madeUntil set back by a slow instance: the (plan, day) pair still holds
    db.marketingContentPlan.rows[0].madeUntil = null;
    await svc.makeFromPlans();
    expect(db.marketingContentItem.rows.length).toBe(rows.length);
  });

  it('NEGATIVE: a plan nobody may change, and one with no days, are refused', async () => {
    const { svc } = setup();
    const { id } = await svc.savePlan(me('writer'), null, PLAN);
    await expect(svc.savePlan(me('designer'), id, { title: 'Mine now' })).rejects.toThrow(/Only whoever made this plan/);
    await expect(svc.savePlan(me('writer'), null, { ...PLAN, weekdays: [] })).rejects.toThrow('Choose at least one day of the week');
    // a manager may change anybody's plan; switched off, it makes nothing more
    await expect(svc.savePlan(me('boss', 'manager'), id, { active: false })).resolves.toMatchObject({ made: 0 });
  });
});

describe('duties and the team', () => {
  it('my duties split into overdue, today, this week and later', async () => {
    const { svc } = setup();
    await svc.create(me('boss', 'manager'), { ...NEW, publishAt: '', copyDueOn: '2020-01-01', designDueOn: '' });
    const d = await svc.duties(me('writer'));
    expect(d.overdue.map((x) => x.kind)).toEqual(['write_copy']);
    const other = await svc.duties(me('boss', 'manager'), 'designer');
    expect(other.person!.name).toBe('Ploy');
    expect([...other.overdue, ...other.dueToday, ...other.upcoming, ...other.later].map((x) => x.kind)).toEqual(['design']);
  });

  it('the team lists the marketing staff even with nothing to do, and an approver only when they hold something', async () => {
    const { svc } = setup();
    const empty = await svc.team(me('boss', 'manager'), {});
    expect(empty.lines.map((l) => l.person.name).sort()).toEqual(['Mint', 'Ploy']);
    await svc.create(me('writer'), { ...NEW, copyText: 'x', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit', status: 'waiting_approval' } as any);
    const full = await svc.team(me('boss', 'manager'), {});
    expect(full.lines.map((l) => l.person.name).sort()).toEqual(['Khun Boss', 'Mint', 'Ploy']);
  });
});

describe('wiring', () => {
  it('the approved tables and columns only, nothing else changed; one item per day of a plan', () => {
    const sql = MARKETING_CONTENT_MIGRATION_STATEMENTS.join('\n');
    // the columns added since, each approved by the owner on 2026-12-31, and nothing else altered:
    // the people tagged ("Yes, add the column", with its GIN index), the type of work (`section`) and
    // how long the work takes (estimate_minutes)
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS "marketing_content_items_tagged_ids_idx" ON "marketing_content_items" USING GIN \("tagged_ids"\)/);
    const alters = MARKETING_CONTENT_MIGRATION_STATEMENTS.filter((x) => /ALTER TABLE/i.test(x));
    expect(alters).toEqual([
      `ALTER TABLE "marketing_content_items" ADD COLUMN IF NOT EXISTS "tagged_ids" TEXT[] NOT NULL DEFAULT '{}'`,
      'ALTER TABLE "marketing_content_items" ADD COLUMN IF NOT EXISTS "section" TEXT',
      'ALTER TABLE "marketing_content_plans" ADD COLUMN IF NOT EXISTS "section" TEXT',
      // how long an item's work takes (owner, 2026-12-31: "Yes, add the column"), exactly as approved
      'ALTER TABLE "marketing_content_items" ADD COLUMN IF NOT EXISTS "estimate_minutes" INTEGER CHECK ("estimate_minutes" IS NULL OR "estimate_minutes" BETWEEN 0 AND 10080)',
      // 2027-01-01 (owner: "Yes, add a positions table", "Yes, build exactly that"): the role is a
      // position, a foreign key in place of the CHECK of the five codes
      'ALTER TABLE "marketing_role_holders" ADD CONSTRAINT "marketing_role_holders_role_fkey" FOREIGN KEY ("role") REFERENCES "marketing_positions"("id")',
      'ALTER TABLE "marketing_role_holders" DROP CONSTRAINT IF EXISTS "marketing_role_holders_role_check"',
    ]);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "marketing_content_items"/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "marketing_content_plans"/);
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS "marketing_content_items_plan_id_plan_day_key"/);
    // nothing dropped, deleted or rewritten, but the CHECK the positions' key replaces (approved)
    expect(sql.replace('ALTER TABLE "marketing_role_holders" DROP CONSTRAINT IF EXISTS "marketing_role_holders_role_check"', '')).not.toMatch(/DROP |DELETE |UPDATE /i);
    // 2026-12-31, approved: the steps table and the role holders, all additive
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "marketing_content_steps"/);
    expect(sql).toMatch(/CHECK \("days_late" = 0 OR "delay_reason" IS NOT NULL\)/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "marketing_role_holders"/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "marketing_role_holders_one_current_uq" ON "marketing_role_holders"\("role"\) WHERE "to_at" IS NULL/);
    expect(sql).toMatch(/'marketing_manager','seo_web_email','online_analyst','graphic_designer','video_creation'/);
    // the first approval's section-owners table was replaced by the role holders: never made
    expect(sql).not.toMatch(/marketing_section_owners/);
  });

  it('every notification it sends has a switch on the Notification Center page', () => {
    const keys = NOTIFICATIONS.map((n) => n.key);
    for (const k of ['marketing_content_assigned', 'marketing_content_approval', 'marketing_content_decided', 'marketing_content_due', 'marketing_content_overdue', 'marketing_content_tagged']) expect(keys).toContain(k);
  });

  it('files, chat and the Canva preview are allowed for it; its API is not behind the super-admin Marketing gate', () => {
    expect(ATTACHABLE).toContain('marketing_content');
    expect(RECORD_TYPES).toContain('marketing_content');
    expect(recordPage('marketing_content', 'abc')).toBe('/marketing/content?item=abc');
    expect(isMarketingPath('/api/marketing-content/items')).toBe(false);
    expect(isMarketingPath('/api/marketing-center/budgets')).toBe(true); // control: the gate itself still works
    expect(CSP_REPORT_ONLY).toMatch(/frame-src[^;]*https:\/\/www\.canva\.com/);
  });

  it('marketing staff and managers reach the controller, nobody else by role', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, MarketingContentController);
    expect([...roles].sort()).toEqual(['admin', 'manager', 'marketing', 'super_admin']);
  });
});

describe('the Board as a pipeline (owner, 2026-12-31)', () => {
  // "Please fix it that its can be similar to pipline that we can drag it to next step and inside the box
  //  we can see the visual and updates see more option and data .. so easely we can move stage"
  const READY = { ...NEW, copyText: 'Sea view from 2.9M', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' };
  const JAN = { from: '2027-01-01', to: '2027-01-31' };

  it('one column on: the same step as the item\'s own button', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { ...NEW, copyText: 'Hello' });
    await expect(svc.move(me('writer'), it.id, { to: 'copy_ready' })).resolves.toMatchObject({ status: 'copy_ready' });
  });

  it('several columns on: each step checked, written once, the approver told once', async () => {
    const { svc, db, sent } = setup();
    const it = await svc.create(me('writer'), { ...READY });
    sent.length = 0;
    const writes = jest.spyOn(db.marketingContentItem, 'updateMany');
    await expect(svc.move(me('writer'), it.id, { to: 'waiting_approval' })).resolves.toMatchObject({ status: 'waiting_approval' });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(db.marketingContentItem.rows[0].submittedAt).toBeInstanceOf(Date);
    expect(sent.map((s) => `${s.key}>${s.to}`)).toEqual(['marketing_content_approval>boss']);
  });

  it('NEGATIVE: a drop that breaks a rule is refused with the reason, and nothing moves, not even part of the way', async () => {
    const { svc, db } = setup();
    // no category: copy ready and design ready would pass, sending it would not, so nothing is written
    const it = await svc.create(me('writer'), { ...NEW, category: '', copyText: 'Hello' });
    await expect(svc.move(me('writer'), it.id, { to: 'waiting_approval' })).rejects.toThrow('Choose a category first');
    expect(db.marketingContentItem.rows[0].status).toBe('draft');
    await expect(svc.move(me('writer'), it.id, { to: 'approved' })).rejects.toThrow(/Its approver approves it/);
    await expect(svc.move(me('writer'), it.id, { to: 'draft' })).rejects.toThrow('It is already in Draft');
    await expect(svc.move(me('writer'), it.id, { to: 'nowhere' })).rejects.toThrow('Choose a column to move it to');
    // a teammate who is not on it may open it but not move it; a manager may; somebody outside the planner may not even open it
    await expect(svc.move(me('teammate', 'marketing'), it.id, { to: 'copy_ready' })).rejects.toThrow('Only the people on this item, or a manager, can move it');
    await expect(svc.move(me('seller', 'sales'), it.id, { to: 'copy_ready' })).rejects.toThrow(/Only the marketing team/);
    await expect(svc.move(me('other', 'manager'), it.id, { to: 'copy_ready' })).resolves.toMatchObject({ status: 'copy_ready' });
    // back to Draft is for the people on it and managers only (owner, 2026-12-31)
    await expect(svc.move(me('teammate', 'marketing'), it.id, { to: 'draft' })).rejects.toThrow('Only the people on this item, or a manager, can take it back to Draft');
    expect(db.marketingContentItem.rows[0].status).toBe('copy_ready');
  });

  it('NEGATIVE: past Waiting for approval only its approver moves it, with the note and the link the buttons ask for', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...READY });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await expect(svc.move(me('writer'), it.id, { to: 'approved' })).rejects.toThrow('The person who writes it cannot decide it');
    await expect(svc.move(me('other', 'manager'), it.id, { to: 'approved' })).rejects.toThrow('Only the approver picked for this item can decide it');
    await expect(svc.move(me('boss', 'manager'), it.id, { to: 'changes_asked' })).rejects.toThrow('Say what needs to change');
    expect(db.marketingContentItem.rows[0].status).toBe('waiting_approval');
    await expect(svc.move(me('boss', 'manager'), it.id, { to: 'approved' })).resolves.toMatchObject({ status: 'approved' });
    expect(db.marketingApproval.rows).toHaveLength(1);
    await expect(svc.move(me('writer'), it.id, { to: 'published' })).rejects.toThrow('Paste the link to what was published');
    await expect(svc.move(me('writer'), it.id, { to: 'published', url: 'https://www.facebook.com/p/1' })).resolves.toMatchObject({ status: 'published', publishedUrl: 'https://www.facebook.com/p/1' });
  });

  it('a plan card with nothing typed in and no approver goes to Waiting approval, and any manager decides it (owner, 2027-01-02)', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW, approverId: null, designerId: null });
    await expect(svc.move(me('writer'), it.id, { to: 'waiting_approval' })).resolves.toMatchObject({ status: 'waiting_approval' });
    await expect(svc.move(me('designer', 'marketing'), it.id, { to: 'approved' })).rejects.toThrow('No approver is chosen for it: a manager decides it');
    await expect(svc.move(me('other', 'manager'), it.id, { to: 'approved' })).resolves.toMatchObject({ status: 'approved' });
    expect(db.marketingApproval.rows).toHaveLength(1);
  });

  it('back from Approved to Design ready: written once, the approval no longer counts, its approver told', async () => {
    const { svc, db, sent } = setup();
    const it = await svc.create(me('writer'), { ...READY });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await svc.move(me('boss', 'manager'), it.id, { to: 'approved' });
    const version = db.marketingContentItem.rows[0].version;
    sent.length = 0;
    const writes = jest.spyOn(db.marketingContentItem, 'updateMany');
    await expect(svc.move(me('writer'), it.id, { to: 'design_ready' })).resolves.toMatchObject({ status: 'design_ready' });
    expect(writes).toHaveBeenCalledTimes(1);
    const row = db.marketingContentItem.rows[0];
    expect(row).toMatchObject({ submittedAt: null, decidedAt: null, decidedById: null, version: version + 1 });
    expect(sent.map((s) => `${s.key}>${s.to}`)).toEqual(['marketing_content_approval>boss']);
    // never out of Published
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await svc.move(me('boss', 'manager'), it.id, { to: 'approved' });
    await svc.move(me('writer'), it.id, { to: 'published', url: 'https://www.facebook.com/p/1' });
    await expect(svc.move(me('writer'), it.id, { to: 'copy_ready' })).rejects.toThrow('Published content stays published');
  });

  it('each card says which columns it may go to, and why not the others', async () => {
    const { svc } = setup();
    await svc.create(me('writer'), { ...NEW, copyText: 'Hello' });
    const card = (await svc.list(me('writer'), JAN)).items[0];
    const why = Object.fromEntries(card.moves.map((m) => [m.to, m.missing]));
    expect(card.moves.map((m) => m.to)).not.toContain('draft');
    expect(why.copy_ready).toBeNull();
    // nothing typed in first while it is made (owner, 2027-01-02)
    expect(why.design_ready).toBeNull();
    expect(why.waiting_approval).toBeNull();
    expect(why.approved).toMatch(/Its approver approves it/);
    expect(why.published).toBe('It can be marked published once it is approved');
    expect(card.moves.find((m) => m.to === 'cancelled')).toMatchObject({ missing: null, asks: 'confirm' });
  });

  it('a card has every file on it, photos first, and the newest chat line or change with who did it', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW });
    const at = (iso: string) => new Date(iso);
    const file = (id: string, contentType: string, name: string, iso: string, by: string | null) =>
      ({ id, entity: 'marketing_content', entityId: it.id, path: `marketing_content/${it.id}/${id}`, name, contentType, size: 250_000, uploadedById: by, createdAt: at(iso) });
    db.attachment.rows.push(
      file('pdf1', 'application/pdf', 'brochure.pdf', '2026-12-30T01:00:00Z', 'writer'),
      file('img2', 'image/jpeg', 'story.jpg', '2026-12-30T03:00:00Z', 'designer'),
      file('img1', 'image/png', 'feed.png', '2026-12-30T02:00:00Z', 'designer'),
      file('vid1', 'video/mp4', 'reel.mp4', '2026-12-30T04:00:00Z', null),
      { id: 'other', entity: 'visit_plan', entityId: it.id, path: 'x', name: 'not-this.png', contentType: 'image/png', size: 1, uploadedById: null, createdAt: at('2026-12-29T00:00:00Z') },
    );
    db.auditLog.rows.push({ id: 'a1', entity: 'marketing_content', entityId: it.id, userId: 'writer', action: 'update', metadata: { action: 'submit', status: { from: 'design_ready', to: 'waiting_approval' } }, createdAt: at('2026-12-31T01:00:00Z') });
    db.taskComment.rows.push({ id: 'c1', recordType: 'marketing_content', recordId: it.id, authorId: 'designer', body: 'Uploaded   the sea photo', mentionIds: [], createdAt: at('2026-12-31T02:00:00Z') });
    let card = await svc.one(me('writer'), it.id);
    // the first photo is the cover; another record's file is not this card's
    // then the other files, oldest first
    expect(card.attachments.map((f) => [f.id, f.kind, f.type])).toEqual([['img1', 'image', 'PNG'], ['img2', 'image', 'JPG'], ['pdf1', 'pdf', 'PDF'], ['vid1', 'video', 'MP4']]);
    expect(card.attachments[0]).toMatchObject({ name: 'feed.png', size: 250_000, by: { id: 'designer', name: 'Ploy' } });
    expect(card.attachments[3].by).toBeNull();
    // the count and the files are one read: the card never says 4 and shows 3
    expect(card.files).toBe(4);
    // NEGATIVE: where a file is stored is never sent to the page
    expect(JSON.stringify(card.attachments)).not.toContain('marketing_content/');
    expect(card.attachments.every((f) => !('path' in f))).toBe(true);
    expect(card.update).toMatchObject({ kind: 'chat', text: 'Uploaded the sea photo', by: { id: 'designer', name: 'Ploy' } });
    db.auditLog.rows.push({ id: 'a2', entity: 'marketing_content', entityId: it.id, userId: 'boss', action: 'approve', metadata: { action: 'approve', status: { from: 'waiting_approval', to: 'approved' } }, createdAt: at('2026-12-31T03:00:00Z') });
    card = await svc.one(me('writer'), it.id);
    expect(card.update).toMatchObject({ kind: 'moved', text: 'approved', by: { name: 'Khun Boss' } });
    // NEGATIVE: another item's chat line, newer still, is not this card's
    db.taskComment.rows.push({ id: 'c2', recordType: 'marketing_content', recordId: 'another-item', authorId: 'boss', body: 'Not this one', mentionIds: [], createdAt: at('2026-12-31T05:00:00Z') });
    expect((await svc.list(me('writer'), JAN)).items[0].update).toMatchObject({ text: 'approved' });
  });

  it('a card with nothing on it yet has no photo and no update, and still draws', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { title: 'Just a title' });
    await expect(svc.one(me('writer'), it.id)).resolves.toMatchObject({ attachments: [], files: 0, update: null });
  });

  it('the controller moves a card with PATCH items/:id/stage, not a new action name', () => {
    const proto = MarketingContentController.prototype as unknown as Record<string, unknown>;
    expect(Reflect.getMetadata('path', proto.move as object)).toBe('items/:id/stage');
    expect(Reflect.getMetadata('method', proto.move as object)).toBe(RequestMethod.PATCH);
  });
});

describe('tags and back to Draft on the Board (owner, 2026-12-31)', () => {
  // "And can tat few people on 1 plan" · "Allow dragging back to Draft"
  const READY = { ...NEW, copyText: 'Sea view from 2.9M', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' };
  const tagCalls = (notif: { createInAppFor: jest.Mock }) => notif.createInAppFor.mock.calls.filter((c) => c[0] === 'marketing_content_tagged');

  it('a tag rings like a chat @tag, to the newly tagged only; untagging tells nobody', async () => {
    const { svc, notif, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW, taggedIds: ['seller'] });
    expect(it.tagged).toEqual([{ id: 'seller', name: 'Seller', photoUrl: null }]);
    expect(tagCalls(notif)).toEqual([[
      'marketing_content_tagged', 'seller', 'Mint tagged you: Sea view launch', 'Content item · Draft', 'marketing',
      `/marketing/content?item=${it.id}`, { tag: `content-${it.id}`, ring: 'bell' },
    ]]);
    await svc.update(me('writer'), it.id, { taggedIds: ['seller', 'other'] });
    expect(tagCalls(notif).map((c) => c[1])).toEqual(['seller', 'other']);
    await svc.update(me('writer'), it.id, { taggedIds: ['other'] });
    await svc.update(me('writer'), it.id, { taggedIds: [] });
    expect(tagCalls(notif)).toHaveLength(2);
    expect(db.marketingContentItem.rows[0].taggedIds).toEqual([]);
    // tagging yourself rings nobody; the writer, designer and approver are on it already and are not kept as tags
    await svc.update(me('designer'), it.id, { taggedIds: ['designer', 'writer', 'boss', 'other'] });
    expect(db.marketingContentItem.rows[0].taggedIds).toEqual(['other']);
    expect(tagCalls(notif)).toHaveLength(3);
  });

  it('NEGATIVE: only active staff are tagged; nothing is written when one is not', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...NEW });
    await expect(svc.update(me('writer'), it.id, { taggedIds: ['seller', 'gone'] })).rejects.toThrow('Tag active members of staff only');
    await expect(svc.update(me('writer'), it.id, { taggedIds: ['nobody'] })).rejects.toThrow('Tag active members of staff only');
    await expect(svc.create(me('writer'), { ...NEW, taggedIds: ['gone'] })).rejects.toThrow('Tag active members of staff only');
    expect(db.marketingContentItem.rows.map((r: Rec) => r.taggedIds)).toEqual([[]]);
  });

  it('somebody tagged from outside the planner opens it, has it in My duties, and may move it along', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { ...NEW, copyText: 'Hello', taggedIds: ['seller'] });
    await expect(svc.one(me('seller', 'sales'), it.id)).resolves.toMatchObject({ id: it.id });
    const d = await svc.duties(me('seller', 'sales'));
    expect([...d.overdue, ...d.dueToday, ...d.upcoming, ...d.later]).toEqual([expect.objectContaining({ itemId: it.id, kind: 'tagged', label: 'Tagged · waits for the copy', due: '2027-01-02' })]);
    // the board's person filter finds it under them
    const board = await svc.list(me('writer'), { from: '2027-01-01', to: '2027-01-31', personId: 'seller' });
    expect(board.items.map((x) => x.id)).toEqual([it.id]);
    await expect(svc.move(me('seller', 'sales'), it.id, { to: 'copy_ready' })).resolves.toMatchObject({ status: 'copy_ready' });
    // the Team report judges them by their own work: a tag is nobody's late duty
    const team = await svc.team(me('boss', 'manager'), { from: '2027-01-01', to: '2027-01-31' });
    expect(team.lines.find((l) => l.person.id === 'seller')).toBeUndefined();
  });

  it('NEGATIVE: untagged, the same person can neither open nor move it', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { ...NEW, copyText: 'Hello', taggedIds: ['seller'] });
    await svc.update(me('writer'), it.id, { taggedIds: [] });
    await expect(svc.one(me('seller', 'sales'), it.id)).rejects.toThrow(/Only the marketing team/);
    await expect(svc.move(me('seller', 'sales'), it.id, { to: 'copy_ready' })).rejects.toThrow(/Only the marketing team/);
  });

  it('back to Draft from Approved: the approval no longer counts, as when its copy is edited; the approver is told', async () => {
    const { svc, db, sent } = setup();
    const it = await svc.create(me('writer'), { ...READY });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await svc.move(me('boss', 'manager'), it.id, { to: 'approved' });
    sent.length = 0;
    const back = await svc.move(me('designer'), it.id, { to: 'draft' });
    expect(back).toMatchObject({ status: 'draft', version: 2, submittedAt: null, decidedAt: null, decidedBy: null, decisionNote: null });
    expect(sent.map((x) => `${x.key}>${x.to}:${x.title}`)).toEqual(['marketing_content_approval>boss:Back to Draft: Sea view launch']);
    // the decision made stays in its history; the next one is a new version's, so nothing collides
    expect(back.decisions).toEqual([expect.objectContaining({ version: 1, decision: 'approved' })]);
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await expect(svc.move(me('boss', 'manager'), it.id, { to: 'approved' })).resolves.toMatchObject({ status: 'approved', version: 2 });
    expect(db.marketingApproval.rows.map((r: Rec) => r.version)).toEqual([1, 2]);
  });

  it('back to Draft from Waiting for approval: the request is taken back, the version stays, the approver is told', async () => {
    const { svc, sent } = setup();
    const it = await svc.create(me('writer'), { ...READY });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    const waited = await svc.duties(me('boss', 'manager'));
    expect(waited.upcoming.map((d) => d.kind)).toEqual(['approve']);
    sent.length = 0;
    const back = await svc.move(me('writer'), it.id, { to: 'draft' });
    expect(back).toMatchObject({ status: 'draft', version: 1, submittedAt: null });
    expect(sent.map((x) => `${x.key}>${x.to}:${x.title}`)).toEqual(['marketing_content_approval>boss:No longer waiting for you: Sea view launch']);
    // it is no longer in the approver's duties (it was, while it waited)
    const left = await svc.duties(me('boss', 'manager'));
    expect([...left.overdue, ...left.dueToday, ...left.upcoming, ...left.later]).toEqual([]);
  });

  it('anyone on it takes it back - the approver, a person tagged - and a manager; from Changes asked the note stays', async () => {
    const { svc } = setup();
    const it = await svc.create(me('writer'), { ...READY, taggedIds: ['seller'] });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await expect(svc.move(me('boss', 'manager'), it.id, { to: 'draft' })).resolves.toMatchObject({ status: 'draft' });
    await svc.move(me('seller', 'sales'), it.id, { to: 'design_ready' });
    await expect(svc.move(me('seller', 'sales'), it.id, { to: 'draft' })).resolves.toMatchObject({ status: 'draft' });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await svc.move(me('boss', 'manager'), it.id, { to: 'changes_asked', note: 'Bigger price' });
    await expect(svc.move(me('other', 'manager'), it.id, { to: 'draft' })).resolves.toMatchObject({ status: 'draft', decisionNote: 'Bigger price' });
  });

  it('NEGATIVE: a Published card goes back for nobody - not its people, a manager, a tagged person - and nothing changes', async () => {
    const { svc, db } = setup();
    const it = await svc.create(me('writer'), { ...READY, taggedIds: ['seller'] });
    await svc.move(me('writer'), it.id, { to: 'waiting_approval' });
    await svc.move(me('boss', 'manager'), it.id, { to: 'approved' });
    await svc.move(me('writer'), it.id, { to: 'published', url: 'https://www.facebook.com/p/1' });
    const before = { ...db.marketingContentItem.rows[0] };
    for (const [id, role] of [['writer', 'marketing'], ['designer', 'marketing'], ['boss', 'manager'], ['other', 'manager'], ['seller', 'sales']]) {
      await expect(svc.move(me(id, role), it.id, { to: 'draft' })).rejects.toThrow('Published content stays published: it cannot go back to Draft');
      await expect(svc.act(me(id, role), it.id, 'to_draft', {})).rejects.toThrow('An item that is Published cannot be moved back to Draft');
    }
    expect(db.marketingContentItem.rows[0]).toMatchObject({ status: 'published', version: before.version, publishedUrl: 'https://www.facebook.com/p/1', decidedById: 'boss' });
    // its people may still be tagged on it afterwards
    await expect(svc.update(me('writer'), it.id, { taggedIds: ['seller', 'other'] })).resolves.toMatchObject({ status: 'published' });
  });
});

describe('control: these tests catch a broken approval rule', () => {
  it('with the rule that decides who may approve replaced by "anyone may", the negative test above would fail', async () => {
    let result: unknown;
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../../src/marketing-content/marketing-content.rules', () => {
        const real = jest.requireActual('../../src/marketing-content/marketing-content.rules');
        return { ...real, decide: () => ({ to: 'approved' }) };
      });
      const { MarketingContentService: Broken } = await import('../../src/marketing-content/marketing-content.service');
      const s = setup();
      const broken = new Broken(s.db as any, { log: async () => undefined } as any, s.notif as any);
      const it = await s.svc.create(me('writer'), { ...NEW, copyText: 'x', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' });
      s.db.marketingContentItem.rows[0].status = 'waiting_approval';
      result = await broken.act(me('other', 'manager'), it.id, 'approve', {}).then((r: any) => r.status, (e: Error) => e.message);
    });
    // the broken service let another manager approve: exactly what 'another manager ... cannot decide it' guards
    expect(result).toBe('approved');
  });
});
