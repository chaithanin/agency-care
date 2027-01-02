import {
  available, budgetSatang, canvaLink, cleanItem, cleanPlan, decide, dutiesOf, editEffect, itemOfPlan, mayWorkOnContent, personLine,
  planDays, planWindow, publishMoment, rangeOf, remindersFor, weekStart, DEFAULT_CATEGORIES, NOTHING_TYPED, UNTITLED,
} from '../../src/marketing-content/marketing-content.rules';

/**
 * Marketing Content Planner (owner, 2026-12-30): one approver picked on each item, marketing staff and
 * managers open it, copy and design due dates with reminders, repeat plans that make the next items.
 */
const CATS = DEFAULT_CATEGORIES.map((c) => c.code);
const who = (id: string, role = 'marketing') => ({ id, role, activeRole: role });
const item = (over: Record<string, unknown> = {}) => ({
  status: 'draft', ownerId: 'writer', designerId: 'designer', approverId: 'boss', createdById: 'writer',
  copyText: 'Sea view from 2.9 MB', canvaUrl: null as string | null, channels: ['facebook'], title: 'Sea view launch', category: 'project', ...over,
});
const bkk = (s: string) => new Date(`${s}+07:00`).getTime();

describe('an item as typed', () => {
  const ok = { title: 'New year post', category: 'project', ownerId: 'writer', approverId: 'boss', channels: ['facebook', 'instagram'], publishAt: '2027-01-05T10:00', copyDueOn: '2027-01-02', designDueOn: '2027-01-03', budget: '1,500' };

  it('keeps what was typed, the publish time as Bangkok wall clock, the budget in satang', () => {
    const { value, problems } = cleanItem(ok, CATS);
    expect(problems).toEqual([]);
    expect(value!.publishAt!.toISOString()).toBe('2027-01-05T03:00:00.000Z');
    expect(value!.budgetSatang).toBe(150000);
    expect(value!.approach).toBe('organic');
    expect(value!.channels).toEqual(['facebook', 'instagram']);
  });

  it('refuses what cannot be right, each in words', () => {
    const { value, problems } = cleanItem({ ...ok, title: ' ', category: 'nope', ownerId: '', channels: ['myspace'], copyDueOn: '2027-01-09', budget: '-1' }, CATS);
    expect(value).toBeNull();
    expect(problems).toEqual(expect.arrayContaining([
      'Choose one of the categories', 'Choose who writes it', 'One of the channels is not on the list',
      'The copy is due after the publish day', 'The budget must be an amount in baht',
    ]));
    // a missing title is not one of them since 2026-12-31: a draft saves part-filled, as "Untitled"
    expect(problems).not.toContain('Give it a title');
  });

  it('the writer cannot be the approver (nobody approves their own copy)', () => {
    expect(cleanItem({ ...ok, approverId: 'writer' }, CATS).problems).toContain('The approver cannot be the person who writes it');
  });

  it('an edit keeps what it does not send, and an old category taken off the list', () => {
    const cur = { title: 'Old', category: 'retired', ownerId: 'writer', channels: ['line'] } as any;
    const { value } = cleanItem({ copyText: 'Hello' }, CATS, cur);
    expect(value).toMatchObject({ title: 'Old', category: 'retired', copyText: 'Hello', channels: ['line'] });
    // ...but choosing another category that is not on the list is refused
    expect(cleanItem({ category: 'retired2' }, CATS, cur).problems).toContain('Choose one of the categories');
  });

  it('dates: a real day only; a zone given is kept', () => {
    expect(publishMoment('2027-02-30T10:00').problem).toMatch(/not a real date/);
    expect(publishMoment('tomorrow').problem).toMatch(/not a date/);
    expect(publishMoment('2027-01-05T03:00:00Z').at!.toISOString()).toBe('2027-01-05T03:00:00.000Z');
    expect(publishMoment('').at).toBeNull();
    expect(budgetSatang('')).toEqual({ satang: null, problem: null });
    expect(budgetSatang(0)).toEqual({ satang: 0, problem: null });
    expect(budgetSatang('200000000').problem).toMatch(/100 million/);
  });
});

