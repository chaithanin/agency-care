import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CallingService } from '../../src/calling/calling.service';
import { foldCallGroups, personOf, UNKNOWN_PERSON, type DbGroup } from '../../src/calling/call-stats.rules';
import {
  ANY_MISSED, byPerson, fmtTalk, groupsFor, minutesOf, statusMatches, totalsOf, type CallGroup,
} from '../../../web/src/utils/callStats';

/**
 * Call Log figures and statistics (owner, 2026-11-19): "make the figures clickable" and "show call
 * statistics - who calls the most, how many calls, how many minutes".
 *
 * The page lists the newest 5,000 calls and its figures used to be counted from that list - with no
 * date range they meant "since 28 September" while the table held 24,000+. The figures and the
 * ranking now fold the server's per-person x direction x status groups, which count EVERY call in
 * the range under the same scoping as the list.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8');
const g = (deviceName: string | null, employeeId: string | null, direction: string, status: string, n: number, sec: number | null = null): DbGroup =>
  ({ deviceName, employeeId, direction, status, _count: { _all: n }, _sum: { durationSec: sec } });
const NAMES = new Map([['e1', 'Anna'], ['e2', 'Ben']]);

describe('who a call belongs to', () => {
  it('the device name first - the label the Person / Device filter uses', () => {
    expect(personOf('Osman-Sales', 'e1', NAMES)).toBe('Osman-Sales');
  });
  it('else the employee who logged it', () => {
    expect(personOf(null, 'e1', NAMES)).toBe('Anna');
    expect(personOf('  ', 'e2', NAMES)).toBe('Ben');
  });
  it('control: neither is "Unknown", never a blank row', () => {
    expect(personOf(null, null, NAMES)).toBe(UNKNOWN_PERSON);
    expect(personOf(null, 'e-gone', NAMES)).toBe(UNKNOWN_PERSON);
  });
});

describe('folding the database groups', () => {
  const all = [
    g('Osman-Sales', 'e1', 'outbound', 'completed', 10, 600),
    g('Osman-Sales', null, 'outbound', 'completed', 5, 300), // same person, other employee link
    g('Osman-Sales', 'e1', 'outbound', 'missed', 3, null),
    g(null, 'e2', 'inbound', 'completed', 2, 120),
  ];
  const ai = [g('Osman-Sales', 'e1', 'outbound', 'completed', 4)];
  const out = foldCallGroups(all, ai, NAMES);

  it('one group per person x direction x status', () => {
    expect(out).toHaveLength(3);
    const osmanDone = out.find((x) => x.person === 'Osman-Sales' && x.status === 'completed')!;
    expect(osmanDone).toEqual({ person: 'Osman-Sales', direction: 'outbound', status: 'completed', calls: 15, talkSec: 900, withAi: 4 });
  });
  it('a group with no durations has 0 talk time, not NaN', () => {
    expect(out.find((x) => x.status === 'missed')!.talkSec).toBe(0);
  });
  it('nothing is lost: the calls add up to the database counts', () => {
    expect(out.reduce((n, x) => n + x.calls, 0)).toBe(20);
  });
});

const G: CallGroup[] = [
  { person: 'Osman-Sales', direction: 'outbound', status: 'completed', calls: 15, talkSec: 900, withAi: 4 },
  { person: 'Osman-Sales', direction: 'outbound', status: 'missed', calls: 3, talkSec: 0, withAi: 0 },
  { person: 'Osman-Sales', direction: 'inbound', status: 'rejected', calls: 1, talkSec: 0, withAi: 0 },
  { person: 'Hotline GTG', direction: 'outbound', status: 'completed', calls: 6, talkSec: 3000, withAi: 0 },
  { person: 'Anna', direction: 'inbound', status: 'completed', calls: 2, talkSec: 120, withAi: 1 },
];

describe('the figures', () => {
  it('count every call in the groups', () => {
    expect(totalsOf(G)).toMatchObject({ calls: 27, talkSec: 4020, withAi: 5, missed: 4, inbound: 3, outbound: 24 });
  });
  it('"missed / rejected" is missed + rejected + failed - one list for figure and filter', () => {
    expect(statusMatches('missed', ANY_MISSED)).toBe(true);
    expect(statusMatches('rejected', ANY_MISSED)).toBe(true);
    expect(statusMatches('failed', ANY_MISSED)).toBe(true);
    expect(statusMatches('completed', ANY_MISSED)).toBe(false);
  });
  it('follow the filters on screen: direction, status, person', () => {
    expect(totalsOf(groupsFor(G, { direction: 'inbound' })).calls).toBe(3);
    expect(totalsOf(groupsFor(G, { status: ANY_MISSED })).calls).toBe(4);
    expect(totalsOf(groupsFor(G, { person: 'Hotline GTG' })).talkSec).toBe(3000);
    expect(totalsOf(groupsFor(G, { person: 'Osman-Sales', status: ANY_MISSED })).calls).toBe(4);
  });
  it('with "AI only" the count is the AI calls, and talk time is not claimed', () => {
    const t = totalsOf(G, true);
    expect(t.calls).toBe(5);
    expect(t.talkSecKnown).toBe(false);
  });
  it('control: no groups is all zeros', () => {
    expect(totalsOf([])).toMatchObject({ calls: 0, talkSec: 0, missed: 0 });
  });
});

describe('who calls the most', () => {
  it('busiest first by calls, with the split and the minutes', () => {
    const rows = byPerson(G);
    expect(rows.map((r) => r.person)).toEqual(['Osman-Sales', 'Hotline GTG', 'Anna']);
    expect(rows[0]).toEqual({ person: 'Osman-Sales', calls: 19, outbound: 18, inbound: 1, missed: 4, talkSec: 900, avgSec: 47 });
  });
  it('by talk time when asked - the longest talker can make fewer calls', () => {
    expect(byPerson(G, 'talkSec')[0].person).toBe('Hotline GTG');
  });
  it('ties keep a stable order (by name)', () => {
    const tie: CallGroup[] = [
      { person: 'Zed', direction: 'outbound', status: 'completed', calls: 2, talkSec: 0, withAi: 0 },
      { person: 'Amy', direction: 'outbound', status: 'completed', calls: 2, talkSec: 0, withAi: 0 },
    ];
    expect(byPerson(tie).map((r) => r.person)).toEqual(['Amy', 'Zed']);
  });
  it('minutes and talk time read the way a person says them', () => {
    expect(minutesOf(372621)).toBe(6210);
    expect(fmtTalk(372621)).toBe('103h 30m');
    expect(fmtTalk(65)).toBe('1m 05s');
  });
});

describe('the server counts every call, under the list\'s own scoping', () => {
  const make = (role: string) => {
    const calls: any[] = [];
    const db = {
      callHistory: { groupBy: jest.fn(async (a: any) => { calls.push(a); return []; }) },
      employee: { findFirst: jest.fn(async () => ({ id: 'emp-me' })), findUnique: jest.fn(async () => ({ id: 'emp-me' })), findMany: jest.fn(async () => []) },
    };
    const svc = new CallingService(db as never, {} as never);
    (svc as any).myEmployeeId = async () => 'emp-me';
    return { svc: svc as any, calls, user: { id: 'u1', role, activeRole: role } };
  };

  it('no row limit - a groupBy over the whole range', async () => {
    const { svc, calls, user } = make('manager');
    await svc.stats(user, { from: '2026-11-01', to: '2026-11-19' });
    expect(calls).toHaveLength(2);
    expect(calls[0].take).toBeUndefined();
    expect(calls[0].by).toEqual(['deviceName', 'employeeId', 'direction', 'status']);
    expect(calls[0].where.startedAt).toBeDefined();
  });
  it('a salesperson sees only their own calls, the same as the list', async () => {
    const { svc, calls, user } = make('sales');
    await svc.stats(user, {});
    expect(calls[0].where.employeeId).toBe('emp-me');
  });
  it('the AI count is the same filter plus "has a summary or transcript"', async () => {
    const { svc, calls, user } = make('manager');
    await svc.stats(user, {});
    expect(calls[1].where.AND[1]).toEqual({ OR: [{ summary: { not: null } }, { transcript: { not: null } }] });
  });
  it('one where-builder for list and stats', () => {
    const src = read('api', 'src', 'calling', 'calling.service.ts');
    expect(src.match(/await this\.callWhere\(user, q\)/g)).toHaveLength(2);
  });
});

describe('the page', () => {
  const page = read('web', 'src', 'pages', 'CallsPage.tsx');
  it('asks for the statistics with the date range', () => {
    expect(page).toContain("'/calls/stats'");
  });
  it('every figure is a button that filters', () => {
    expect(page).toContain('component="button"');
    for (const k of ["pickFigure('all')", "pickFigure('outbound')", "pickFigure('inbound')", "pickFigure('missed')", "pickFigure('talk')", "pickFigure('ai')"]) {
      expect(page).toContain(k);
    }
  });
  it('the figures no longer count only the loaded rows (except while searching)', () => {
    expect(page).toContain('totalsOf(groupsFor(groups, filters), aiOnly)');
    expect(page).not.toContain('label="Calls (filtered)" value={String(filtered.length)}');
  });
  it('says when the list is cut at 5,000', () => {
    expect(page).toContain('listCapped &&');
  });
  it('shows the ranking, and a row filters the list to that person', () => {
    expect(page).toContain('<CallStatsPanel');
    expect(page).toContain('onPick={(p) => { setFPerson(p);');
  });
});
