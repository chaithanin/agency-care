import { BadRequestException } from '@nestjs/common';
import { saleDateOf } from '../../src/agency/agency-master.rules';
import {
  AGENCY_SCORE_WEIGHTS, DIMS_OF, NO_FACT, activityTypeOf, agencyClasses, agencyScores, assertRangeLength, channelOf, completionRate,
  customerStatusOf, customersOnce, followUpStateOf, holdStatuses, identityKey, isExpiringSoon, journeyOf, monthsOf, noRecentContact,
  parseFilters, passes, taskStateOf, weekStartOf, type ClassInput, type Fact, type JourneyEvidence,
} from '../../src/intelligence/intelligence.rules';

const fact = (over: Partial<Fact>): Fact => ({ ...NO_FACT, ...over });

describe('Management Dashboard: how a contact is counted', () => {
  it('sorts a ledger item into calls and messages, our visits, or their visits', () => {
    expect(activityTypeOf(['call_agency'])).toBe('comm');
    expect(activityTypeOf(['text_agency'])).toBe('comm');
    expect(activityTypeOf(['call_or_text'])).toBe('comm');
    expect(activityTypeOf(['agency_called_us'])).toBe('comm');
    expect(activityTypeOf(['visit_agency', 'have_customer'])).toBe('visit');
    expect(activityTypeOf(['agency_visits_us', 'have_customer'])).toBe('visitedUs');
    expect(activityTypeOf(['holding'])).toBeNull();
    expect(activityTypeOf(['sold'])).toBeNull();
  });

  it('names the channel by the platform the seller chose, else by where the record came from', () => {
    const plan = (platform: string | null, kinds = ['call_agency']) => channelOf({ source: 'plan', kinds, platform });
    expect(plan('Mobile')).toBe('phone');
    expect(plan('LINE', ['text_agency'])).toBe('line');
    expect(plan('WhatsApp', ['text_agency'])).toBe('whatsapp');
    expect(plan('WeChat', ['text_agency'])).toBe('wechat');
    expect(plan('SMS', ['text_agency'])).toBe('sms');
    expect(plan('Viber', ['text_agency'])).toBe('viber');
    expect(plan('Messenger', ['text_agency'])).toBe('messenger');
    expect(plan('Others', ['text_agency'])).toBe('other');
    // the phone log is a phone call; an L on the Matrix is LINE
    expect(channelOf({ source: 'phone', kinds: ['call_agency'] })).toBe('phone');
    expect(channelOf({ source: 'matrix', kinds: ['text_agency'], markType: 'line' })).toBe('line');
    // nothing chosen: a call is a phone call, anything else is not stated
    expect(plan(null)).toBe('phone');
    expect(plan(null, ['agency_called_us'])).toBe('phone');
    expect(plan(null, ['text_agency'])).toBe('unknown');
    expect(plan(null, ['call_or_text'])).toBe('unknown');
  });
});

describe('Management Dashboard: a task and a follow-up state', () => {
  const today = '2026-12-24';
  it('maps the task status to the five states, with the one overdue rule', () => {
    expect(taskStateOf({ status: 'done', dueDate: '2026-12-01' }, today)).toBe('completed');
    expect(taskStateOf({ status: 'cancelled', dueDate: '2026-12-01' }, today)).toBe('cancelled');
    expect(taskStateOf({ status: 'pending', dueDate: '2026-12-23' }, today)).toBe('overdue');
    expect(taskStateOf({ status: 'in_progress', dueDate: '2026-12-20' }, today)).toBe('overdue');
    expect(taskStateOf({ status: 'pending', dueDate: today, carryCount: 1 }, today)).toBe('overdue');
    expect(taskStateOf({ status: 'in_progress', dueDate: '2026-12-30' }, today)).toBe('in_progress');
    expect(taskStateOf({ status: 'waiting', dueDate: '2026-12-30' }, today)).toBe('in_progress');
    expect(taskStateOf({ status: 'submitted', dueDate: '2026-12-30' }, today)).toBe('in_progress');
    expect(taskStateOf({ status: 'pending', dueDate: today }, today)).toBe('pending');
  });

  it('a follow-up is done when reported or its task closed, overdue by its task or its own day', () => {
    expect(followUpStateOf({ closedAt: new Date(), dueDay: '2026-12-01' }, null, today)).toBe('done');
    expect(followUpStateOf({ dueDay: '2026-12-01' }, { status: 'done', dueDate: '2026-12-01' }, today)).toBe('done');
    expect(followUpStateOf({ dueDay: '2026-12-01' }, { status: 'pending', dueDate: '2026-12-01' }, today)).toBe('overdue');
    expect(followUpStateOf({ dueDay: '2026-12-01' }, null, today)).toBe('overdue');
    expect(followUpStateOf({ dueDay: '2026-12-28' }, null, today)).toBe('open');
  });

  it('completion rate is completed of completed, pending and overdue', () => {
    expect(completionRate({ completed: 3, pending: 1, overdue: 0 })).toBe(0.75);
    expect(completionRate({ completed: 0, pending: 0, overdue: 0 })).toBeNull();
  });
});

