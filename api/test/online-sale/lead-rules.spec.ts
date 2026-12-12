import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  DEFAULT_RULES, chooseSeller, cleanRules, detectGroup, nationalityGroup, onlyOneCalled, phoneGroup, plan, readRules, ruleName, scriptOf, shareChoice,
  type LeadRules, type Person,
} from '../../src/online-sale/lead-rules.rules';
import { OnlineLeadRulesService, firstWordsSql, loadSql } from '../../src/online-sale/lead-rules.service';
import { OnlineArrival } from '../../src/online-sale/online-arrival';
import { OnlineSaleService } from '../../src/online-sale/online-sale.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * The online-lead rules (2026-12-10): "Thai go to …", Russian-speaking to one person, other foreigners
 * shared equally across the online team, every lead saying how it was given. The people are settings;
 * Off is the default and changes nothing.
 */
const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const u = (id: string, role: string) => ({ id, role, activeRole: role }) as any;

describe('which language: the nationality recorded', () => {
  it('Thai, Russian-speaking (Russia, Ukraine, Belarus, Kazakhstan), any other, or none', () => {
    for (const n of ['Thai', 'Thailand', ' thai ', 'ไทย']) expect(nationalityGroup(n)).toBe('thai');
    for (const n of ['Russian', 'Russia', 'Russian Federation', 'Ukrainian', 'Ukraine', 'Belarus', 'Kazakhstan', 'kazakh', 'Россия']) expect(nationalityGroup(n)).toBe('russian');
    for (const n of ['United Kingdom', 'German', 'China', 'Singaporean']) expect(nationalityGroup(n)).toBe('foreign');
  });
  it('a box that names none, or names two, decides nothing', () => {
    for (const n of [null, '', '  ', '-', 'n/a', 'Unknown', 'Not specified', 'Foreigner', 'Other']) expect(nationalityGroup(n)).toBeNull();
    expect(nationalityGroup('Thai / Russian')).toBeNull();
  });
});

describe('which language: the phone', () => {
  it('+66, 0066, 66… and Thai national numbers are Thai', () => {
    expect(phoneGroup('+66 81 234 5678')).toEqual({ group: 'thai', why: 'Thai phone number (+66)' });
    expect(phoneGroup('0066812345678')?.group).toBe('thai');
    expect(phoneGroup('66812345678')?.group).toBe('thai');
    expect(phoneGroup('081-234-5678')).toEqual({ group: 'thai', why: 'Thai phone number' });
    expect(phoneGroup('02 123 4567')?.group).toBe('thai'); // a Bangkok fixed line
  });
  it('+7, +375 and +380 are Russian-speaking, written with the + or at their full length without it', () => {
    expect(phoneGroup('+7 916 123-45-67')).toEqual({ group: 'russian', why: 'Phone +7' });
    expect(phoneGroup('+375 29 123 45 67')).toEqual({ group: 'russian', why: 'Phone +375' });
    expect(phoneGroup('+380501234567')).toEqual({ group: 'russian', why: 'Phone +380' });
    expect(phoneGroup('79161234567')?.group).toBe('russian');
    expect(phoneGroup('380501234567')?.group).toBe('russian');
  });
  it('another country code is another foreigner; a number that does not say its country says nothing', () => {
    expect(phoneGroup('+44 7700 900123')).toEqual({ group: 'foreign', why: 'Foreign phone number' });
    expect(phoneGroup('+1 415 555 0100')?.group).toBe('foreign');
    for (const p of [null, '', '-', '+7', '12345', '7135551234', '0612345', 'call me', '+66 81 ext 2']) expect(phoneGroup(p)).toBeNull();
  });
});

describe('which language: the script of what they wrote', () => {
  it('Thai letters, Cyrillic letters, another script, or no letters at all', () => {
    expect(scriptOf('สวัสดีครับ สนใจคอนโด')).toBe('thai');
    expect(scriptOf('Здравствуйте, интересует квартира')).toBe('cyrillic');
    expect(scriptOf('Hello, price please?')).toBe('other');
    expect(scriptOf('你好')).toBe('other');
    expect(scriptOf('👍 123 ฿5,000,000')).toBeNull(); // the baht sign and digits are not Thai writing
    expect(scriptOf('Hi, I am Иван')).toBe('cyrillic'); // a word of Cyrillic among English says more than the English
  });
});

