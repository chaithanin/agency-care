import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { table, type Row } from '../management/where';
import { SearchService } from '../../src/search/search.service';
import { SearchAgentService } from '../../src/search-agent/search-agent.service';
import {
  CHAT_ROLES, TOOLS, TOOL_NAMES, buildPrompt, chatAllowed, cleanReply, parsePlan, toolAllowed,
  type AgentPlan, type AgentReply,
} from '../../src/search-agent/search-agent.rules';
import type { RequestUser } from '../../src/common/current-user.decorator';

/**
 * The search box's agent (owner, 2026-12-30: "help you to find data in the system pages information or
 * make action for you on the system"; chose "Find data + act, with Confirm"; 2027-01-01: managers and
 * admins first).
 *
 * The three things it must never do, each with a NEGATIVE test and a CONTROL that breaks the agent on
 * purpose and shows the test notices:
 *   1. hand a seller another seller's customer or agency;
 *   2. change anything without the person's Confirm;
 *   3. run a tool the person's role lacks.
 *
 * The records are read through the REAL search box search over the small company of the seller-sight
 * test, so "nothing found" means the sight rule found nothing, not that a fake was told to say so.
 */

const generate = jest.fn();
jest.mock('../../src/assistant/gemini-call', () => ({ generate: (...a: unknown[]) => generate(...a) }));

const BOSS = { id: 'u-boss', role: 'manager', name: 'Boss' } as unknown as RequestUser;
const ME = { id: 'u-me', role: 'sales', employeeId: 'e-me', name: 'Me' } as unknown as RequestUser;
const READ_ONLY = { id: 'u-ro', role: 'read_only', name: 'Reader' } as unknown as RequestUser;

const day = new Date('2026-12-08T03:00:00Z');
const lead = (id: string, owner: string, name: string, phone: string): Row =>
  ({ id, ownerIds: [owner], closerIds: [], teamId: null, name, firstName: null, lastName: null, companyName: null, email: `${id}@x.th`, phone, mobile: null, primaryType: 'lead', agencyName: null, createdAt: day });
const agency = (id: string, owner: string, name: string, code: string): Row =>
  ({ id, name, code, status: 'active', updatedAt: day, assignments: [{ isActive: true, employeeId: owner }] });

/** Every write anybody tried, by table and method. The usage row is the one the agent may write. */
type Write = { where: string; sql?: string; params?: unknown[] };

function world(writes: Write[]) {
  const rows: Record<string, Row[]> = {
    employee: [
      { id: 'e-me', userId: 'u-me', name: 'Me', isActive: true, teamId: null, position: null, photoUrl: null },
      { id: 'e-other', userId: 'u-other', name: 'Other', isActive: true, teamId: null, position: null, photoUrl: null },
    ],
    team: [],
    customerLead: [
      lead('L-mine', 'e-me', 'Mine Customer', '0811111111'),
      lead('L-other', 'e-other', 'Other Customer', '0822222222'),
    ],
    agency: [agency('A-mine', 'e-me', 'Mine Realty', 'AM'), agency('A-other', 'e-other', 'Other Realty', 'AO')],
    booking: [], project: [], user: [],
  };
  const writing = /^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/;
  const db: Record<string, any> = {
    $queryRawUnsafe: async () => [{ sum: BigInt(0), n: BigInt(0) }],
    $executeRawUnsafe: async (sql: string, ...params: unknown[]) => { writes.push({ where: '$executeRawUnsafe', sql, params }); return 1; },
    $executeRaw: async () => { writes.push({ where: '$executeRaw' }); return 1; },
  };
  for (const [name, list] of Object.entries(rows)) {
    const t = table(list);
    db[name] = new Proxy({ ...t, findUnique: t.findFirst }, {
      get: (target: any, m: string) => (writing.test(m) ? async () => { writes.push({ where: `${name}.${m}` }); return {}; } : target[m]),
    });
  }
  return new Proxy(db, {
    get: (target, name: string) => target[name] ?? new Proxy({ ...table([]), findUnique: async () => null }, {
      get: (t: any, m: string) => (writing.test(m) ? async () => { writes.push({ where: `${name}.${m}` }); return {}; } : t[m]),
    }),
  }) as any;
}

