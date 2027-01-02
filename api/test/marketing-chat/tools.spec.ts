import {
  CONTENT_KEYS, FILL_KEYS, MARKETING_CHAT_ROLES, TOOL_NAMES, argsFor, buildPrompt, chatAllowed, cleanPage, fillFrom, itemBody, moment,
  parsePlan, planBody, postRefusal, socialPlatforms, systemPrompt, taskBody, weekdaysOf, withinLocks, type PlannerChoices,
} from '../../src/marketing-chat/marketing-chat.rules';
import { CONTENT_ROLES } from '../../src/marketing-content/marketing-content.rules';
import type { StaffEntry } from '../../src/common/staff-search';

/**
 * What the Marketing chat turns the AI's answer into (owner, 2027-01-02): fields for the open item
 * (a new one too), items, repeat plans, tasks and repeating tasks, each checked by the page's own rules
 * before the person sees a Confirm, and posting only for an approved item.
 */

const choices: PlannerChoices = {
  categories: [{ code: 'project', name: 'Project' }, { code: 'offer', name: 'Promotion / Offer' }, { code: 'event', name: 'Event' }],
  people: [{ id: 'u-nina', name: 'Nina Writer' }, { id: 'u-dan', name: 'Dan Designer' }, { id: 'u-boss', name: 'Boss Approver' }, { id: 'u-nan', name: 'Nanthida S' }],
};
const staff = [
  { employeeId: 'e-nina', userId: 'u-nina', name: 'Nina Writer', nickname: 'Nina', code: 'M1', position: null, photoUrl: null, isActive: true },
  { employeeId: 'e-dan', userId: 'u-dan', name: 'Dan Designer', nickname: 'Dan', code: 'M2', position: null, photoUrl: null, isActive: true },
  { employeeId: 'e-old', userId: 'u-old', name: 'Old Leaver', nickname: null, code: 'M3', position: null, photoUrl: null, isActive: false },
] as unknown as StaffEntry[];

describe('who may chat', () => {
  it('the Content Planner\'s people: marketing, managers, admins', () => {
    expect(MARKETING_CHAT_ROLES).toBe(CONTENT_ROLES);
    for (const role of ['marketing', 'manager', 'admin', 'super_admin']) expect(chatAllowed({ role })).toBe(true);
    for (const role of ['sales', 'closer', 'staff', 'read_only', 'agency_user', 'hr']) expect(chatAllowed({ role })).toBe(false);
  });
});

