import { givenHow, teamFigures, teamTable, writtenDown, type TeamFacts, type TeamLead } from '../../src/online-sale/team-performance.rules';
import type { JourneyRow } from '../../src/online-sale/lead-journey';

/** The Team part of the Online Dashboard (2026-12-10): each figure is one a row of Online Leads already shows. */
const now = new Date('2026-12-10T10:00:00Z');
const t = (iso: string) => new Date(iso);
const lead = (id: string, owner: string, x: Partial<TeamLead> = {}): TeamLead => ({
  id, ownerIds: [owner], status: 'active', createdAt: t('2026-12-08T02:00:00Z'), originalCreatedAt: null,
  responseDueAt: t('2026-12-08T03:00:00Z'), firstContactedAt: null, ...x,
});
const row = (lead_id: string, x: Partial<JourneyRow> = {}): JourneyRow => ({
  lead_id, talks: 0, chat_days: 0, booked: 0, came: 0, no_show: 0, next_at: null, came_at: null, visits: 0, last_visit: null, first_assign: null, ...x,
});

describe('how a lead was given', () => {
  it('by the rules (automatic with a rule), by a person (by hand or at registration), or other (an import, or not recorded)', () => {
    expect(givenHow({ how: 'automatic', by: null, at: null, rule: 'Russian-speaking' })).toBe('rules');
    expect(givenHow({ how: 'automatic', by: 'Nina', at: null, rule: 'Thai, shared across the online team' })).toBe('rules');
    expect(givenHow({ how: 'by_person', by: 'Nina', at: null })).toBe('byHand');
    expect(givenHow({ how: 'registration', by: 'Nicky', at: null })).toBe('byHand');
    expect(givenHow({ how: 'automatic', by: 'Zoho', at: null })).toBe('other');
    expect(givenHow({ how: 'not_recorded', by: null, at: null })).toBe('other');
    expect(givenHow(undefined)).toBe('other');
  });
});

describe('the last contact written down', () => {
  const contact = { at: t('2026-12-09T05:00:00Z'), how: 'Call', by: 'Kaew' };
  it('words as new as the contact, or newer: written down', () => {
    expect(writtenDown({ contact, words: { ...contact, text: 'Wants a 2-bed' }, found: null })).toBe(true);
    expect(writtenDown({ contact, words: { at: t('2026-12-09T06:00:00Z'), how: 'Note', by: 'Kaew', text: 'Sent prices' }, found: null })).toBe(true);
  });
  it('words older than the last contact, no words, or no contact at all: not written down', () => {
    expect(writtenDown({ contact, words: { at: t('2026-12-08T06:00:00Z'), how: 'Note', by: 'Kaew', text: 'old' }, found: null })).toBe(false);
    expect(writtenDown({ contact, words: null, found: null })).toBe(false);
    expect(writtenDown({ contact: null, words: null, found: null })).toBe(false);
    expect(writtenDown(undefined)).toBe(false);
  });
});

describe('a person\'s figures', () => {
  const leads = [
    // answered in 30 minutes, inside the hour
    lead('a', 'e-ki', { firstContactedAt: t('2026-12-08T02:30:00Z') }),
    // answered after 3 hours
    lead('b', 'e-ki', { firstContactedAt: t('2026-12-08T05:00:00Z') }),
    // never answered, the hour long gone
    lead('c', 'e-ki'),
    // closed without an answer: waits for nobody, and needs no plan
    lead('d', 'e-ki', { status: 'closed' }),
  ];
  const facts: TeamFacts = {
    briefs: new Map([
      ['a', { assigned: { how: 'automatic', by: null, at: null, rule: 'Russian-speaking' }, next: { kind: 'task', id: 't', date: '2026-12-12', time: null, what: 'Call', who: null, overdue: false, others: 0 } }],
      ['b', { assigned: { how: 'by_person', by: 'Nina', at: null }, next: { kind: 'follow_up', id: null, date: '2026-12-01', time: null, what: 'Follow up', who: null, overdue: true, others: 0 } }],
      ['c', { assigned: { how: 'not_recorded', by: null, at: null }, next: null }],
      ['d', { assigned: { how: 'by_person', by: 'Nina', at: null }, next: { kind: 'follow_up', id: null, date: '2026-12-01', time: null, what: 'x', who: null, overdue: true, others: 0 } }],
    ]),
    journeys: new Map([
      ['a', row('a', { talks: 2, chat_days: 1, booked: 1, came: 1, came_at: '2026-12-09' })],
      ['b', row('b', { talks: 1, booked: 1, next_at: '2026-12-15' })],
      ['c', row('c', { visits: 1, last_visit: t('2026-12-09T00:00:00Z') })],
    ]),
    last: new Map([
      ['a', { contact: { at: t('2026-12-09T05:00:00Z'), how: 'Call', by: 'Kaew' }, words: { at: t('2026-12-09T05:00:00Z'), how: 'Call', by: 'Kaew', text: 'ok' }, found: null }],
      ['b', { contact: { at: t('2026-12-09T05:00:00Z'), how: 'Call', by: 'Kaew' }, words: null, found: null }],
    ]),
    won: new Map([['a', 1]]),
  };

  it('counts each figure over the person\'s leads, from the same definitions the rows use', () => {
    expect(teamFigures(leads, facts, now)).toEqual({
      leads: 4,
      given: { rules: 1, byHand: 2, other: 1 },
      // a on time, b late, c late and still waiting; d closed unanswered is not counted (the dashboard's rule)
      response: { onTimePct: 33, onTime: 1, decided: 3, medianMinutes: 105, waitingLate: 1 },
      contacts: { total: 4, perLead: 1 },
      writtenDown: 1,
      open: 3,
      nextPlan: 1,
      overdue: 1,
      booked: 2,
      // a came to its appointment, c came to the office
      came: 2,
      won: 1,
    });
  });

  it('a source that could not be read is null, never 0', () => {
    const f = teamFigures(leads, { briefs: null, journeys: null, last: null, won: null }, now);
    expect(f).toMatchObject({ given: null, contacts: null, writtenDown: null, nextPlan: null, overdue: null, booked: null, came: null, won: null });
    expect(f.leads).toBe(4);
  });

  it('nobody\'s leads: zeros, and no share or median to show', () => {
    expect(teamFigures([], facts, now)).toMatchObject({ leads: 0, contacts: { total: 0, perLead: null }, response: { onTimePct: null, medianMinutes: null } });
  });
});

describe('the team', () => {
  it('a row per person in the order given, and the team as a whole counting a shared lead once', () => {
    const leads = [lead('a', 'e-ki'), lead('b', 'e-ni'), { ...lead('c', 'e-ki'), ownerIds: ['e-ki', 'e-ni'] }, lead('x', 'e-other')];
    const empty: TeamFacts = { briefs: new Map(), journeys: new Map(), last: new Map(), won: new Map() };
    const r = teamTable([{ id: 'e-ki', name: 'Kaew', left: false }, { id: 'e-ni', name: 'Nicky', left: true }], leads, empty, now);
    expect(r.members.map((m) => [m.name, m.leads, m.left])).toEqual([['Kaew', 2, false], ['Nicky', 2, true]]);
    expect(r.total.leads).toBe(3);
  });
});