describe('which language: the strongest evidence first', () => {
  it('the nationality wins over everything else', () => {
    expect(detectGroup({ nationality: 'Russia', phones: ['+66812345678'], words: ['สวัสดี'] })).toEqual({ group: 'russian', why: 'Nationality: Russia' });
    expect(detectGroup({ nationality: 'Thai', phones: ['+79161234567'] })).toEqual({ group: 'thai', why: 'Nationality: Thai' });
  });
  it('what they wrote comes before the phone: a Russian in Pattaya with a +66 number', () => {
    expect(detectGroup({ phones: ['+66812345678'], words: ['Hello', 'Добрый день, сколько стоит?'] })).toEqual({ group: 'russian', why: 'Wrote in Cyrillic' });
    expect(detectGroup({ phones: ['+79161234567'], words: ['สนใจครับ'] })).toEqual({ group: 'thai', why: 'Wrote in Thai' });
  });
  it('then the name, then the phone; a Thai number is read last of the phones', () => {
    expect(detectGroup({ name: 'Иван Петров', phones: ['+66812345678'] })).toEqual({ group: 'russian', why: 'Name written in Cyrillic' });
    expect(detectGroup({ name: 'สมชาย', phones: [] })).toEqual({ group: 'thai', why: 'Name written in Thai' });
    expect(detectGroup({ name: 'Ivan', phones: ['0812345678', '+79161234567'] })).toEqual({ group: 'russian', why: 'Phone +7' });
    expect(detectGroup({ name: 'Somchai', phones: ['0812345678'] })).toEqual({ group: 'thai', why: 'Thai phone number' });
    expect(detectGroup({ phones: ['+447700900123'], words: ['Hi'] })).toEqual({ group: 'foreign', why: 'Foreign phone number' });
  });
  it('writing in another language, with nothing else: another foreigner; nothing at all: not known', () => {
    expect(detectGroup({ name: 'John', words: ['Hello, is the 2-bedroom still free?'] })).toEqual({ group: 'foreign', why: 'Wrote in another language' });
    expect(detectGroup({ name: 'Facebook contact 1234', phones: [null], words: ['👍'] })).toEqual({ group: 'unknown', why: 'Nothing recorded says which language' });
    expect(detectGroup({})).toEqual({ group: 'unknown', why: 'Nothing recorded says which language' });
  });
});

// ─── whom it goes to ──────────────────────────────────────────────────────────────────────────

const P = (id: string, name: string): Person => ({ id, name });
const people = new Map([P('e-os', 'Osman'), P('e-ki', 'Kaew'), P('e-ni', 'Nicky'), P('e-ph', 'Phak')].map((p) => [p.id, p]));
const rules = (x: Partial<LeadRules> = {}): LeadRules => ({ ...DEFAULT_RULES, mode: 'auto', team: ['e-ki', 'e-ni', 'e-ph'], ...x, targets: { ...DEFAULT_RULES.targets, ...(x.targets ?? {}) } });

describe('the fair share', () => {
  it('to whoever has the fewest leads of the last 30 days; a tie by name, then by id', () => {
    const team = [P('e-ni', 'Nicky'), P('e-ki', 'Kaew'), P('e-ph', 'Phak')];
    expect(shareChoice(team, new Map([['e-ki', 5], ['e-ni', 2], ['e-ph', 3]]))?.id).toBe('e-ni');
    expect(shareChoice(team, new Map())?.id).toBe('e-ki'); // all at 0: Kaew comes first in the alphabet
    expect(shareChoice([P('b', 'Same'), P('a', 'same')], new Map())?.id).toBe('a');
    expect(shareChoice([], new Map())).toBeNull();
  });
  it('a batch is spread one by one, the same way every time', () => {
    const leads = Array.from({ length: 7 }, (_, i) => ({ id: `l${i}`, evidence: { phones: ['+447700900123'] } }));
    const once = plan(leads, rules(), people, new Map([['e-ph', 1]]));
    expect(once.map((p) => p.employeeId)).toEqual(['e-ki', 'e-ni', 'e-ki', 'e-ni', 'e-ph', 'e-ki', 'e-ni']);
    expect(plan(leads, rules(), people, new Map([['e-ph', 1]]))).toEqual(once);
  });
});