describe('Canva links', () => {
  it('a design link keeps its address and gets the preview Canva shows when it is shared', () => {
    expect(canvaLink('https://www.canva.com/design/DAGabc123/Xy-9_kL/edit')).toEqual({
      url: 'https://www.canva.com/design/DAGabc123/Xy-9_kL/edit', embed: 'https://www.canva.com/design/DAGabc123/Xy-9_kL/view?embed', problem: null,
    });
    expect(canvaLink('https://canva.com/design/DAGabc123/view').embed).toBe('https://www.canva.com/design/DAGabc123/view?embed');
    expect(canvaLink('https://canva.link/abc').embed).toBeNull();
  });

  it('anything that is not a Canva design is refused', () => {
    expect(canvaLink('http://www.canva.com/design/DAGabc123/edit').problem).toMatch(/https/);
    expect(canvaLink('https://evil.example/design/DAGabc123/edit').problem).toMatch(/not a Canva link/);
    expect(canvaLink('https://www.canva.com.evil.example/design/x/edit').problem).toMatch(/not a Canva link/);
    expect(canvaLink('https://www.canva.com/templates/').problem).toMatch(/design/);
    expect(canvaLink('javascript:alert(1)').problem).toBeTruthy();
    expect(canvaLink('').url).toBeNull();
  });
});