describe('the AI\'s answer', () => {
  it('is one known tool with only that tool\'s arguments, each clipped', () => {
    const p = parsePlan('```json\n{"tool":"fill_page","args":{"title":"New pool villas","evil":"x","copyText":"' + 'a'.repeat(6000) + '"},"reply":"Here you go."}\n```');
    expect(p?.tool).toBe('fill_page');
    expect(p?.args).not.toHaveProperty('evil');
    expect(String(p?.args.copyText).length).toBe(5000);
    expect(p?.reply).toBe('Here you go.');
  });

  it('an unknown tool, or not JSON, is nothing', () => {
    expect(parsePlan('{"tool":"delete_everything","args":{}}')).toBeNull();
    expect(parsePlan('I think you want a caption')).toBeNull();
  });

  it('a lead-in with a figure in it is dropped (figures come from the pages)', () => {
    expect(parsePlan('{"tool":"figures","args":{"topic":"ads"},"reply":"You spent 50,000 baht."}')?.reply).toBeNull();
  });

  it('ideas stay a list of at most six', () => {
    const p = parsePlan(JSON.stringify({ tool: 'ideas', args: { kind: 'captions', items: ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'] } }));
    expect(p?.args.items).toEqual(['a1', 'b2', 'c3', 'd4', 'e5', 'f6']);
  });

  it('every tool has a description in the prompt', () => {
    const sys = systemPrompt('2027-01-02', choices);
    for (const t of TOOL_NAMES) expect(sys).toContain(`- ${t}:`);
    expect(sys).toContain('project = Project');
  });
});

describe('fill the open page: the item window\'s own fields', () => {
  it('maps the words to the right fields, choices by code or name', () => {
    const f = fillFrom(argsFor('fill_page', {
      title: 'Songkran offer', section: 'Post', category: 'promotion', approach: 'boosted', channels: 'FB, Instagram and LINE', project: 'Marina',
      publishAt: '2027-04-10 18:30', copyDueOn: '2027-04-05', designDueOn: '2027-04-07', owner: 'Nina', designer: 'dan designer', approver: 'Boss',
      copyText: 'Splash into savings!', hashtags: 'songkran, #Pattaya', visualGuide: 'Water, bright', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit',
    }), choices);
    expect(f.problems).toEqual([]);
    expect(f.fields).toEqual({
      title: 'Songkran offer', section: 'post', category: 'offer', approach: 'paid', channels: ['facebook', 'instagram', 'line'], project: 'Marina',
      publishAt: '2027-04-10T18:30', copyDueOn: '2027-04-05', designDueOn: '2027-04-07', ownerId: 'u-nina', designerId: 'u-dan', approverId: 'u-boss',
      copyText: 'Splash into savings!', hashtags: '#songkran #Pattaya', visualGuide: 'Water, bright', canvaUrl: 'https://www.canva.com/design/DAGabc123/edit',
    });
    // every key it fills is one the item window has
    for (const k of Object.keys(f.fields)) expect(FILL_KEYS).toContain(k);
    expect(f.shown.find((r) => r.label === 'Category')?.value).toBe('Promotion / Offer');
    expect(f.shown.find((r) => r.label === 'Writer')?.value).toBe('Nina Writer');
  });

  it('says in words what it could not match, and never invents a person', () => {
    const f = fillFrom(argsFor('fill_page', { category: 'weather', owner: 'Somchai', designer: 'N', publishAt: '2027-02-30 10:00', canvaUrl: 'https://evil.example/x' }), choices);
    expect(f.fields).toEqual({});
    expect(f.problems.join(' | ')).toMatch(/Category: "weather" is not one of/);
    expect(f.problems.join(' | ')).toMatch(/Nobody on the marketing team is called "Somchai"/);
    expect(f.problems.join(' | ')).toMatch(/More than one person is called "N"/);
    expect(f.problems.join(' | ')).toMatch(/Goes out: .* not a day and time/);
    expect(f.problems.join(' | ')).toMatch(/That is not a Canva link/);
  });

  it('a day alone goes out at 10:00', () => {
    expect(moment('2027-01-05').value).toBe('2027-01-05T10:00');
  });

  it('waits for approval: copy and design stay; published: nothing changes', () => {
    const f = fillFrom(argsFor('fill_page', { title: 'T', copyText: 'C', hashtags: '#h', canvaUrl: 'https://www.canva.com/design/DAGabc123/view' }), choices);
    const waiting = withinLocks(f, 'waiting_approval');
    expect(Object.keys(waiting.fields)).toEqual(['title']);
    for (const k of CONTENT_KEYS) expect(waiting.fields).not.toHaveProperty(k);
    expect(waiting.problems.join(' ')).toMatch(/stay as they are while the item waits for approval/);
    expect(withinLocks(f, 'published').fields).toEqual({});
    expect(withinLocks(f, 'draft')).toBe(f);
    expect(withinLocks(f, null)).toBe(f); // a new item, not saved yet
  });
});

describe('prepare a new item', () => {
  it('the body POST /marketing-content/items takes, the person writing it unless said', () => {
    const r = itemBody(fillFrom(argsFor('make_item', { title: 'Marina reel', section: 'video', channels: 'TikTok' }), choices), 'u-me', ['project', 'offer', 'event']);
    expect(r.problems).toEqual([]);
    expect(r.body).toMatchObject({ title: 'Marina reel', section: 'video', channels: ['tiktok'], approach: 'organic', ownerId: 'u-me' });
  });

  it('checked by the planner\'s own rules first', () => {
    expect(itemBody(fillFrom({}, choices), 'u-me', []).problems).toEqual(['Say at least its title']);
    const same = itemBody(fillFrom(argsFor('make_item', { title: 'X', owner: 'Nina', approver: 'Nina' }), choices), 'u-me', []);
    expect(same.body).toBeNull();
    expect(same.problems.join(' ')).toMatch(/approver cannot be the person who writes it/);
  });
});

describe('prepare a repeat plan', () => {
  it('weekly on named days, checked by the planner\'s plan rules', () => {
    const r = planBody(argsFor('make_plan', { title: 'Weekly project story', category: 'project', repeat: 'weekly', weekdays: 'Mon, Thu', time: '9:30', startsOn: '2027-01-04' }), choices, 'u-me', '2027-01-02');
    expect(r.problems).toEqual([]);
    expect(r.body).toMatchObject({ title: 'Weekly project story', repeat: 'weekly', weekdays: [1, 4], time: '09:30', startsOn: '2027-01-04', ownerId: 'u-me', copyLeadDays: 3, designLeadDays: 2 });
    expect(r.summary.find((x) => x.label === 'Repeats')?.value).toBe('Every Mon, Thu at 09:30');
  });

  it('monthly on a day; starts today when not said', () => {
    const r = planBody(argsFor('make_plan', { title: 'Monthly offer', category: 'offer', repeat: 'every month', monthDay: '1' }), choices, 'u-me', '2027-01-02');
    expect(r.body).toMatchObject({ repeat: 'monthly', monthDay: 1, startsOn: '2027-01-02', time: '10:00' });
  });

  it('a plan without its days says so', () => {
    const r = planBody(argsFor('make_plan', { title: 'P', category: 'project', repeat: 'weekly' }), choices, 'u-me', '2027-01-02');
    expect(r.body).toBeNull();
    expect(r.problems).toContain('Choose at least one day of the week');
  });

  it('weekday words', () => {
    expect(weekdaysOf('weekdays')).toEqual([1, 2, 3, 4, 5]);
    expect(weekdaysOf('sat and sunday')).toEqual([0, 6]);
  });
});

describe('prepare a task or a repeating task', () => {
  it('one task for a colleague, by name, the body Add task sends', () => {
    const r = taskBody(argsFor('make_task', { title: 'Brief the designer', assignee: 'Dan', due: '2027-01-05', time: '14:00' }), staff, '2027-01-02');
    expect(r.problems).toEqual([]);
    expect(r.body).toEqual({ title: 'Brief the designer', priority: 'medium', visibility: 'managers', dueDate: '2027-01-05', dueTime: '14:00', assignedToId: 'e-dan' });
    expect(r.repeats).toBe(1);
  });

  it('a repeating task: daily or weekly until a day, counted before Confirm', () => {
    const r = taskBody(argsFor('make_task', { title: 'Check comments', repeat: 'weekly', due: '2027-01-04', until: '2027-01-25' }), staff, '2027-01-02');
    expect(r.body).toMatchObject({ isRecurring: true, recurringFreq: 'weekly', recurringUntil: '2027-01-25', dueDate: '2027-01-04' });
    expect(r.body).not.toHaveProperty('assignedToId'); // the person asking
    expect(r.repeats).toBe(4);
    expect(taskBody(argsFor('make_task', { title: 'x', repeat: 'daily' }), staff, '2027-01-02').problems).toContain('Say until when it repeats');
  });

  it('nobody, or more than one, or a leaver: said in words', () => {
    expect(taskBody(argsFor('make_task', { title: 'x', assignee: 'Old Leaver' }), staff, '2027-01-02').problems[0]).toMatch(/Nobody on the staff list/);
    expect(taskBody(argsFor('make_task', { title: 'x', assignee: 'n' }), staff, '2027-01-02').problems[0]).toMatch(/More than one person/);
  });
});

describe('posting is kept to approved items', () => {
  const boss = { role: 'super_admin' };
  it('refused for every status but Approved, in words', () => {
    for (const status of ['draft', 'copy_ready', 'design_ready', 'waiting_approval', 'changes_asked', 'cancelled']) {
      expect(postRefusal({ title: 'T', status }, boss)).toMatch(/is not approved yet/);
    }
    expect(postRefusal({ title: 'T', status: 'published' }, boss)).toMatch(/already published/);
    expect(postRefusal({ title: 'T', status: 'approved' }, boss)).toBeNull();
  });

  it('and only for someone the Social Center is open to (the system administrator, for now)', () => {
    for (const role of ['marketing', 'manager', 'admin']) expect(postRefusal({ title: 'T', status: 'approved' }, { role })).toMatch(/only the system administrator/);
  });

  it('the Social Center posts to Facebook and Instagram only', () => {
    expect(socialPlatforms(['tiktok', 'instagram', 'facebook', 'line'])).toEqual(['facebook', 'instagram']);
    expect(socialPlatforms(['tiktok'])).toEqual([]);
  });
});

describe('what the AI reads', () => {
  it('the page and the open item\'s own fields only: no people ids, nothing it was not given', () => {
    const page = cleanPage({ path: '/marketing/content', item: { id: null, status: 'draft', form: { title: 'Villa tour', ownerId: 'u-nina', channels: ['tiktok'], phone: '0812345678', customer: 'Somchai' } } });
    expect(page.item?.form).toEqual({ title: 'Villa tour', ownerId: 'u-nina', channels: ['tiktok'] });
    const prompt = buildPrompt('fill it', [{ role: 'agent', text: 'Spent 99' }, { role: 'user', text: 'earlier' }], page);
    expect(prompt).toContain('Page: Content Planner.');
    expect(prompt).toContain('a NEW item, not saved yet');
    expect(prompt).toContain('Title: Villa tour');
    expect(prompt).not.toContain('u-nina');
    expect(prompt).not.toContain('Spent 99'); // only the person's own lines
    expect(prompt).toContain('- earlier');
  });

  it('a path that is not a path, and an id that is not an id, are dropped', () => {
    const page = cleanPage({ path: 'javascript:x', item: { id: '../../etc', status: 'weird' } });
    expect(page.path).toBe('/');
    expect(page.item).toEqual({ id: null, status: null, form: {} });
  });
});