describe('the group\'s own person, or the team', () => {
  it('Russian-speaking to its person; Thai without a person is shared, as are other foreigners and the unknown', () => {
    const r = rules({ targets: { russian: 'e-os' } as never });
    expect(chooseSeller('russian', r, people, new Map())).toEqual({ group: 'russian', employeeId: 'e-os', shared: false, note: null });
    expect(chooseSeller('thai', r, people, new Map())).toMatchObject({ employeeId: 'e-ki', shared: true, note: null });
    expect(chooseSeller('foreign', r, people, new Map([['e-ki', 1]]))).toMatchObject({ employeeId: 'e-ni', shared: true });
    expect(chooseSeller('unknown', r, people, new Map([['e-ki', 1], ['e-ni', 1]]))).toMatchObject({ employeeId: 'e-ph', shared: true });
  });
  it('a person who cannot be given leads now (left, no login) is not given any: the lead is shared and says why', () => {
    const r = rules({ targets: { thai: 'e-gone' } as never });
    expect(chooseSeller('thai', r, people, new Map())).toEqual({ group: 'thai', employeeId: 'e-ki', shared: true, note: 'The person set for Thai leads cannot be given leads now' });
  });
  it('nobody to share with: no person, and it says so', () => {
    expect(chooseSeller('foreign', rules({ team: ['e-gone'] }), people, new Map())).toEqual({ group: 'foreign', employeeId: null, shared: true, note: 'Nobody in the online team can be given leads' });
  });
  it('the mark the customer keeps names the rule', () => {
    expect(ruleName({ group: 'russian', shared: false })).toBe('Russian-speaking');
    expect(ruleName({ group: 'foreign', shared: true })).toBe('Other foreigners, shared across the online team');
  });
});

describe('the settings', () => {
  it('nothing saved, or something not understood, reads as Off with nobody in it', () => {
    expect(readRules(null)).toEqual(DEFAULT_RULES);
    expect(readRules({ mode: 'always', team: 'x', targets: { thai: 5 } })).toEqual(DEFAULT_RULES);
    expect(readRules({ mode: 'propose', team: ['a', 'a', '', 7], targets: { russian: 'e-os' } })).toEqual({ ...DEFAULT_RULES, mode: 'propose', team: ['a'], targets: { ...DEFAULT_RULES.targets, russian: 'e-os' } });
  });
  it('only people who may be given leads, and a team whenever something is shared', () => {
    const ok = new Set(['e-os', 'e-ki']);
    expect(cleanRules({ mode: 'sometimes' }, ok)).toEqual({ error: expect.stringMatching(/Off, Propose only or Automatic/) });
    expect(cleanRules({ mode: 'auto', team: ['e-ki', 'e-gone'] }, ok)).toEqual({ error: expect.stringMatching(/cannot be given leads now/) });
    expect(cleanRules({ mode: 'auto', team: ['e-ki'], targets: { russian: 'e-gone' } }, ok)).toEqual({ error: expect.stringMatching(/Russian-speaking leads cannot be given leads now/) });
    expect(cleanRules({ mode: 'auto', team: [] }, ok)).toEqual({ error: expect.stringMatching(/at least one person/) });
    expect(cleanRules({ mode: 'off', team: [] }, ok)).toEqual({ rules: DEFAULT_RULES });
    expect(cleanRules({ mode: 'auto', team: ['e-ki'], targets: { russian: 'e-os' } }, ok)).toEqual({ rules: { mode: 'auto', team: ['e-ki'], targets: { ...DEFAULT_RULES.targets, russian: 'e-os' } } });
  });
  it('the person shown for Russian-speaking before a save: the ONE who is called that, never a guess between two', () => {
    expect(onlyOneCalled([P('1', 'Osman Khan'), P('2', 'Kaew')], 'Osman')).toBe('1');
    expect(onlyOneCalled([{ ...P('1', 'O. Khan'), nickname: 'osman' }], 'Osman')).toBe('1');
    expect(onlyOneCalled([P('1', 'Osman A'), P('2', 'Osman B')], 'Osman')).toBeNull();
    expect(onlyOneCalled([P('1', 'Kaew')], 'Osman')).toBeNull();
    // and only as a suggestion: no person is written into the code's defaults
    expect(DEFAULT_RULES).toEqual({ mode: 'off', team: [], targets: { thai: null, russian: null, foreign: null, unknown: null } });
  });
});

