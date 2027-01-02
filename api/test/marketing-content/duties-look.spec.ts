import { readFileSync } from 'fs';
import { join } from 'path';
import { dutiesOf, type DutyItem } from '../../src/marketing-content/marketing-content.rules';
import { windowOf } from '../../src/marketing-content/marketing-team.rules';
import { DUTY_STAGES, NO_TYPE, calendarDays, calendarWeeks, dayLoad, filterDuties, filterOn, planOfDay, stageOfDuty } from '../../../web/src/pages/marketing/dutiesLook';
import { NO_PROJECT, OUR_PROJECTS, projectKey, projectMatches, projectOptions } from '../../../web/src/pages/marketing/contentProjects';
import { PROJECTS } from '../../src/marketing-content/marketing-monthly-plan';
import { addedBy, addedView, nextOf, peopleOf, type AddedItem } from '../../../web/src/pages/marketing/addedWork';
import type { Duty } from '../../../web/src/pages/marketing/contentPlanner';

/**
 * My duties (owner, 2027-01-02, a phone screenshot of Content Planner → My duties): "Please add in
 * view this month. Also add option to view this as calendar view. Also add search filter per stage of
 * work, or by type of work, or by any keywords, so if we search we can find it"; then, on the week's bars: "if I click on it, it shows me what is the
 * plan for this day and what is on my duty. Smart view. Every category needs a different colour"; "add
 * projects filter or all projects - very important"; and beside the time buttons: "Tasks I added to
 * teams ... see all, or filter by their names or creative type".
 */
const plannerPage = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing', 'ContentPlannerPage.tsx'), 'utf8');
const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'marketing', 'ContentDuties.tsx'), 'utf8');

const duty = (o: Partial<Duty> & { itemId: string }): Duty => ({
  title: o.itemId, status: 'draft', kind: 'write_copy', label: 'Write the copy', due: null, overdue: false, today: false, ...o,
});
const names: Record<string, string> = { post: 'Post', video: 'Video' };
const typeName = (c: string) => names[c] ?? c;

describe('the duties a search and filters keep', () => {
  const list = [
    duty({ itemId: 'a', title: 'New year sea view', status: 'draft', section: 'post', project: 'The Panora Pattaya' }),
    duty({ itemId: 'b', title: 'Pool villa tour', status: 'copy_ready', kind: 'design', label: 'Make the design', section: 'video' }),
    duty({ itemId: 'c', title: 'Price list', status: 'waiting_approval', kind: 'approve', label: 'Approve it' }),
    duty({ itemId: 'd', title: 'Launch banner', status: 'approved', kind: 'publish', label: 'Publish it', section: 'post', project: 'the  panora pattaya ' }),
  ];
  const ids = (f: { q?: string; stage?: string; type?: string; project?: string }) => filterDuties(list, { q: '', stage: '', type: '', project: '', ...f }, typeName).map((d) => d.itemId);

  it('the stages are the four open ones of the Reports boxes, each status in one', () => {
    expect(DUTY_STAGES.map((s) => s.label)).toEqual(['Creative brief', 'Pending creative', 'For approval', 'Ready & approved']);
    expect(list.map(stageOfDuty)).toEqual(['brief', 'creative', 'approval', 'ready']);
    expect(stageOfDuty({ status: 'changes_asked' })).toBe('creative');
    expect(stageOfDuty({ status: 'design_ready' })).toBe('approval');
  });

  it('no filter keeps them all; each filter narrows', () => {
    expect(ids({})).toEqual(['a', 'b', 'c', 'd']);
    expect(ids({ stage: 'approval' })).toEqual(['c']);
    expect(ids({ type: 'post' })).toEqual(['a', 'd']);
    expect(ids({ type: NO_TYPE })).toEqual(['c']);
    expect(ids({ type: 'post', stage: 'ready' })).toEqual(['d']);
    // a project however it was typed is one project; No project; a search finds it too
    expect(ids({ project: 'the panora pattaya' })).toEqual(['a', 'd']);
    expect(ids({ project: NO_PROJECT })).toEqual(['b', 'c']);
    expect(ids({ q: 'panora' })).toEqual(['a', 'd']);
  });

  it('a search finds any words of the title, the step, the type or the stage, in any order', () => {
    expect(ids({ q: 'sea NEW' })).toEqual(['a']);
    expect(ids({ q: 'design' })).toEqual(['b']);
    expect(ids({ q: 'video' })).toEqual(['b']);
    expect(ids({ q: 'for approval' })).toEqual(['c']);
    expect(ids({ q: 'banner sea' })).toEqual([]);
    expect(filterOn({ q: ' ', stage: '', type: '', project: '' })).toBe(0);
    expect(filterOn({ q: 'x', stage: 'brief', type: 'post', project: 'the panora' })).toBe(4);
  });
});