describe('Management Dashboard: the journey', () => {
  const none: JourneyEvidence = {
    introduced: false, assigned: false, project: false, contacted: false, showroom: false, viewing: false, followUp: false,
    reservation: false, holding: false, sold: false, lost: false,
  };
  it('a step counts the customers who reached it or a later one', () => {
    expect(journeyOf({ ...none, introduced: true, showroom: true })).toEqual(['introduced', 'registered', 'project', 'contacted', 'showroom']);
    expect(journeyOf({ ...none, sold: true })).toEqual([
      'introduced', 'registered', 'project', 'contacted', 'showroom', 'viewing', 'follow_up', 'reservation', 'holding', 'sold',
    ]);
  });
  it('lost stands apart, and a customer that bought is never lost', () => {
    expect(journeyOf({ ...none, introduced: true, lost: true })).toEqual(['introduced', 'lost']);
    expect(journeyOf({ ...none, sold: true, lost: true })).not.toContain('lost');
    expect(journeyOf(none)).toEqual([]);
  });
});

describe('Management Dashboard: the agency score and classes', () => {
  const row = (agencyId: string, over: Partial<ClassInput> = {}): ClassInput => ({
    agencyId, name: agencyId, sales: 0, salesValue: 0, customers: 0, conversion: null, meetings: 0, communications: 0,
    score: 0, active: true, assigned: true, lastContact: null, lastCustomer: null, createdAt: '2025-01-01', ...over,
  });

  it('weighs sales 40, customers 25, conversion 15, meetings 10, communications 10, each against the best', () => {
    expect(Object.values(AGENCY_SCORE_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    const best = row('best', { sales: 4, customers: 10, conversion: 0.5, meetings: 6, communications: 20 });
    const half = row('half', { sales: 2, customers: 5, conversion: 0.25, meetings: 3, communications: 10 });
    const salesOnly = row('sales', { sales: 4 });
    const scores = agencyScores([best, half, salesOnly]);
    expect(scores.get('best')).toBe(100);
    expect(scores.get('half')).toBe(50);
    expect(scores.get('sales')).toBe(40);
    // an agency that introduced nobody has no conversion, and that adds nothing
    expect(agencyScores([row('a')]).get('a')).toBe(0);
  });

  it('classes: stopped, no customers recently, new potential, enquiries with no sales', () => {
    const end = '2026-12-31';
    const rows = [
      row('stopped', { lastContact: '2026-11-15', score: 10 }),
      row('recent', { lastContact: '2026-12-20', score: 5 }),
      row('ancient', { lastContact: '2024-01-01' }),
      row('quiet', { lastCustomer: '2026-08-01' }),
      row('new', { createdAt: '2026-11-01', meetings: 2 }),
      row('newIdle', { createdAt: '2026-11-01', meetings: 1 }),
      row('noSales', { customers: 3 }),
      row('unassigned', { assigned: false, lastContact: '2026-11-15' }),
    ];
    const c = agencyClasses(rows, end);
    expect(c.get('stopped')).toContain('stopped');
    expect(c.get('recent')).not.toContain('stopped');
    expect(c.get('ancient')).not.toContain('stopped');
    expect(c.get('unassigned')).not.toContain('stopped');
    expect(c.get('quiet')).toContain('no_customers_recently');
    expect(c.get('new')).toContain('new_potential');
    expect(c.get('newIdle')).not.toContain('new_potential');
    expect(c.get('noSales')).toContain('enquiries_no_sales');
    expect(c.get('noSales')).toContain('most_customers');
    expect(c.get('stopped')).toContain('top');
    expect(c.get('ancient')).not.toContain('top');
  });

  it('top classes keep ten', () => {
    const rows = Array.from({ length: 15 }, (_, i) => row(`a${i}`, { customers: i + 1, score: i + 1, salesValue: i + 1 }));
    const c = agencyClasses(rows, '2026-12-31');
    expect([...c.values()].filter((x) => x.includes('top'))).toHaveLength(10);
    expect(c.get('a14')).toEqual(expect.arrayContaining(['top', 'most_customers', 'highest_value']));
    expect(c.get('a0')).not.toContain('top');
  });

  it('no contact in 30 days: assigned and active, never contacted counts too', () => {
    expect(noRecentContact({ active: true, assigned: true, lastContact: null }, '2026-12-31')).toBe(true);
    expect(noRecentContact({ active: true, assigned: true, lastContact: '2026-12-01' }, '2026-12-31')).toBe(true);
    expect(noRecentContact({ active: true, assigned: true, lastContact: '2026-12-15' }, '2026-12-31')).toBe(false);
    expect(noRecentContact({ active: true, assigned: false, lastContact: null }, '2026-12-31')).toBe(false);
  });
});

describe('Management Dashboard: filters', () => {
  it('reads comma lists, OR within a filter and AND across filters', () => {
    const p = parseFilters({ agencyId: 'a1,a2', project: 'Unio, Rich', channel: 'line,phone', q: ' kitchen  ' });
    expect(p.agencyIds).toEqual(['a1', 'a2']);
    expect(p.projects).toEqual(['unio', 'rich']);
    expect(p.channels).toEqual(['line', 'phone']);
    expect(p.q).toBe('kitchen');
    const f = fact({ agencyId: 'a2', channel: 'line', kinds: ['text_agency'], texts: ['Kitchen talk'] });
    expect(passes(f, p, DIMS_OF.comm)).toBe(true);
    expect(passes({ ...f, agencyId: 'a3' }, p, DIMS_OF.comm)).toBe(false);
    expect(passes({ ...f, channel: 'sms' }, p, DIMS_OF.comm)).toBe(false);
    expect(passes({ ...f, texts: ['nothing'] }, p, DIMS_OF.comm)).toBe(false);
  });

  it('a filter a record cannot carry does not narrow it', () => {
    const p = parseFilters({ project: 'Unio', building: 'B' });
    // calls name no project or building
    expect(passes(fact({}), p, DIMS_OF.comm)).toBe(true);
    // a hold does
    expect(passes(fact({ projects: ['Other'] }), p, DIMS_OF.hold)).toBe(false);
    expect(passes(fact({ projects: ['UNIO'], building: 'b' }), p, DIMS_OF.hold)).toBe(true);
  });

  it('a customer is matched by part of the name or three digits of the phone', () => {
    const p = parseFilters({ customer: 'som' });
    expect(passes(fact({ customer: 'Somchai J.' }), p, DIMS_OF.customer)).toBe(true);
    expect(passes(fact({ customer: 'Anna', phone: '081-555-1234' }), parseFilters({ customer: '1234' }), DIMS_OF.customer)).toBe(true);
    expect(passes(fact({ customer: 'Anna', phone: '081-555-1234' }), parseFilters({ customer: '12' }), DIMS_OF.customer)).toBe(false);
  });

  it('refuses a value that is not one of the word lists, naming it', () => {
    expect(() => parseFilters({ channel: 'pigeon' })).toThrow(BadRequestException);
    expect(() => parseFilters({ activity: 'call_agency,dance' })).toThrow(/dance/);
    expect(() => parseFilters({ customerStatus: 'vip' })).toThrow(BadRequestException);
  });

  it('caps the range at 400 days', () => {
    expect(() => assertRangeLength('2025-01-01', '2026-02-04')).not.toThrow();
    expect(() => assertRangeLength('2025-01-01', '2026-12-31')).toThrow(/400 days/);
  });

  it('weeks start on Monday; months list every month of the period', () => {
    expect(weekStartOf('2026-12-24')).toBe('2026-12-21');
    expect(weekStartOf('2026-12-21')).toBe('2026-12-21');
    expect(weekStartOf('2026-12-27')).toBe('2026-12-21');
    expect(monthsOf('2026-11-15', '2027-01-02')).toEqual(['2026-11', '2026-12', '2027-01']);
  });
});

describe('Management Dashboard: customers, each once', () => {
  const lead = (id: string, firstName: string, lastName: string, phone: string, registeredAt: string, over: Record<string, unknown> = {}) =>
    ({ id, name: `${firstName} ${lastName}`, firstName, lastName, phone, mobile: null, registeredAt, ...over });

  it('joins leads by the register form rule: first name, last name, last four digits', () => {
    const groups = customersOnce([
      lead('l2', 'Somchai', 'Jaidee', '081-111-2222', '2026-12-05T00:00:00Z'),
      lead('l1', 'somchai', 'JAIDEE', '0999992222', '2026-12-01T00:00:00Z'),
      lead('l3', 'Somchai', 'Jaidee', '081-111-3333', '2026-12-02T00:00:00Z'),
    ]);
    expect(groups).toHaveLength(2);
    const joined = groups.find((g) => g.length === 2)!;
    // oldest first, so the customer is dated and attributed by the first registration
    expect(joined.map((l) => l.id)).toEqual(['l1', 'l2']);
  });

  it('never joins on less than a name and four digits', () => {
    expect(identityKey({ id: 'a', firstName: 'Anna', lastName: 'B', phone: '12' })).toBe('lead:a');
    expect(identityKey({ id: 'b', phone: '0811112222' })).toBe('lead:b');
    expect(customersOnce([
      lead('a', 'Anna', 'B', '', '2026-12-01T00:00:00Z'),
      lead('b', 'Anna', 'B', '', '2026-12-02T00:00:00Z'),
    ])).toHaveLength(2);
  });

  it('status: bought, lost, prospect or lead', () => {
    expect(customerStatusOf([{ primaryType: 'lead', status: 'lost' }], true)).toBe('customer');
    expect(customerStatusOf([{ primaryType: 'customer', status: 'new' }], false)).toBe('customer');
    expect(customerStatusOf([{ primaryType: 'lead', status: 'closed' }, { primaryType: 'prospect', status: 'ended' }], false)).toBe('lost');
    expect(customerStatusOf([{ primaryType: 'lead', status: 'closed' }, { primaryType: 'prospect', status: 'new' }], false)).toBe('prospect');
    expect(customerStatusOf([{ primaryType: 'lead', status: 'new' }], false)).toBe('lead');
  });
});

describe('Management Dashboard: sale dating (owner: date a won deal with no sale date by the day it was marked won)', () => {
  it('uses sold, else contract, else booking, else the day marked won', () => {
    expect(saleDateOf({ soldAt: new Date('2026-12-10T05:00:00Z'), contractDate: new Date('2026-12-01T00:00:00Z') })).toEqual({ date: '2026-12-10', basis: 'sold' });
    expect(saleDateOf({ contractDate: new Date('2026-12-01T00:00:00Z'), bookingDate: new Date('2026-11-20T00:00:00Z') })?.basis).toBe('contract');
    expect(saleDateOf({ bookingDate: new Date('2026-11-20T00:00:00Z') })?.basis).toBe('booking');
    // dragged to Won with no date: the Bangkok day it was marked won
    expect(saleDateOf({ stageChangedAt: new Date('2026-12-14T18:30:00Z') })).toEqual({ date: '2026-12-15', basis: 'won' });
    expect(saleDateOf({})).toBeNull();
  });
});

describe('Management Dashboard: holds', () => {
  it('marks a hold past its date expired, and one within 7 days expiring', () => {
    expect(holdStatuses('holding', '2026-12-20', '2026-12-24')).toEqual(['holding', 'expired']);
    expect(holdStatuses('reservation', '2026-12-30', '2026-12-24')).toEqual(['reservation']);
    expect(isExpiringSoon('2026-12-31', '2026-12-24')).toBe(true);
    expect(isExpiringSoon('2027-01-01', '2026-12-24')).toBe(false);
    expect(isExpiringSoon('2026-12-23', '2026-12-24')).toBe(false);
    expect(isExpiringSoon(null, '2026-12-24')).toBe(false);
  });
});