// ─── the reads ────────────────────────────────────────────────────────────────────────────────

describe('the reads, one statement each', () => {
  it('the first three things each customer wrote: WhatsApp, the Unified Inbox, the lead form, and respond.io while shown', () => {
    const { sql, params } = firstWordsSql(['a', 'b'], true);
    expect(params).toEqual([['a', 'b']]);
    for (const t of ['"wa_messages"', '"inbox_messages"', `r."kind" = 'meta_lead'`, '"respondio_messages"']) expect(sql).toContain(t);
    expect(sql).toContain(`w."direction" = 'in'`);
    expect(sql).toContain(`m."traffic" = 'incoming'`);
    expect(sql).toContain('x.n <= 3');
    expect(firstWordsSql(['a'], false).sql).not.toContain('respondio');
  });
  it('the load: online leads each person holds now that arrived since a day', () => {
    const since = new Date('2026-11-10T00:00:00Z');
    const { sql, params } = loadSql(['e-ki'], since);
    expect(sql).toContain(`l."lead_type" = 'online'`);
    expect(sql).toContain('unnest(l."owner_ids")');
    expect(params).toEqual([['e-ki'], since]);
  });
});

// ─── the service ──────────────────────────────────────────────────────────────────────────────

const EMPLOYEES = [
  { id: 'e-os', name: 'Osman', nickname: null, position: 'sales', userId: 'u-os' },
  { id: 'e-ki', name: 'Kaew', nickname: null, position: 'online_sale', userId: 'u-ki' },
  { id: 'e-ni', name: 'Nicky', nickname: null, position: 'sales', userId: 'u-ni' },
];

function world(seed: { stored?: unknown; leads?: any[]; words?: { lead_id: string; text: string }[]; load?: { employee_id: string; n: number }[] } = {}) {
  const leads = (seed.leads ?? []).map((l) => ({ ownerIds: [], ownerName: null, status: 'active', nationality: null, phone: null, mobile: null, createdAt: new Date('2026-12-10T02:00:00Z'), originalCreatedAt: null, responseDueAt: new Date('2026-12-10T03:00:00Z'), ...l }));
  let stored = seed.stored === undefined ? null : { value: seed.stored, updated_at: new Date('2026-12-09T00:00:00Z'), updated_by_id: 'u-mgr' };
  const reads = { leads: 0 };
  const prisma: any = {
    migrationsDone: true,
    $queryRawUnsafe: jest.fn(async (sql: string, ...values: unknown[]) => {
      if (sql.includes('FROM "app_settings"')) return stored ? [stored] : [];
      if (sql.includes('INSERT INTO "app_settings"')) { stored = { value: JSON.parse(values[1] as string), updated_at: new Date('2026-12-10T05:00:00Z'), updated_by_id: values[2] as string }; return [{ updated_at: stored.updated_at }]; }
      if (sql.includes('"wa_messages"')) return seed.words ?? [];
      // what each person holds now: the seed, plus whatever the rules gave so far in this test
      if (sql.includes('unnest(l."owner_ids")')) {
        const n = new Map((seed.load ?? []).map((r) => [r.employee_id, r.n]));
        for (const l of leads) for (const o of l.ownerIds) if ((values[0] as string[]).includes(o)) n.set(o, (n.get(o) ?? 0) + 1);
        return [...n].map(([employee_id, c]) => ({ employee_id, n: c }));
      }
      throw new Error(`not in this fake: ${sql.slice(0, 60)}`);
    }),
    employee: {
      findMany: jest.fn(async ({ where }: any) => (where?.id?.in ? EMPLOYEES.filter((e) => where.id.in.includes(e.id)) : EMPLOYEES)),
    },
    user: { findUnique: async () => ({ name: 'Mali Manager' }) },
    customerLead: {
      // the service asks the database for online leads still without a seller, not closed (and new, on arrival)
      findMany: jest.fn(async ({ where }: any) => {
        reads.leads++;
        return leads.filter((l) => where.id.in.includes(l.id) && !l.ownerIds.length && !l.ownerName && l.status !== 'closed'
          && (!where.responseDueAt || l.responseDueAt));
      }),
    },
  };
  const handed: { user: unknown; leads: string[]; seller: string; by: string; rules: (string | null)[] }[] = [];
  const online = {
    viewer: async (user: any) => ({ employeeId: null, name: user.id === 'u-mgr' ? 'Mali Manager' : 'Ont Online' }),
    handOver: jest.fn(async (user: unknown, ls: { id: string }[], seller: { id: string }, how: { by: string; ruleOf?: (id: string) => { name: string } | null }) => {
      handed.push({ user, leads: ls.map((l) => l.id), seller: seller.id, by: how.by, rules: ls.map((l) => how.ruleOf?.(l.id)?.name ?? null) });
      for (const l of ls) Object.assign(leads.find((x) => x.id === l.id), { ownerIds: [seller.id] });
      return { assigned: ls.length, told: true };
    }),
  } as unknown as OnlineSaleService;
  const logs: unknown[][] = [];
  const audit = { log: (...a: unknown[]) => { logs.push(a); } } as any;
  const arrival = new OnlineArrival();
  const svc = new OnlineLeadRulesService(prisma, online, audit, arrival);
  svc.onModuleInit();
  return { svc, prisma, leads, handed, logs, arrival, reads, online };
}