describe('moving an item along', () => {
  it('draft → copy ready → design ready → waiting → approved → published', () => {
    expect(decide('copy_ready', item(), who('writer'))).toEqual({ to: 'copy_ready' });
    expect(decide('design_ready', item({ status: 'copy_ready' }), who('designer'), { files: 1 })).toEqual({ to: 'design_ready' });
    expect(decide('submit', item({ status: 'design_ready', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' }), who('writer'))).toEqual({ to: 'waiting_approval' });
    expect(decide('approve', item({ status: 'waiting_approval' }), who('boss', 'manager'))).toEqual({ to: 'approved' });
    expect(decide('publish', item({ status: 'approved' }), who('writer'), { url: 'https://www.facebook.com/p/1' })).toEqual({ to: 'published' });
  });

  it('only the approver picked on the item decides it; the super admin may when they are away; never the writer', () => {
    const waiting = item({ status: 'waiting_approval' });
    expect(decide('approve', waiting, who('other-manager', 'manager'))).toEqual({ refused: 'Only the approver picked for this item can decide it' });
    expect(decide('approve', waiting, who('designer'))).toEqual({ refused: 'Only the approver picked for this item can decide it' });
    expect(decide('approve', waiting, who('owner', 'super_admin'))).toEqual({ to: 'approved' });
    expect(decide('approve', item({ status: 'waiting_approval', ownerId: 'sa' }), who('sa', 'super_admin'))).toEqual({ refused: 'The person who writes it cannot decide it' });
  });

  it('asking for changes needs a note; nothing jumps a step', () => {
    expect(decide('ask_changes', item({ status: 'waiting_approval' }), who('boss', 'manager'))).toEqual({ refused: 'Say what needs to change' });
    expect(decide('ask_changes', item({ status: 'waiting_approval' }), who('boss', 'manager'), { note: 'Bigger logo' })).toEqual({ to: 'changes_asked' });
    expect(decide('approve', item({ status: 'draft' }), who('boss', 'manager'))).toEqual({ refused: 'An item that is Draft cannot be approved' });
    expect(decide('publish', item({ status: 'waiting_approval' }), who('writer'), { url: 'https://x.com/1' })).toMatchObject({ refused: expect.stringMatching(/cannot be marked published/) });
  });

  it('what is missing is said: a title for the approver, the link of what went out', () => {
    // nothing typed in first while it is made (owner, 2027-01-02: "Free while it's made")
    expect(decide('copy_ready', item({ copyText: '  ' }), who('writer'))).toEqual({ to: 'copy_ready' });
    expect(decide('design_ready', item({ status: 'copy_ready', copyText: '' }), who('designer'), { files: 0 })).toEqual({ to: 'design_ready' });
    expect(decide('submit', item({ status: 'design_ready', approverId: null, copyText: '', canvaUrl: null }), who('writer'))).toEqual({ to: 'waiting_approval' });
    expect(decide('submit', item({ status: 'design_ready', title: '  ' }), who('writer'))).toEqual({ refused: 'Give it a title first' });
    expect(decide('publish', item({ status: 'approved' }), who('writer'))).toEqual({ refused: 'Paste the link to what was published' });
    // a print-only piece has no link to paste
    expect(decide('publish', item({ status: 'approved', channels: ['print'] }), who('writer'))).toEqual({ to: 'published' });
  });

  it('with no approver chosen, any manager decides it; nobody else does, and never its writer (owner, 2027-01-02)', () => {
    const open = item({ status: 'waiting_approval', approverId: null });
    expect(decide('approve', open, who('boss', 'manager'))).toEqual({ to: 'approved' });
    expect(decide('approve', open, who('chief', 'admin'))).toEqual({ to: 'approved' });
    expect(decide('ask_changes', open, who('boss', 'manager'), { note: 'Bigger logo' })).toEqual({ to: 'changes_asked' });
    expect(decide('approve', open, who('designer'))).toEqual({ refused: 'No approver is chosen for it: a manager decides it' });
    expect(decide('approve', item({ status: 'waiting_approval', approverId: null, ownerId: 'boss' }), who('boss', 'manager'))).toEqual({ refused: 'The person who writes it cannot decide it' });
    // an approver chosen: only they (or a super admin), as before
    expect(decide('approve', item({ status: 'waiting_approval', approverId: 'other' }), who('boss', 'manager'))).toEqual({ refused: 'Only the approver picked for this item can decide it' });
  });

  it('somebody not on the item cannot move it; a manager can', () => {
    expect(decide('copy_ready', item(), who('stranger'))).toEqual({ refused: 'Only the people on this item, or a manager, can move it' });
    expect(decide('copy_ready', item(), who('lead', 'manager'))).toEqual({ to: 'copy_ready' });
    expect(decide('cancel', item(), who('designer'))).toEqual({ refused: 'Only its writer, whoever made it, or a manager can do that' });
  });

  it('the buttons shown: only what this person may press, with what is still missing', () => {
    expect(available(item({ status: 'waiting_approval' }), who('boss', 'manager'), 0).map((a) => a.action)).toEqual(['approve', 'ask_changes', 'cancel', 'to_draft']);
    // the designer cannot decide it; like anyone on it, they may take it back to Draft (owner, 2026-12-31)
    expect(available(item({ status: 'waiting_approval' }), who('designer'), 0)).toEqual([{ action: 'to_draft', missing: null }]);
    expect(available(item({ status: 'copy_ready' }), who('designer'), 0)).toEqual([
      { action: 'design_ready', missing: null }, { action: 'to_draft', missing: null },
    ]);
    expect(available(item({ status: 'copy_ready' }), who('teammate'), 0)).toEqual([]);
  });

  it('who opens an item: the planner roles, the marketing department, and the people on it', () => {
    const it = { ownerId: 'w', designerId: null, approverId: 'b', createdById: 'w' };
    expect(mayWorkOnContent(who('x', 'marketing'), it)).toBe(true);
    expect(mayWorkOnContent(who('x', 'sales'), it)).toBe(false);
    expect(mayWorkOnContent(who('x', 'staff'), it, true)).toBe(true);
    expect(mayWorkOnContent(who('b', 'sales'), it)).toBe(true);
    expect(mayWorkOnContent(who('', 'sales'), { ...it, designerId: '' as any })).toBe(false);
  });
});

describe('editing', () => {
  it('waiting for approval: the content waits for the decision; approved: a content change goes back to be approved again', () => {
    expect(editEffect('waiting_approval', ['copyText'])).toEqual({ refused: expect.stringMatching(/waiting for approval/) });
    expect(editEffect('waiting_approval', ['publishAt', 'designerId'])).toEqual({ to: null, reapprove: false });
    expect(editEffect('approved', ['canvaUrl'])).toEqual({ to: 'design_ready', reapprove: true });
    expect(editEffect('approved', ['budget'])).toEqual({ to: null, reapprove: false });
    expect(editEffect('published', ['budget', 'budgetNote'])).toEqual({ to: null, reapprove: false });
    expect(editEffect('published', ['title'])).toEqual({ refused: expect.stringMatching(/kept as it went out/) });
    expect(editEffect('cancelled', ['budget'])).toEqual({ refused: expect.stringMatching(/Reopen/) });
  });
});

describe('duties', () => {
  const base = { publishAt: new Date('2027-01-05T03:00:00Z'), copyDueOn: new Date('2027-01-02T00:00:00Z'), designDueOn: new Date('2027-01-03T00:00:00Z') };
  const items = [
    { id: 'a', title: 'A', status: 'draft', ownerId: 'w', designerId: 'd', approverId: 'b', ...base },
    { id: 'b', title: 'B', status: 'waiting_approval', ownerId: 'w', designerId: 'd', approverId: 'b', ...base },
    { id: 'c', title: 'C', status: 'copy_ready', ownerId: 'w', designerId: null, approverId: 'b', ...base },
    { id: 'd', title: 'D', status: 'published', ownerId: 'w', designerId: 'd', approverId: 'b', ...base },
  ];

  it('each person sees their own part: write, design, approve; no designer means the writer designs', () => {
    expect(dutiesOf('w', items, '2027-01-01').map((d) => `${d.itemId}:${d.kind}`)).toEqual(['a:write_copy', 'c:design']);
    expect(dutiesOf('d', items, '2027-01-01').map((d) => `${d.itemId}:${d.kind}`)).toEqual(['a:design']);
    expect(dutiesOf('b', items, '2027-01-01').map((d) => `${d.itemId}:${d.kind}`)).toEqual(['b:approve']);
    expect(dutiesOf('nobody', items, '2027-01-01')).toEqual([]);
  });

  it('overdue first, then by day; today is marked', () => {
    const d = dutiesOf('w', items, '2027-01-03');
    expect(d[0]).toMatchObject({ itemId: 'a', kind: 'write_copy', overdue: true, due: '2027-01-02' });
    expect(d[1]).toMatchObject({ itemId: 'c', kind: 'design', overdue: false, today: true });
  });

  it('the team line counts what waits on a person and what they published on time', () => {
    const rows = [
      ...items.map((i) => ({ ...i, publishedAt: null, decidedAt: null, decidedById: null })),
      { id: 'e', title: 'E', status: 'published', ownerId: 'w', designerId: 'd', approverId: 'b', ...base, publishedAt: new Date('2027-01-05T05:00:00Z'), decidedAt: new Date('2027-01-04T05:00:00Z'), decidedById: 'b' },
      { id: 'f', title: 'F', status: 'published', ownerId: 'w', designerId: 'd', approverId: 'b', ...base, publishedAt: new Date('2027-01-07T05:00:00Z'), decidedAt: null, decidedById: null },
    ];
    expect(personLine('w', rows, '2027-01-03', '2027-01-04', '2027-01-10')).toMatchObject({ overdue: 1, today: 1, open: 2, published: 2, onTime: 1 });
    expect(personLine('b', rows, '2027-01-03', '2027-01-04', '2027-01-10')).toMatchObject({ open: 1, decided: 1 });
  });
});

describe('reminders', () => {
  const it0 = {
    id: 'a', title: 'A', status: 'draft', ownerId: 'w', designerId: 'd', approverId: 'b', publishAt: new Date('2027-01-05T03:00:00Z'),
    copyDueOn: new Date('2027-01-02T00:00:00Z'), designDueOn: new Date('2027-01-03T00:00:00Z'), submittedAt: null as Date | null, remindersSent: [] as string[],
  };

  it('copy and design: the day before and on the day, to the right person', () => {
    expect(remindersFor(it0, bkk('2027-01-01T09:00'))).toEqual([{ kind: 'copy_tomorrow', userId: 'w', key: 'copy_tomorrow:2027-01-01' }]);
    expect(remindersFor(it0, bkk('2027-01-02T09:00')).map((r) => `${r.kind}>${r.userId}`)).toEqual(['copy_today>w', 'design_tomorrow>d']);
  });

  it('never twice: a key already sent is not sent again', () => {
    expect(remindersFor({ ...it0, remindersSent: ['copy_tomorrow:2027-01-01'] }, bkk('2027-01-01T09:00'))).toEqual([]);
  });

  it('copy done: no copy reminder; approval waits 24 hours before the approver hears again', () => {
    expect(remindersFor({ ...it0, status: 'copy_ready' }, bkk('2027-01-02T09:00')).map((r) => r.kind)).toEqual(['design_tomorrow']);
    const waiting = { ...it0, status: 'waiting_approval', submittedAt: new Date(bkk('2027-01-03T10:00')) };
    expect(remindersFor(waiting, bkk('2027-01-04T09:00'))).toEqual([]);
    expect(remindersFor(waiting, bkk('2027-01-04T10:00'))).toEqual([{ kind: 'approval_waiting', userId: 'b', key: 'approval_waiting:2027-01-04' }]);
    expect(remindersFor({ ...it0, status: 'approved' }, bkk('2027-01-05T09:00'))).toEqual([{ kind: 'publish_today', userId: 'w', key: 'publish_today:2027-01-05' }]);
    expect(remindersFor({ ...it0, status: 'cancelled' }, bkk('2027-01-02T09:00'))).toEqual([]);
  });
});

describe('repeat plans', () => {
  const plan = { title: 'Weekly project post', category: 'project', ownerId: 'w', approverId: 'b', channels: ['facebook'], repeat: 'weekly', weekdays: [1, 4], time: '10:00', startsOn: '2027-01-01' };

  it('weekly on Monday and Thursday; monthly on the 31st uses the last day of a short month', () => {
    const v = cleanPlan(plan, CATS).value!;
    expect(planDays(v, '2027-01-01', '2027-01-14')).toEqual(['2027-01-04', '2027-01-07', '2027-01-11', '2027-01-14']);
    const m = cleanPlan({ ...plan, repeat: 'monthly', monthDay: 31 }, CATS).value!;
    expect(planDays(m, '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(planDays({ ...v, active: false }, '2027-01-01', '2027-01-14')).toEqual([]);
    expect(planDays({ ...v, endsOn: '2027-01-08' }, '2027-01-01', '2027-01-14')).toEqual(['2027-01-04', '2027-01-07']);
  });

  it('a plan is refused without its days, time, start, or with the end before the start', () => {
    expect(cleanPlan({ ...plan, weekdays: [] }, CATS).problems).toContain('Choose at least one day of the week');
    expect(cleanPlan({ ...plan, repeat: 'monthly', monthDay: 32 }, CATS).problems).toContain('Choose a day of the month (1-31)');
    expect(cleanPlan({ ...plan, time: '25:00' }, CATS).problems).toContain('Choose the publish time (HH:MM)');
    expect(cleanPlan({ ...plan, startsOn: '' }, CATS).problems).toContain('Choose the day it starts');
    expect(cleanPlan({ ...plan, endsOn: '2026-12-01' }, CATS).problems).toContain('It ends before it starts');
    expect(cleanPlan({ ...plan, copyLeadDays: 40 }, CATS).problems).toContain('The copy must be due 0 to 30 days before');
    expect(cleanPlan({ ...plan, repeat: 'daily' }, CATS).problems).toContain('Choose weekly or monthly');
  });

  it('it makes three weeks ahead, from where it stopped, never the past', () => {
    const shape = { ...cleanPlan(plan, CATS).value!, madeUntil: null as string | null };
    expect(planWindow(shape, '2027-01-10')).toEqual({ from: '2027-01-10', to: '2027-01-31' });
    expect(planWindow({ ...shape, madeUntil: '2027-01-20' }, '2027-01-10')).toEqual({ from: '2027-01-21', to: '2027-01-31' });
    expect(planWindow({ ...shape, madeUntil: '2027-01-31' }, '2027-01-10')).toBeNull();
    expect(planWindow({ ...shape, madeUntil: '2026-12-01' }, '2027-01-10')).toEqual({ from: '2027-01-10', to: '2027-01-31' });
    expect(planWindow({ ...shape, startsOn: '2027-03-01' }, '2027-01-10')).toBeNull();
  });

  it('each item it makes is due its copy and design the set days before, at the plan time', () => {
    const it = itemOfPlan({ ...cleanPlan({ ...plan, copyLeadDays: 3, designLeadDays: 2 }, CATS).value!, id: 'p1' }, '2027-01-11');
    expect(it.title).toBe('Weekly project post · 11 Jan');
    expect(it.publishAt.toISOString()).toBe('2027-01-11T03:00:00.000Z');
    expect(it.copyDueOn.toISOString().slice(0, 10)).toBe('2027-01-08');
    expect(it.designDueOn.toISOString().slice(0, 10)).toBe('2027-01-09');
    expect(it).toMatchObject({ planId: 'p1', planDay: '2027-01-11', status: 'draft', ownerId: 'w', approverId: 'b' });
  });

  it('an item made today is never due before today (it would be born late)', () => {
    const v = { ...cleanPlan({ ...plan, copyLeadDays: 3, designLeadDays: 2 }, CATS).value!, id: 'p1' };
    // made on 10 Jan for 11 Jan: 8 and 9 Jan are gone, so both are due today
    const soon = itemOfPlan(v, '2027-01-11', '2027-01-10');
    expect(soon.copyDueOn.toISOString().slice(0, 10)).toBe('2027-01-10');
    expect(soon.designDueOn.toISOString().slice(0, 10)).toBe('2027-01-10');
    // control: far enough ahead, the lead days stand as set
    const later = itemOfPlan(v, '2027-01-25', '2027-01-10');
    expect(later.copyDueOn.toISOString().slice(0, 10)).toBe('2027-01-22');
    expect(later.designDueOn.toISOString().slice(0, 10)).toBe('2027-01-23');
  });
});

describe('ranges', () => {
  it('this week (Monday to Sunday, Bangkok) unless the page says', () => {
    expect(weekStart('2027-01-07')).toBe('2027-01-04');
    expect(weekStart('2027-01-04')).toBe('2027-01-04');
    expect(weekStart('2027-01-10')).toBe('2027-01-04');
    const r = rangeOf(undefined, undefined, bkk('2027-01-07T12:00'));
    expect([r.from, r.to]).toEqual(['2027-01-04', '2027-01-10']);
    expect(rangeOf('2027-02-10', '2027-02-01')).toMatchObject({ from: '2027-02-01', to: '2027-02-10' });
  });
});

// ── owner, 2026-12-31: "make item as save even if you dont fill full data" ─────────────────────────

describe('a part-filled draft saves', () => {
  it('with only a title: no category yet, no day, nobody else on it', () => {
    const { value, problems } = cleanItem({ title: 'Idea for Songkran', ownerId: 'writer' }, CATS);
    expect(problems).toEqual([]);
    expect(value).toMatchObject({ title: 'Idea for Songkran', category: '', approach: 'organic', channels: [], publishAt: null, copyDueOn: null, designerId: null, approverId: null });
  });

  it('with no title but anything else typed, it is called "Untitled"', () => {
    for (const one of [{ copyText: 'Words first' }, { category: 'project' }, { publishAt: '2027-01-05T10:00' }, { budget: '500' }, { channels: ['tiktok'] }, { visualGuide: 'Blue sky' }]) {
      const { value, problems } = cleanItem({ ownerId: 'writer', ...one }, CATS);
      expect(problems).toEqual([]);
      expect(value!.title).toBe(UNTITLED);
    }
  });

  it('NEGATIVE: a form with nothing typed is refused, in words - the writer and the approach filled in for everyone do not count', () => {
    for (const empty of [{ ownerId: 'writer' }, { ownerId: 'writer', approach: 'organic', title: '   ', channels: [], copyText: ' ', budget: '' }]) {
      const { value, problems } = cleanItem(empty, CATS);
      expect(value).toBeNull();
      expect(problems).toEqual([NOTHING_TYPED]);
    }
  });

  it('NEGATIVE: what is typed must still be right, on a draft too', () => {
    expect(cleanItem({ title: 'x', ownerId: 'writer', category: 'nope' }, CATS).problems).toEqual(['Choose one of the categories']);
    expect(cleanItem({ title: 'x', ownerId: 'writer', copyDueOn: 'soon' }, CATS).problems).toEqual(['The copy due date is not a date']);
  });

  it('an edit may empty a field again: the rest of the item keeps what it had', () => {
    const cur = { title: 'Launch', category: 'project', ownerId: 'writer', copyText: 'Words', channels: ['facebook' as const] };
    const { value, problems } = cleanItem({ category: '' }, CATS, cur);
    expect(problems).toEqual([]);
    expect(value).toMatchObject({ title: 'Launch', category: '', copyText: 'Words', channels: ['facebook'] });
  });

  it('a phone that adds seconds to the publish time is fine; a time that is not one is still refused', () => {
    const at = '2027-01-05T03:00:00.000Z';
    expect(publishMoment('2027-01-05T10:00:00').at!.toISOString()).toBe(at);
    expect(publishMoment('2027-01-05T10:00:00.000').at!.toISOString()).toBe(at);
    expect(publishMoment('2027-01-05T10:00:61').problem).toBe('The publish time is not a date');
  });
});

describe('a part-filled draft is finished before it goes for approval', () => {
  const ready = { status: 'design_ready', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit' };
  it('NEGATIVE: "Untitled", or with no category, the approver is not sent it', () => {
    expect(decide('submit', item({ ...ready, title: UNTITLED }), who('writer'))).toEqual({ refused: 'Give it a title first' });
    expect(decide('submit', item({ ...ready, category: '' }), who('writer'))).toEqual({ refused: 'Choose a category first' });
    expect(available(item({ ...ready, title: UNTITLED }), who('writer'), 0).find((a) => a.action === 'submit')?.missing).toBe('Give it a title first');
  });
  it('control: the same item with its title and category goes', () => {
    expect(decide('submit', item(ready), who('writer'))).toEqual({ to: 'waiting_approval' });
  });
  it('a repeat plan still needs its title and its category: it makes items again and again', () => {
    const plan = { repeat: 'weekly', weekdays: [1], time: '10:00', startsOn: '2027-01-04', ownerId: 'writer' };
    expect(cleanPlan({ ...plan, category: 'project' }, CATS).problems).toEqual(['Give it a title']);
    expect(cleanPlan({ ...plan, title: 'Weekly spotlight' }, CATS).problems).toEqual(['Choose a category']);
    expect(cleanPlan({ ...plan }, CATS).problems).toEqual(['Give it a title', 'Choose a category']);
    expect(cleanPlan({ ...plan, title: 'Weekly spotlight', category: 'project' }, CATS).problems).toEqual([]);
  });
});
