import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { CHAT_ROLES } from '../../src/search-agent/search-agent.rules';

/**
 * The search agent reads, and only the person's Confirm writes (owner, 2026-12-30: "Find data + act,
 * with Confirm"). This holds the source to it, so a later change cannot quietly give the agent a way to
 * change something, read past a page's own rule, or make the browser call another endpoint.
 */

const ROOT = join(__dirname, '..', '..', '..');
const DIR = join(ROOT, 'api', 'src', 'search-agent');
const files = readdirSync(DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
const src = (f: string) => readFileSync(join(DIR, f), 'utf8');
const service = src('search-agent.service.ts');
const web = (p: string) => readFileSync(join(ROOT, 'web', 'src', p), 'utf8');

/** The pages' services the agent may call, and the one method of each. All of them read. */
const READS: Record<string, string[]> = {
  search: ['search'],
  agencies: ['relationship'],
  customers: ['get'],
  management: ['myTasks'],
  week: ['counts'],
};

/** `this.<name>.<member>` reached in a source: a method called, or a table of Prisma's. */
const callsIn = (s: string) => [...s.matchAll(/this\.(\w+)\.(\$?\w+)[.(]/g)].map((m) => `${m[1]}.${m[2]}`);

function offenders(s: string): string[] {
  return callsIn(s).filter((c) => {
    const [who, what] = c.split('.');
    if (who === 'logger' || who === 'config') return false;
    // the controller hands the request to the agent itself
    if (who === 'svc') return !['status', 'ask'].includes(what);
    if (who === 'prisma') return !['$queryRawUnsafe', '$executeRawUnsafe'].includes(what);
    return !(READS[who] ?? []).includes(what);
  });
}

describe('the agent reads through the pages\' services, and nothing else', () => {
  it('there is source to check, so this cannot pass on nothing', () => {
    expect(files.sort()).toEqual(['search-agent.controller.ts', 'search-agent.module.ts', 'search-agent.rules.ts', 'search-agent.service.ts']);
    expect(callsIn(service).length).toBeGreaterThan(5);
  });
  it('calls only the read methods named above', () => {
    expect(files.flatMap((f) => offenders(src(f)))).toEqual([]);
  });
  it('CONTROL - a call that writes, or a direct read of a business table, is caught', () => {
    expect(offenders('await this.management.create(user, dto);')).toEqual(['management.create']);
    expect(offenders('await this.prisma.customerLead.findMany({})')).toEqual(['prisma.customerLead']);
    expect(offenders('await this.agencies.relationship(user, id);')).toEqual([]);
  });
  it('its own SQL is the usage table, and no business table', () => {
    // the SQL: every template literal that reads or writes a table
    const sql = files.map(src).join('\n').match(/`[^`]*(SELECT|INSERT|UPDATE|DELETE)[^`]*`/g)?.join('\n') ?? '';
    expect(sql).toContain('"assistant_questions"');
    for (const t of ['bookings', 'customer_leads', 'agencies', 'employees', 'tasks', 'visit_plans', 'office_visits']) {
      expect(sql).not.toContain(`"${t}"`);
    }
    // the usage row keeps no question
    expect(service).toMatch(/VALUES \(gen_random_uuid\(\)::text,\$1,NOW\(\),NULL,/);
  });
  it('every lookup is made as the person: the caller is what each service is given', () => {
    expect(service).toContain('this.search.search(query, user)');
    expect(service).toContain('this.search.search(words, user)');
    expect(service).toContain('this.agencies.relationship(user, hit.id)');
    expect(service).toContain('this.customers.get(hit.id, user)');
    expect(service).toContain('this.management.myTasks(user)');
    expect(service).toContain('this.week.counts(user)');
  });
});

describe('who reaches it', () => {
  const ctl = src('search-agent.controller.ts');
  it('the chat is everyone in the company (owner, 2027-01-01), never an external agency account', () => {
    expect(ctl).toMatch(/@Post\('ask'\)\s*\n\s*@Roles\(\.\.\.CHAT_ROLES\)\s*\n\s*@UseGuards\(InternalOnlyGuard\)/);
    expect(CHAT_ROLES).not.toContain('agency_user');
    expect(ctl).not.toMatch(/agency_user/);
  });
  it('is off until switched on, and a switched-off chat does not exist', () => {
    expect(service).toMatch(/this\.config\.get\('SEARCH_AGENT_ENABLED'\) === 'true'/);
    expect(service).toMatch(/if \(!this\.enabled\(\)\) throw new NotFoundException\(\);/);
  });
});

describe('in the browser, Confirm calls the system\'s own endpoint, fixed by the kind of action', () => {
  const answer = web('components/search/AgentAnswer.tsx');
  const palette = web('components/CommandPalette.tsx');
  it('the only writes are Add task\'s own POST /tasks, with Add task\'s own fields', () => {
    expect([...answer.matchAll(/api\.(post|put|patch|delete)(?:<[^>]*>)?\(([^,)]+)/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["post '/tasks'"]);
    expect(answer).toContain("api.post<{ id?: string; title?: string }>('/tasks', taskBodyToSend(a.body))");
    expect([...palette.matchAll(/api\.(post|put|patch|delete)(?:<[^>]*>)?\(([^,)]+)/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["post '/search-agent/ask'"]);
  });
  it('Add information and Update a task are the system\'s own boxes, opened filled in', () => {
    expect(answer).toContain('<AddVisitDialog open agencyId={a.prefill.agencyId} defaultType={a.prefill.type} defaultNote={a.prefill.note}');
    expect(answer).toContain("<TaskQuickUpdate taskId={a.taskId} title={a.title} onChanged={() => onDone('confirmed', [{ kind: 'task', id: a.taskId, title: a.title }])} />");
  });
  it('the Confirm of a task is a press of its own button, and Cancel changes nothing', () => {
    expect(answer).toMatch(/onClick=\{\(\) => void confirmTask\(\)\}/);
    expect(answer).toMatch(/onClick=\{\(\) => onDone\('cancelled'\)\}/);
  });
});