const AUTO = { mode: 'auto', team: ['e-ki', 'e-ni'], targets: { russian: 'e-os' } };

describe('on arrival', () => {
  it('with the rules Off (the default, nothing saved) nothing is read and nobody is given anything', async () => {
    const w = world({ leads: [{ id: 'l1', name: 'Ivan', phone: '+79161234567' }] });
    await w.arrival.arrived(['l1']);
    expect(w.reads.leads).toBe(0);
    expect(w.handed).toEqual([]);
    const off = world({ stored: { ...AUTO, mode: 'propose' }, leads: [{ id: 'l1', name: 'Ivan', phone: '+79161234567' }] });
    await off.arrival.arrived(['l1']);
    expect(off.handed).toEqual([]);
  });

  it('Automatic: each new lead to its group\'s person or shared, through Assign\'s path, with the rule\'s mark and nobody\'s name', async () => {
    const w = world({
      stored: AUTO,
      leads: [
        { id: 'ru', name: 'Ivan', phone: '+79161234567' },
        { id: 'uk', name: 'John', phone: '+447700900123' },
        { id: 'th', name: 'Somchai', phone: '0812345678' },
        { id: 'taken', name: 'Has one', phone: '+447700900124', ownerIds: ['e-ni'] },
        { id: 'old', name: 'History', phone: '+447700900125', responseDueAt: null },
      ],
      load: [{ employee_id: 'e-ki', n: 3 }],
    });
    await w.arrival.arrived(['ru', 'uk', 'th', 'taken', 'old']);
    // Kaew holds 3 already and Nicky 1 (the lead she has): both shared leads go to Nicky; the lead that
    // came with a seller and the one read back from history (no 1-hour target) are not touched
    expect(w.handed).toEqual([
      { user: null, leads: ['ru'], seller: 'e-os', by: 'Given by the online rules', rules: ['Russian-speaking'] },
      { user: null, leads: ['th', 'uk'], seller: 'e-ni', by: 'Given by the online rules', rules: ['Thai, shared across the online team', 'Other foreigners, shared across the online team'] },
    ]);
    expect(w.leads.find((l) => l.id === 'taken').ownerIds).toEqual(['e-ni']);
    expect(w.leads.find((l) => l.id === 'old').ownerIds).toEqual([]);
  });

  it('the hook never throws into the intake, and runs one call after another', async () => {
    const w = world({ stored: AUTO, leads: [{ id: 'a', name: 'A', phone: '+447700900123' }, { id: 'b', name: 'B', phone: '+447700900124' }] });
    // two leads arriving together are counted one after the other: they do not both go to the same person
    await Promise.all([w.arrival.arrived(['a']), w.arrival.arrived(['b'])]);
    expect(w.handed.map((h) => h.seller)).toEqual(['e-ki', 'e-ni']);
    w.prisma.customerLead.findMany.mockRejectedValueOnce(new Error('down'));
    await expect(w.arrival.arrived(['x'])).resolves.toBeUndefined();
    const lone = new OnlineArrival();
    await expect(lone.arrived(['x'])).resolves.toBeUndefined(); // nobody handles it: nothing happens
  });
});