/** A page's service, faked: every method it has is recorded, read or not. */
function service(reads: Record<string, (...a: any[]) => unknown>, calls: string[], name: string) {
  return new Proxy({}, {
    get: (_t, m: string) => {
      if (m === 'then') return undefined;
      return (...a: unknown[]) => { calls.push(`${name}.${m}`); return reads[m] ? reads[m](...a) : Promise.resolve({}); };
    },
  }) as any;
}

const RELATIONSHIP = {
  unitsSold: 3, salesValue: 12_500_000, lastSale: { date: '2026-12-01T00:00:00.000Z', project: 'Sea', unit: 'A-101' }, dealsWon: 3,
  openDeals: 2, customersBrought: 7, theyVisitedUs: 4, visitsWeMade: 5, callsWeMade: 9,
};
const MY_TASKS = [
  { id: 't1', title: 'Call Mine Realty about the promotion', status: 'pending', dueDate: '2026-12-30', overdueDays: 2, agencyName: 'Mine Realty', customerName: null },
  { id: 't2', title: 'Send the price list', status: 'in_progress', dueDate: null, overdueDays: 0, agencyName: null, customerName: null },
];

/** The whole agent, as the module builds it, over the company above. */
function agent(opts: { env?: Record<string, string>; asSearch?: (u: RequestUser) => RequestUser; Agent?: typeof SearchAgentService } = {}) {
  const writes: Write[] = [];
  const calls: string[] = [];
  const db = world(writes);
  const real = new SearchService(db);
  // `asSearch` breaks the agent on purpose (a CONTROL): it searches as somebody else
  const search = service({ search: (q: string, u: RequestUser) => real.search(q, opts.asSearch ? opts.asSearch(u) : u) }, calls, 'search');
  const agencies = service({ relationship: async () => RELATIONSHIP }, calls, 'agencies');
  const customers = service({
    // the customer page's own rule, in short: only the people looking after them
    get: async (id: string, u: RequestUser) => {
      if (u.role !== 'manager' && !(id === 'L-mine' && u.id === 'u-me')) throw new ForbiddenException();
      return { id, name: id === 'L-mine' ? 'Mine Customer' : 'Other Customer', ownerName: 'Me', agencyName: null, primaryType: 'lead', status: 'active', phone: '0811111111', hasWonDeal: false };
    },
  }, calls, 'customers');
  const management = service({ myTasks: async () => MY_TASKS }, calls, 'management');
  const week = service({ counts: async () => ({ conversation: 1, activity: 2, newCustomer: 3, deal: 4, task: 5 }) }, calls, 'week');
  const env: Record<string, string> = { SEARCH_AGENT_ENABLED: 'true', GEMINI_API_KEY: 'test-key', ...opts.env };
  const config = { get: (k: string) => env[k] } as any;
  const Agent = opts.Agent ?? SearchAgentService;
  const svc = new Agent(config, db, search, agencies, customers, management, week);
  return { svc, writes, calls, db };
}

const plan = (tool: AgentPlan['tool'], args: Record<string, string> = {}, reply: string | null = null): AgentPlan => ({ tool, args, reply });

/** Every name and number a reply shows, in one string: what a reader could learn from it. */
const shown = (r: AgentReply) => JSON.stringify([r.text, r.cards, r.action]);

beforeEach(() => generate.mockReset());

