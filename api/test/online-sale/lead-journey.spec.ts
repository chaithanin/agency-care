import { contactEntryParts, lastContactSql } from '../../src/online-sale/last-contact';
import { historySql, journeySql, shapeHistory, shapeJourney, type JourneyRow } from '../../src/online-sale/lead-journey';
import { Params } from '../../src/online-sale/online-queue.rules';

const row = (o: Partial<JourneyRow> = {}): JourneyRow => ({
  lead_id: 'a', talks: 0, chat_days: 0, booked: 0, came: 0, no_show: 0, next_at: null, came_at: null, visits: 0, last_visit: null, first_assign: null, ...o,
});
const arrivedAt = new Date('2026-12-09T02:00:00Z');
const now = new Date('2026-12-10T05:00:00Z');

describe('what counts as a contact', () => {
  const parts = (showRespondIo: boolean) => contactEntryParts(new Params(), '$1::text[]', '$2', showRespondIo).join('\n');
  it('reads every place a contact is kept: Zoho, WhatsApp, the Unified Inbox, the phone log, visits and notes', () => {
    const sql = parts(true);
    for (const table of ['customer_records', 'office_visits', 'conversation_logs', 'zoho_activities', 'call_history', 'wa_messages', 'inbox_messages', 'respondio_messages']) {
      expect(sql).toContain(`"${table}"`);
    }
  });
  it('leaves respond.io out while it is hidden', () => {
    expect(parts(false)).not.toMatch(/respond/i);
  });
  it('counts what a person wrote in the Inbox, not its automatic replies', () => {
    expect(parts(true)).toContain('m."sent_by_id" IS NOT NULL');
  });
  it('the last contact reads the same entries', () => {
    expect(lastContactSql(['a'], [], now, true).sql).toContain('"inbox_messages"');
    expect(lastContactSql(['a'], [], now, true).sql).toContain('"call_history"');
  });
});

describe('the statement for a page', () => {
  const { sql, params } = journeySql(['a', 'b'], now, '2026-12-10', true);
  it('counts a chat once a day, in Bangkok', () => {
    expect(sql).toContain("count(DISTINCT ((e.at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')::date) FILTER (WHERE e.chat)");
  });
  it('takes the first change that ends at a seller as the moment the lead got one', () => {
    expect(sql).toContain(`split_part(COALESCE(x."metadata"->>'sales', ''), '→', 2)`);
  });
  it('asks for the page once, with the ids, the time and the day as values', () => {
    expect(params).toEqual([['a', 'b'], now, '2026-12-10']);
  });
});

describe('one lead', () => {
  it('waiting for a seller since the customer wrote', () => {
    expect(shapeJourney(row(), { arrivedAt, hasSeller: false }, null, now).assignment).toEqual({ state: 'waiting', minutes: 27 * 60 });
  });
  it('the wait until a seller was given, from the log', () => {
    const j = shapeJourney(row({ first_assign: new Date('2026-12-09T03:30:00Z') }), { arrivedAt, hasSeller: true }, { how: 'by_person', by: 'Nina', at: '2026-12-09T04:00:00.000Z' }, now);
    expect(j.assignment).toEqual({ state: 'assigned', how: 'by_person', by: 'Nina', at: new Date('2026-12-09T03:30:00Z'), minutes: 90 });
  });
  it('registered with a seller: the wait is to the registration', () => {
    const j = shapeJourney(row(), { arrivedAt, hasSeller: true }, { how: 'registration', by: 'Osman', at: '2026-12-09T02:10:00.000Z' }, now);
    expect(j.assignment).toMatchObject({ state: 'assigned', minutes: 10 });
  });
  it('a seller copied from Zoho or respond.io has no time, and none is made up', () => {
    const j = shapeJourney(row(), { arrivedAt, hasSeller: true }, { how: 'automatic', by: 'Zoho', at: null }, now);
    expect(j.assignment).toEqual({ state: 'assigned', how: 'automatic', by: 'Zoho', at: null, minutes: null });
  });
  it('contacts: each call or visit once, each day of chat once', () => {
    expect(shapeJourney(row({ talks: 3, chat_days: 4 }), { arrivedAt, hasSeller: true }, null, now).contacts).toEqual({ total: 7, chatDays: 4 });
  });
  it('the appointment: came, booked, did not come, none', () => {
    const of = (o: Partial<JourneyRow>) => shapeJourney(row(o), { arrivedAt, hasSeller: true }, null, now).appointment;
    expect(of({ booked: 1, came: 1, came_at: new Date('2026-12-05T00:00:00Z') })).toEqual({ state: 'came', at: '2026-12-05', booked: 1, came: 1 });
    // a visit without an appointment is the customer coming too
    expect(of({ visits: 2, last_visit: new Date('2026-12-07T09:00:00Z') })).toMatchObject({ state: 'came', at: '2026-12-07', came: 2 });
    expect(of({ booked: 1, next_at: '2026-12-15' })).toEqual({ state: 'booked', at: '2026-12-15', booked: 1, came: 0 });
    expect(of({ booked: 1, no_show: 1 })).toMatchObject({ state: 'no_show' });
    expect(of({ booked: 1 })).toMatchObject({ state: 'not_came' });
    expect(of({})).toEqual({ state: 'none', at: null, booked: 0, came: 0 });
  });
});

describe('one customer\'s history', () => {
  it('one statement, newest first, with appointments and changes of seller', () => {
    const { sql, params } = historySql('a', now, false);
    expect(sql).toContain('"appointments"');
    expect(sql).toContain(`x."action" = 'assign'`);
    expect(sql).toMatch(/ORDER BY h\.at DESC LIMIT 300$/);
    expect(params[0]).toEqual(['a']);
  });
  it('reads as sentences, and ends with the customer writing to us', () => {
    const at = new Date('2026-12-10T01:00:00Z');
    const base = { at, how: null, by_name: null, text: null, reached: true, chat: false, messages: null, parts: null };
    const out = shapeHistory([
      { ...base, src: 'whatsapp', how: 'whatsapp', chat: true, messages: 5, by_name: 'Kaew' },
      { ...base, src: 'appointment', how: 'no_show', text: '2026-12-08', by_name: 'Kaew' },
      { ...base, src: 'assigned', reached: false, text: '— → Kaew', by_name: 'Nina' },
      { ...base, src: 'contact_log', how: 'note', reached: false, text: 'Wants a sea view' },
    ], { at: arrivedAt, how: 'The customer wrote to us' });
    expect(out.map((e) => [e.kind, e.how, e.text])).toEqual([
      ['chat', 'WhatsApp chat', '5 messages answered that day'],
      ['appointment', 'Appointment', 'For 2026-12-08: did not come'],
      ['assigned', 'Seller changed', '— → Kaew'],
      ['note', 'Note', 'Wants a sea view'],
      ['arrived', 'The customer wrote to us', null],
    ]);
  });
});