describe('the managers\' page', () => {
  it('before the first save: Off, the team pre-filled with who may be given leads, and the one Osman suggested', async () => {
    const w = world();
    const r = await w.svc.rulesFor(u('u-mgr', 'manager'));
    expect(r).toMatchObject({ saved: false, version: 'default', canEdit: true, suggested: ['team', 'russian'] });
    expect(r.rules).toEqual({ mode: 'off', team: ['e-os', 'e-ki', 'e-ni'], targets: { thai: null, russian: 'e-os', foreign: null, unknown: null } });
  });

  it('only a manager saves, against the version they saw; History says what changed in words', async () => {
    const w = world();
    await expect(w.svc.save(u('u-ont', 'sales'), { mode: 'auto', team: ['e-ki'], version: 'default' })).rejects.toThrow(ForbiddenException);
    await expect(w.svc.save(u('u-mgr', 'manager'), { mode: 'auto', team: ['e-ki'], version: 'stale' })).rejects.toThrow(ConflictException);
    await expect(w.svc.save(u('u-mgr', 'manager'), { mode: 'auto', team: ['e-gone'], version: 'default' })).rejects.toThrow(BadRequestException);
    const saved = await w.svc.save(u('u-mgr', 'manager'), { mode: 'auto', team: ['e-ki', 'e-ni'], targets: { russian: 'e-os' }, version: 'default' });
    expect(saved.version).toBe('2026-12-10T05:00:00.000Z');
    expect(w.logs[0].slice(0, 4)).toEqual(['u-mgr', 'update', 'online_lead_rules', 'online_lead_rules']);
    expect(w.logs[0][4]).toMatchObject({ after: { name: 'Online lead rules', mode: 'auto', team: 'Kaew, Nicky', russian: 'Osman', thai: 'shared across the team' }, teamSize: 2 });
    // the new rules are read at once, not after the cache runs out
    expect((await w.svc.stored()).rules.mode).toBe('auto');
  });
});

describe('applying a proposal', () => {
  const MGR = u('u-mgr', 'manager');
  const version = '2026-12-09T00:00:00.000Z';

  it('only managers, only with the rules on, only against the rules the proposal was made with', async () => {
    const w = world({ stored: AUTO, leads: [{ id: 'l1', name: 'Ivan', phone: '+79161234567' }] });
    await expect(w.svc.apply(u('u-ont', 'sales'), { version, rows: [] })).rejects.toThrow(ForbiddenException);
    await expect(w.svc.apply(MGR, { version: 'old', rows: [{ leadId: 'l1', employeeId: 'e-os' }] })).rejects.toThrow(ConflictException);
    const off = world({ stored: { ...AUTO, mode: 'off' } });
    await expect(off.svc.apply(MGR, { version, rows: [{ leadId: 'l1', employeeId: 'e-os' }] })).rejects.toThrow(/rules are off/);
  });

  it('what the rules would still do is given, in the manager\'s name; the rest is left and counted', async () => {
    const w = world({
      stored: AUTO,
      leads: [
        { id: 'ru', name: 'Ivan', phone: '+79161234567' },
        { id: 'uk', name: 'John', phone: '+447700900123' },
        { id: 'wrong', name: 'Olga', phone: '+79161234500' },
        { id: 'since', name: 'Taken since', phone: '+447700900124', ownerIds: ['e-os'] },
      ],
    });
    const r = await w.svc.apply(MGR, { version, rows: [
      { leadId: 'ru', employeeId: 'e-os' }, { leadId: 'uk', employeeId: 'e-ni' }, { leadId: 'wrong', employeeId: 'e-ki' }, { leadId: 'since', employeeId: 'e-ki' },
    ] });
    expect(r).toMatchObject({ assigned: 2, changed: 1, taken: 1 });
    expect(w.handed).toEqual(expect.arrayContaining([
      { user: MGR, leads: ['ru'], seller: 'e-os', by: 'Given by the online rules, applied by Mali Manager', rules: ['Russian-speaking'] },
      { user: MGR, leads: ['uk'], seller: 'e-ni', by: 'Given by the online rules, applied by Mali Manager', rules: ['Other foreigners, shared across the online team'] },
    ]));
  });
});