describe('reading the model\'s answer', () => {
  it('takes one of our tools, with only the arguments that tool has', () => {
    const p = parsePlan('{"tool":"agency_figures","args":{"agency":"Mine Realty","sql":"DROP TABLE"},"reply":"Here are the figures."}');
    expect(p).toEqual({ tool: 'agency_figures', args: { agency: 'Mine Realty' }, reply: 'Here are the figures.' });
    expect(parsePlan('```json\n{"tool":"my_week","args":{}}\n```')).toEqual({ tool: 'my_week', args: {}, reply: null });
  });
  it('NEGATIVE - a tool that is not on the list, or no JSON, is no plan at all', () => {
    expect(parsePlan('{"tool":"delete_customer","args":{"id":"L-other"}}')).toBeNull();
    expect(parsePlan('{"tool":"send_line","args":{}}')).toBeNull();
    expect(parsePlan('Sure! Here are the figures.')).toBeNull();
    expect(parsePlan('[1,2]')).toBeNull();
  });
  it('drops a date that is not a real day and a kind of report that does not exist', () => {
    expect(parsePlan('{"tool":"prepare_add_task","args":{"title":"Call","due":"2026-02-30","time":"25:00"}}')!.args).toEqual({ title: 'Call' });
    expect(parsePlan('{"tool":"prepare_add_information","args":{"type":"bulk_delete","note":"x"}}')!.args).toEqual({ note: 'x' });
  });
  it('NEGATIVE - a lead-in with a figure in it is never shown: the model does not write numbers', () => {
    expect(cleanReply('This agency sold 12 units.')).toBeNull();
    expect(cleanReply('Here is what I found.')).toBe('Here is what I found.');
    expect(cleanReply(`Hello ${String.fromCharCode(0x0e2a)}`)).toBeNull(); // Thai: the system speaks English
  });
  it('sends the model only the person\'s own words, never what the agent read from the system', () => {
    const p = buildPrompt('and its tasks?', [
      { role: 'user', text: 'figures of Mine Realty' },
      { role: 'agent', text: 'Mine Customer 0811111111 · Units sold 3' },
    ]);
    expect(p).toContain('figures of Mine Realty');
    expect(p).not.toContain('0811111111');
    expect(p).not.toContain('Units sold');
  });
});