describe('the calendar', () => {
  it('this month runs Monday to Sunday, with empty squares outside it', () => {
    const w = calendarWeeks('2027-01-01', '2027-01-31'); // 1 January 2027 is a Friday
    expect(w).toHaveLength(5);
    expect(w[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(w[4]).toEqual(['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28', '2027-01-29', '2027-01-30', '2027-01-31']);
    expect(w.flat().filter(Boolean)).toHaveLength(31);
  });

  it('this week is one row', () => {
    const wk = windowOf('week', Date.parse('2027-01-02T05:00:00Z'));
    expect(calendarWeeks(wk.from, wk.to)).toEqual([['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']]);
  });

  it('each duty is on its day; late from before and no due day are kept apart, none lost', () => {
    const list = [
      duty({ itemId: 'late-old', due: '2026-12-31', overdue: true }),
      duty({ itemId: 'late-in', due: '2027-01-01', overdue: true }),
      duty({ itemId: 'next', due: '2027-01-05' }),
      duty({ itemId: 'next2', due: '2027-01-05', kind: 'design' }),
      duty({ itemId: 'nodate' }),
    ];
    const c = calendarDays(list, '2027-01-01', '2027-01-31');
    expect(c.byDay.get('2027-01-01')!.map((d) => d.itemId)).toEqual(['late-in']);
    expect(c.byDay.get('2027-01-05')!.map((d) => d.itemId)).toEqual(['next', 'next2']);
    expect(c.before.map((d) => d.itemId)).toEqual(['late-old']);
    expect(c.undated.map((d) => d.itemId)).toEqual(['nodate']);
  });
});

describe('each duty carries its type of work', () => {
  const item: DutyItem = {
    id: 'i1', title: 'Sea view', status: 'draft', ownerId: 'w', designerId: null, approverId: null,
    publishAt: null, copyDueOn: new Date('2027-01-05T00:00:00Z'), designDueOn: null, section: 'video',
  };
  it('when the item has one; none said, nothing is sent', () => {
    expect(dutiesOf('w', [item], '2027-01-02')[0]).toMatchObject({ itemId: 'i1', section: 'video' });
    expect(dutiesOf('w', [{ ...item, section: null }], '2027-01-02')[0]).not.toHaveProperty('section');
  });
});

describe('the My duties page', () => {
  it('says This month, and offers a list or a calendar', () => {
    expect(page).toContain("plan: 'This month'");
    expect(page).not.toContain("'This plan'");
    expect(page).toContain('<ToggleButton value="calendar"><CalendarMonthRoundedIcon sx={{ fontSize: 18, mr: 0.5 }} />Calendar</ToggleButton>');
    // a calendar of one day says nothing: Today shows this month's calendar
    expect(page).toContain("const shownWin: TimeWindow = mode === 'duties' && look === 'calendar' && win === 'today' ? 'plan' : win;");
  });

  it('has a search (the bar\'s on a phone) and the stage and type filters, on the list and the calendar', () => {
    expect(page).toContain('{hasBar && <InPageBar search><Box sx={{ flex: 1, minWidth: 0 }}>{search}</Box></InPageBar>}');
    expect(page).toContain('label="Stage of work"');
    expect(page).toContain('label="Type of work"');
    expect(page).toContain('<DutyCalendar list={list} undated={undated}');
    expect(page).toContain('Showing {list.length + undated.length} of {t.count}');
  });
});

describe('the Project filter', () => {
  it('one project however it was typed, A to Z, with how many', () => {
    expect(projectKey('  The  Panora ')).toBe('the panora');
    expect(projectOptions(['The Panora', 'the panora ', 'Arcadia', null, ''])).toEqual([
      { key: 'arcadia', name: 'Arcadia', n: 1 }, { key: 'the panora', name: 'The Panora', n: 2 },
    ]);
    expect(projectMatches('The Panora', '')).toBe(true);
    expect(projectMatches(' the PANORA', 'the panora')).toBe(true);
    expect(projectMatches(null, NO_PROJECT)).toBe(true);
    expect(projectMatches('Arcadia', NO_PROJECT)).toBe(false);
  });

  // owner, 2027-01-02: "Please fix not all projects showing up now. You already know all our projects
  // names please insert them to there"
  it('lists every one of the company\'s projects, with 0 when no work has it', () => {
    const o = projectOptions(['Love it', 'love it', 'the cloud'], OUR_PROJECTS);
    expect(o).toHaveLength(OUR_PROJECTS.length + 1);
    for (const name of OUR_PROJECTS) expect(o.map((x) => x.name)).toContain(name);
    expect(o.find((x) => x.key === 'the cloud')).toEqual({ key: 'the cloud', name: 'The Cloud', n: 1 });
    expect(o.find((x) => x.key === 'marina golden bay')).toEqual({ key: 'marina golden bay', name: 'Marina Golden Bay', n: 0 });
    expect(o.find((x) => x.key === 'love it')).toEqual({ key: 'love it', name: 'Love it', n: 2 });
    expect(o.map((x) => x.name)).toEqual([...o.map((x) => x.name)].sort((a, b) => a.localeCompare(b)));
    expect(projectOptions([], OUR_PROJECTS).every((x) => x.n === 0)).toBe(true);
  });

  it('names the same projects as the standard plan\'s Story cards', () => {
    expect([...OUR_PROJECTS]).toEqual([...PROJECTS]);
  });

  it('is on My duties and on the Board and Calendar filters, with All projects', () => {
    expect(page).toContain("projectOptions(t ? [...t.list, ...t.undated].map((d) => d.project) : [], OUR_PROJECTS)");
    expect(page).toContain('projects.push(...projectOptions(added.map((it) => it.project), OUR_PROJECTS));');
    expect(plannerPage).toContain(".map((it) => it.project), OUR_PROJECTS);");
    expect(page).toContain('<MenuItem value="">All projects</MenuItem>');
    expect(plannerPage).toContain('<MenuItem value="">All projects</MenuItem>');
    expect(plannerPage).toContain('if (!projectMatches(it.project, project)) return false;');
    expect(plannerPage).toContain('const filtersOn = countActive(category, channel, personId, status, project);');
  });

  it('each duty carries its project and category from the API', () => {
    const it: DutyItem = { id: 'i', title: 'T', status: 'draft', ownerId: 'w', designerId: null, approverId: null, publishAt: null, copyDueOn: null, designDueOn: null, category: 'brand', project: ' The Panora ' };
    expect(dutiesOf('w', [it], '2027-01-02')[0]).toMatchObject({ category: 'brand', project: 'The Panora' });
  });
});

describe('a day pressed', () => {
  it('each day counts everything due on it, late too, in its categories, the biggest first', () => {
    const list = [
      duty({ itemId: 'a', due: '2026-12-31', overdue: true, category: 'brand' }),
      duty({ itemId: 'b', due: '2026-12-31', overdue: true, category: 'brand', kind: 'design' }),
      duty({ itemId: 'c', due: '2026-12-31', category: 'promo' }),
      duty({ itemId: 'd', due: '2027-01-02', minutes: 90 }),
    ];
    const [thu, sat] = dayLoad(list, ['2026-12-31', '2027-01-02']);
    expect(thu).toMatchObject({ count: 3, late: 2, parts: [{ category: 'brand', n: 2 }, { category: 'promo', n: 1 }] });
    expect(sat).toMatchObject({ count: 1, late: 0, minutes: 90, parts: [{ category: '', n: 1 }] });
  });

  it('the plan of the day: what goes out, earliest first, theirs marked; cancelled is not in it; then the repeat plans', () => {
    const item = (id: string, o: Partial<{ publishDay: string; publishTime: string | null; status: string; owner: { id: string } }>) =>
      ({ id, title: id, status: 'approved', publishDay: '2027-01-02', publishTime: null as string | null, category: 'brand', owner: { id: 'other' }, designer: null, approver: null, tagged: [], ...o });
    const p = planOfDay([
      item('late-time', { publishTime: '18:00' }), item('early', { publishTime: '09:00', owner: { id: 'nina' } }), item('no-time', {}),
      item('gone', { status: 'cancelled' }), item('other-day', { publishDay: '2027-01-03' }),
    ], [{ day: '2027-01-02', time: '12:00', planId: 'p1' }, { day: '2027-01-05', time: '12:00', planId: 'p2' }], '2027-01-02', 'nina');
    expect(p.out.map((x) => `${x.item.id}:${x.mine}`)).toEqual(['early:true', 'late-time:false', 'no-time:false']);
    expect(p.planned.map((x) => x.planId)).toEqual(['p1']);
  });

  it("the week's days are buttons that show the day, its duties and its plan; every line in its category's colour", () => {
    // the week's seven fixed boxes became a strip that slides (2027-01-02, duties-strip.spec.ts)
    expect(page).toContain('<DayStrip load={stripDays} out={stripOut} today={w.today} picked={picked} onPick={setPicked} cats={cats}');
    expect(page).toContain("{w.kind === 'week' && picked ? dayView(picked, dayDuties(picked), () => setPicked(null), 'Whole week')");
    expect(page).toContain('The plan for this day · {out.length + planned.length}');
    expect(page).toContain("borderLeftColor: look?.color ?? (d.overdue ? 'error.main' : d.today ? 'primary.main' : 'divider'),");
    expect(page).toContain('renderDay={(day, duties) => dayView(day, duties)}');
    expect(plannerPage).toContain('onPlan={openPlan} who={who} setWho={setWho} />');
  });
});

describe('Tasks I added to teams', () => {
  const p = (id: string, name = id) => ({ id, name, photoUrl: null });
  const base: AddedItem = {
    id: 'x', title: 'Sea view', status: 'draft', category: 'brand', project: null, section: 'post', publishDay: '2027-01-08', copyDueOn: '2027-01-03', designDueOn: '2027-01-05',
    publishedAt: null, owner: p('thom', 'Thom'), designer: p('pook', 'Pook'), approver: p('boss', 'Boss'), createdBy: p('nina', 'Nina'), tagged: [],
    late: { copy: false, design: false, publish: false },
  };
  const mk = (id: string, o: Partial<AddedItem>): AddedItem => ({ ...base, id, title: id, ...o });

  it('are the pieces they made that somebody else writes or designs; not cancelled ones, not their own', () => {
    const items = [mk('a', {}), mk('own', { owner: p('nina'), designer: null }), mk('theirs', { createdBy: p('boss') }), mk('gone', { status: 'cancelled' })];
    expect(addedBy(items, 'nina').map((i) => i.id)).toEqual(['a']);
  });

  it('say what each waits for now, from whom, by when', () => {
    expect(nextOf(mk('a', {}))).toMatchObject({ step: 'Copy', who: { id: 'thom' }, due: '2027-01-03', done: false });
    expect(nextOf(mk('a', { status: 'copy_ready' }))).toMatchObject({ step: 'Design', who: { id: 'pook' }, due: '2027-01-05' });
    expect(nextOf(mk('a', { status: 'waiting_approval' }))).toMatchObject({ step: 'Approval', who: { id: 'boss' }, due: '2027-01-08' });
    expect(nextOf(mk('a', { status: 'approved', late: { copy: false, design: false, publish: true } }))).toMatchObject({ step: 'Publish', late: true });
    expect(nextOf(mk('a', { status: 'published', publishedAt: '2027-01-01T18:30:00Z' }))).toMatchObject({ step: 'Went out', due: '2027-01-02', done: true });
  });

  it('the people they went to, the most first', () => {
    const items = [mk('a', {}), mk('b', { designer: null }), mk('c', { owner: p('pook', 'Pook'), designer: p('pook', 'Pook') })];
    expect(peopleOf(items, 'nina').map((x) => `${x.person.id}:${x.n}`)).toEqual(['pook:2', 'thom:2']);
  });

  it('late first, then next steps in the time, what went out last; filtered by person, stage, type or words', () => {
    const items = [
      mk('late', { late: { copy: true, design: false, publish: false }, copyDueOn: '2026-12-30' }),
      mk('week', { status: 'copy_ready', designDueOn: '2027-01-02' }),
      mk('later', { copyDueOn: '2027-02-01' }),
      mk('video', { section: 'video', owner: p('pook', 'Pook'), designer: null, copyDueOn: '2027-01-01' }),
      mk('out', { status: 'published', publishedAt: '2027-01-01T03:00:00Z' }),
    ];
    const w = { kind: 'week', from: '2026-12-28', to: '2027-01-03' };
    const f = { q: '', person: '', stage: '', type: '', project: '' };
    const v = addedView(items, w, f, (c) => c);
    expect(v.late.map((r) => r.it.id)).toEqual(['late']);
    expect(v.inside.map((r) => r.it.id)).toEqual(['video', 'week']);
    expect(v.out.map((r) => r.it.id)).toEqual(['out']);
    expect(v.count).toBe(3);
    expect(addedView(items, w, { ...f, person: 'pook' }, (c) => c).inside.map((r) => r.it.id)).toEqual(['video', 'week']);
    expect(addedView(items, w, { ...f, person: 'thom' }, (c) => c).inside.map((r) => r.it.id)).toEqual(['week']);
    expect(addedView(items, w, { ...f, type: 'video' }, (c) => c).count).toBe(1);
    expect(addedView(items, w, { ...f, stage: 'creative' }, (c) => c).inside.map((r) => r.it.id)).toEqual(['week']);
    expect(addedView(items, w, { ...f, q: 'thom design' }, (c) => c).inside.map((r) => r.it.id)).toEqual(['week']);
  });

  it("the page has the button beside the time, the people with faces, and each task's next step", () => {
    expect(page).toContain("<AssignmentIndRoundedIcon sx={{ fontSize: 18, mr: 0.5 }} />{mine ? 'Tasks I added to teams' : 'Tasks they added'}");
    expect(page).toContain('<Chip label={`Everyone · ${added.length}`}');
    expect(page).toContain('label={<StaffName name={`${p.name} · ${n}`} userId={p.id} photoUrl={p.photoUrl} size={20} variant="caption" />}');
    expect(page).toContain("`Next: ${next.step}${next.who ? ` · ${next.who.name}` : ''}");
  });
});