describe('the mark reaches the customer\'s history', () => {
  it('the customer\'s own update writes the rule beside "A → B" in the assign entry', async () => {
    const logs: unknown[][] = [];
    const lead = { id: 'c1', name: 'Ivan', ownerIds: [] as string[], closerIds: [] as string[], status: 'active' };
    const prisma = {
      customerLead: {
        findUnique: async () => ({ ...lead }),
        update: async ({ data }: any) => ({ ...lead, ...data }),
      },
      employee: { findMany: async () => [{ id: 'e-os', name: 'Osman', userId: 'u-os' }], findFirst: async () => null },
      booking: { updateMany: async () => ({ count: 0 }) },
    };
    const svc = new CustomerLeadService(prisma as never, {} as never, { log: (...a: unknown[]) => logs.push(a) } as never, {} as never, { emit: () => {} } as never, undefined);
    await svc.update('c1', { ownerIds: ['e-os'] }, undefined, { rule: 'Russian-speaking', reason: 'Phone +7' });
    expect(logs.find((l) => l[1] === 'assign')).toEqual([undefined, 'assign', 'customer_lead', 'c1', { sales: '— → Osman', rule: 'Russian-speaking', ruleReason: 'Phone +7' }]);
    logs.length = 0;
    await svc.update('c1', { ownerIds: ['e-os'] }, u('u-mgr', 'manager'));
    expect(logs.find((l) => l[1] === 'assign')).toEqual(['u-mgr', 'assign', 'customer_lead', 'c1', { sales: '— → Osman' }]);
  });
});

describe('every intake calls the one hook, after the customer and their words are saved', () => {
  it('Meta Lead Ads, WhatsApp, Facebook and Instagram messages, the Zoho sync and the respond.io sync', () => {
    const leads = SRC('integrations', 'meta', 'meta-leads.service.ts');
    expect(leads).toMatch(/await this\.finish\(lead\.id, base, d\.outcome, row\.id, d\.candidates\);\s*\/\/[^\n]*\n\s*void this\.arrival\?\.arrived\(\[row\.id\]\);/);
    const wa = SRC('integrations', 'meta', 'meta-whatsapp.service.ts');
    expect(wa).toMatch(/await this\.inbox\?\.whatsapp\([^\n]*\n[^\n]*\n\s*if \(created\) void this\.arrival\?\.arrived\(\[customerLeadId\]\);/);
    const dm = SRC('integrations', 'meta', 'meta-messaging.service.ts');
    expect(dm.indexOf('void this.arrival?.arrived([made])')).toBeGreaterThan(dm.indexOf('await this.inbox!.record('));
    expect(SRC('integrations', 'zoho', 'zoho-sync.service.ts')).toContain('void this.arrival?.arrived([made]);');
    const rio = SRC('respondio', 'respondio-sync.service.ts');
    // after the transaction that made them is committed, not inside it
    expect(rio).toMatch(/out\.created \+= did\.created;[\s\S]{0,200}if \(did\.made\.length\) void this\.arrival\?\.arrived\(did\.made\);/);
    for (const m of [['integrations', 'meta', 'meta.module.ts'], ['integrations', 'zoho', 'zoho.module.ts'], ['respondio', 'respondio.module.ts'], ['online-sale', 'online-sale.module.ts']]) {
      expect(SRC(...m)).toContain('OnlineArrivalModule');
    }
  });
  it('no new scheduled job: the rules run only when an intake calls', () => {
    expect(SRC('online-sale', 'lead-rules.service.ts')).not.toMatch(/@Cron|@Interval|setInterval/);
    expect(SRC('online-sale', 'online-arrival.ts')).not.toMatch(/@Cron|@Interval|setInterval/);
  });
});