describe('NEGATIVE 1 - a seller asking about another seller\'s customer or agency gets nothing', () => {
  it('the customer is not found, and the customer page is never even asked', async () => {
    const { svc, calls } = agent();
    const r = await svc.run(plan('customer_card', { customer: 'Other Customer' }), ME);
    expect(r.cards).toEqual([]);
    expect(shown(r)).not.toMatch(/Other Customer|0822222222/);
    expect(calls).not.toContain('customers.get');
  });
  it('nor by phone number, nor in a plain search', async () => {
    const { svc } = agent();
    expect((await svc.run(plan('customer_card', { customer: '0822222222' }), ME)).cards).toEqual([]);
    const r = await svc.run(plan('search_records', { query: 'Customer' }), ME);
    expect(r.cards.map((c) => (c as { title: string }).title)).toEqual(['Mine Customer']);
  });
  it('another seller\'s agency: no figures, and the agency page is never asked', async () => {
    const { svc, calls } = agent();
    const r = await svc.run(plan('agency_figures', { agency: 'Other Realty' }), ME);
    expect(r.cards).toEqual([]);
    expect(shown(r)).not.toContain('Other Realty');
    expect(calls).not.toContain('agencies.relationship');
  });
  it('nor can it be put on a task', async () => {
    const { svc } = agent();
    const r = await svc.run(plan('prepare_add_task', { title: 'Call them', agency: 'Other Realty' }), ME);
    expect(r.action).toBeNull();
    expect(shown(r)).not.toContain('A-other');
  });
  it('a refusal from the page itself says nothing about the record', async () => {
    // even if the search were too wide, the customer page's own refusal comes back as "not found"
    const { svc } = agent({ asSearch: () => BOSS });
    const r = await svc.run(plan('customer_card', { customer: 'Other Customer' }), ME);
    expect(r.cards).toEqual([]);
    expect(shown(r)).not.toMatch(/Other Customer|0822222222/);
  });
  it('their own is found, with the page\'s own figures', async () => {
    const { svc, calls } = agent();
    const r = await svc.run(plan('agency_figures', { agency: 'Mine Realty' }, 'Here are the figures.'), ME);
    expect(calls).toContain('agencies.relationship');
    const card = r.cards[0] as { title: string; rows: { label: string; value: unknown }[] };
    expect(card.title).toBe('Mine Realty');
    expect(card.rows.map((x) => [x.label, x.value])).toEqual([
      ['Units sold', 3], ['Sales value', 12_500_000], ['Last sale', '2026-12-01'], ['Open deals', 2],
      ['Customers brought', 7], ['They visited us', 4], ['We visited them', 5], ['Calls / texts we made', 9],
    ]);
    expect(r.source).toMatch(/agency's own page/);
  });
  it('a manager finds the other seller\'s customer', async () => {
    const { svc } = agent();
    const r = await svc.run(plan('customer_card', { customer: 'Other Customer' }), BOSS);
    expect((r.cards[0] as { title: string }).title).toBe('Other Customer');
  });
  it('CONTROL - an agent that searched as a manager would hand the seller the records, and these tests see it', async () => {
    const { svc, calls } = agent({ asSearch: () => BOSS });
    expect(shown(await svc.run(plan('search_records', { query: 'Other Customer' }), ME))).toContain('Other Customer');
    expect(shown(await svc.run(plan('agency_figures', { agency: 'Other Realty' }), ME))).toContain('Other Realty');
    await svc.run(plan('customer_card', { customer: 'Other Customer' }), ME);
    expect(calls).toContain('customers.get');
    expect(calls).toContain('agencies.relationship');
  });
});

/** Every tool, as a manager would have it run. */
const EVERY_TOOL: AgentPlan[] = [
  plan('find_pages', { query: 'Agency Report' }),
  plan('search_records', { query: 'Realty' }),
  plan('agency_figures', { agency: 'Mine Realty' }),
  plan('customer_card', { customer: 'Mine Customer' }),
  plan('my_week'),
  plan('my_tasks', { when: 'open' }),
  plan('prepare_add_task', { title: 'Call the agency', due: '2027-01-05', time: '10:00', agency: 'Mine Realty' }),
  plan('prepare_add_information', { type: 'call', agency: 'Mine Realty', note: 'Talked about the promotion' }),
  plan('prepare_update_task', { task: 'price list' }),
  plan('none'),
];

const READS = ['search.search', 'agencies.relationship', 'customers.get', 'management.myTasks', 'week.counts'];

describe('NEGATIVE 2 - nothing changes without the person\'s Confirm', () => {
  it('runs every tool and writes nothing, and calls nothing but the pages\' read methods', async () => {
    expect(EVERY_TOOL.map((p) => p.tool).sort()).toEqual([...TOOL_NAMES].sort());
    const { svc, writes, calls } = agent();
    for (const p of EVERY_TOOL) await svc.run(p, BOSS);
    expect(writes).toEqual([]);
    expect([...new Set(calls)].filter((c) => !READS.includes(c))).toEqual([]);
  });
  it('an action is a card: what will change, and nothing more', async () => {
    const { svc, writes } = agent();
    const r = await svc.run(plan('prepare_add_task', { title: 'Call the agency', due: '2027-01-05', time: '10:00', agency: 'Mine Realty' }), BOSS);
    expect(r.action).toEqual({
      kind: 'add_task',
      summary: [{ label: 'Task', value: 'Call the agency' }, { label: 'For', value: 'You' }, { label: 'Due', value: '2027-01-05 10:00' }, { label: 'Agency', value: 'Mine Realty' }],
      body: { title: 'Call the agency', priority: 'medium', visibility: 'managers', dueDate: '2027-01-05', dueTime: '10:00', agencyId: 'A-mine' },
      needs: null,
    });
    expect(writes).toEqual([]);
  });
  it('Add information is the usual form, filled in; a task update is the task\'s own Update box', async () => {
    const { svc } = agent();
    const info = await svc.run(plan('prepare_add_information', { type: 'call', agency: 'Mine Realty', note: 'Promotion' }), BOSS);
    expect(info.action).toMatchObject({ kind: 'add_information', prefill: { type: 'call', agencyId: 'A-mine', note: 'Promotion' } });
    const upd = await svc.run(plan('prepare_update_task', { task: 'price list' }), BOSS);
    expect(upd.action).toMatchObject({ kind: 'update_task', taskId: 't2', title: 'Send the price list' });
  });
  it('a whole question writes one row, its usage, and the question is not in it', async () => {
    generate.mockResolvedValue('{"tool":"prepare_add_task","args":{"title":"Call Somchai tomorrow"},"reply":"Please check this task."}');
    const { svc, writes } = agent();
    const r = await svc.ask(BOSS, 'add a task to call Somchai tomorrow');
    expect(r.action?.kind).toBe('add_task');
    expect(writes).toHaveLength(1);
    expect(writes[0].sql).toMatch(/INSERT INTO "assistant_questions"/);
    expect(JSON.stringify(writes[0].params)).not.toMatch(/Somchai/);
  });
  it('CONTROL - an agent that saved the task at once is caught by the same check', async () => {
    class SavesAtOnce extends SearchAgentService {
      async run(p: AgentPlan, u: RequestUser): Promise<AgentReply> {
        const r = await super.run(p, u);
        if (r.action?.kind === 'add_task') await (this as unknown as { prisma: any }).prisma.task.create({ data: r.action.body });
        return r;
      }
    }
    const { svc, writes } = agent({ Agent: SavesAtOnce });
    await svc.run(plan('prepare_add_task', { title: 'Call the agency' }), BOSS);
    expect(writes.map((w) => w.where)).toEqual(['task.create']);
  });
});

describe('NEGATIVE 3 - the agent cannot run a tool the role lacks', () => {
  it('every tool has its roles, and no external agency account has any', () => {
    for (const n of TOOL_NAMES) {
      expect(TOOLS[n].roles.length).toBeGreaterThan(0);
      expect(toolAllowed(n, 'agency_user')).toBe(false);
    }
    expect(toolAllowed('prepare_add_task', 'read_only')).toBe(false);
    expect(toolAllowed('delete_everything', 'super_admin')).toBe(false);
  });
  it('a read-only account is refused an action before anything is read', async () => {
    const { svc, calls } = agent();
    for (const tool of ['prepare_add_task', 'prepare_add_information', 'prepare_update_task'] as const) {
      const r = await svc.run(plan(tool, { title: 'Call', type: 'call', task: 'price' }), READ_ONLY);
      expect(r).toMatchObject({ refused: true, action: null, cards: [] });
    }
    expect(calls).toEqual([]);
  });
  it('the chat is everyone in the company (owner, 2027-01-01): an agency\'s own account is refused before the model is called', async () => {
    expect([...CHAT_ROLES].sort()).toEqual(['admin', 'closer', 'hr', 'manager', 'marketing', 'read_only', 'sales', 'staff', 'super_admin']);
    const AGENCY = { id: 'u-agency', role: 'agency_user', name: 'Agency login' } as unknown as RequestUser;
    expect(chatAllowed(AGENCY)).toBe(false);
    expect(chatAllowed(ME)).toBe(true);
    const { svc, writes } = agent();
    await expect(svc.ask(AGENCY, 'figures of Mine Realty')).rejects.toBeInstanceOf(ForbiddenException);
    expect(generate).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(svc.status(AGENCY)).toEqual({ chat: false });
    expect(svc.status(ME)).toEqual({ chat: true });
    expect(svc.status(BOSS)).toEqual({ chat: true });
  });
  it('a seller asking through the chat itself still gets only their own: another seller\'s customer is not found', async () => {
    const { svc, writes } = agent();
    generate.mockResolvedValueOnce(JSON.stringify({ tool: 'customer_card', args: { customer: 'Other Customer' }, reply: 'Here is the customer.' }));
    const r = await svc.ask(ME, 'Show me Other Customer');
    expect(r.cards).toEqual([]);
    expect(r.action).toBeNull();
    expect(shown(r)).not.toMatch(/0822222222/);
    // the only write is the usage row
    expect(writes.filter((w) => !String((w as { sql?: string }).sql ?? '').includes('assistant_questions'))).toEqual([]);
  });
  it('switched off, the chat does not exist and the box offers none', async () => {
    const { svc } = agent({ env: { SEARCH_AGENT_ENABLED: 'false' } });
    await expect(svc.ask(BOSS, 'figures of Mine Realty')).rejects.toBeInstanceOf(NotFoundException);
    expect(svc.status(BOSS)).toEqual({ chat: false });
    expect(generate).not.toHaveBeenCalled();
  });
  it('CONTROL - an agent that skipped the role check would prepare the action, and this test sees it', async () => {
    class NoGate extends SearchAgentService {
      async run(p: AgentPlan, u: RequestUser): Promise<AgentReply> { return super.run(p, { ...u, role: 'manager' } as RequestUser); }
    }
    const { svc } = agent({ Agent: NoGate });
    const r = await svc.run(plan('prepare_add_task', { title: 'Call' }), READ_ONLY);
    expect(r.refused).toBe(false);
    expect(r.action).not.toBeNull();
  });
});

describe('asking', () => {
  it('the model picks the tool; the figures come from the page, and a lead-in with a number is replaced', async () => {
    generate.mockResolvedValue('{"tool":"agency_figures","args":{"agency":"mine realty"},"reply":"Mine Realty sold 99 units."}');
    const { svc } = agent();
    const r = await svc.ask(BOSS, 'How many units did Mine Realty sell?');
    expect(r.via).toBe('ai');
    expect(r.text).toBe('Here is what I found.');
    expect(shown(r)).not.toContain('99');
    expect((r.cards[0] as { rows: { value: unknown }[] }).rows[0].value).toBe(3);
    // what the model was sent: the question, the tools and the page names - no record
    const sent = generate.mock.calls[0][0] as { system: string; prompt: string; json: boolean };
    expect(sent.json).toBe(true);
    expect(sent.system + sent.prompt).not.toMatch(/Other Customer|0822222222|12500000/);
  });
  it('a model that fails, or answers something else, still leaves the person with what their words match', async () => {
    generate.mockRejectedValue(new Error('relay 502'));
    const { svc } = agent();
    const r = await svc.ask(BOSS, 'Agency Report');
    expect(r.via).toBe('words');
    expect(r.cards[0]).toMatchObject({ kind: 'page', title: 'Agency Report', path: '/agencies?section=scores&scoreView=report' });
    generate.mockResolvedValue('I think you want the Agency Report page!');
    expect((await svc.ask(BOSS, 'Agency Report')).via).toBe('words');
  });
  it('my own week is Home\'s five counts, and says where they are', async () => {
    const { svc } = agent();
    const r = await svc.run(plan('my_week'), BOSS);
    expect((r.cards[0] as { rows: { label: string; value: number }[] }).rows.map((x) => [x.label, x.value]))
      .toEqual([['General Note', 1], ['Activity', 2], ['New Customer', 3], ['Deal', 4], ['Task', 5]]);
    expect(r.source).toMatch(/Home › Your Performance This Week/);
  });
  it('my overdue tasks are My Task Plan\'s, filtered', async () => {
    const { svc } = agent();
    const r = await svc.run(plan('my_tasks', { when: 'overdue' }), BOSS);
    expect(r.cards.map((c) => (c as { id: string }).id)).toEqual(['t1']);
  });
  it('a customer\'s task without a date and time says so before Confirm', async () => {
    const { svc } = agent();
    const r = await svc.run(plan('prepare_add_task', { title: 'Follow up', customer: 'Mine Customer' }), BOSS);
    expect(r.action).toMatchObject({ kind: 'add_task', body: { customerLeadId: 'L-mine', customerName: 'Mine Customer' } });
    expect((r.action as { needs: string | null }).needs).toMatch(/date and a time/);
  });
});
