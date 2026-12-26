import { readFileSync } from 'fs';
import { join } from 'path';
import { HomeService } from '../../src/home/home.service';
import {
  bookingFacts, changeFacts, factsOf, feedFrom, isBlank, leadFacts, noteFacts, recordFacts, withoutEmptyFields,
} from '../../src/home/feed-facts.rules';
import { labelFromKey, prettyValue } from '../../src/home/pretty-value';

/**
 * Owner, 2026-12-26, with a screenshot of three Home feed cards that said almost nothing:
 *
 *     respond.io · Booking        Booking · open / Open / Alal Neter
 *     respond.io · Customer       Added a customer
 *     System · General Note       Channel not recorded / Alal Neter /
 *                                 From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772
 *
 * "we need to show what is the activities data information key in ... and activities descriptions so
 * we can know what is this activities ... its coming to the system from which page". Every card now
 * says where it came in (`from`) and what was keyed in (`facts`). The owner chose to keep chats as
 * counts (no words of a chat) and to do the Home feed first.
 */

type Row = Record<string, any>;
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

describe('what an outside writer left empty', () => {
  it('the screenshot\'s note loses "Buyer type: null." and keeps the rest as written', () => {
    expect(withoutEmptyFields('From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772'))
      .toBe('From respond.io AI Agent. respond.io contact id: 611208772');
  });

  it('undefined, N/A and a dash are nothing too; a line with a value stays', () => {
    expect(withoutEmptyFields('Budget: undefined.\nProject: Unio\nUnit type: N/A\nNote: -')).toBe('Project: Unio');
  });

  it('NEGATIVE - a number with a point, a label followed by its text, and plain words are not cut', () => {
    expect(withoutEmptyFields('Price: 1.5 million. Buyer: Ivan.')).toBe('Price: 1.5 million. Buyer: Ivan.');
    expect(withoutEmptyFields('Details:\nWants a sea view')).toBe('Details:\nWants a sea view');
    expect(withoutEmptyFields('Called, no answer')).toBe('Called, no answer');
    expect(withoutEmptyFields(null)).toBe('');
  });

  it('blank is null, empty, "null", a dash, NaN or a list of those - not 0 or false', () => {
    for (const v of [null, undefined, '', '  ', 'null', 'NULL', 'undefined', '-', '—', 'N/A', NaN, [], [null, '']]) expect(isBlank(v)).toBe(true);
    for (const v of [0, false, 'no', 'Open']) expect(isBlank(v)).toBe(false);
  });
});

describe('facts: label and value, the empty ones out', () => {
  it('keeps the order, prints days, money and Yes/No, and stops at the limit', () => {
    expect(factsOf([
      ['Date', new Date('2026-12-26T09:30:00Z')], ['Empty', 'null'], ['Done', true], ['Count', 1200], ['Day', '2026-12-27T00:00:00.000Z'],
    ])).toEqual([
      { label: 'Date', value: '2026-12-26' }, { label: 'Done', value: 'Yes' }, { label: 'Count', value: '1,200' }, { label: 'Day', value: '2026-12-27' },
    ]);
    expect(factsOf([['A', 1], ['B', 2], ['C', 3]], 2)).toHaveLength(2);
  });

  it('a very long value is cut on the card (the detail window has all of it)', () => {
    const [f] = factsOf([['Note', 'x'.repeat(500)]]);
    expect(f.value.length).toBeLessThanOrEqual(140);
    expect(f.value.endsWith('…')).toBe(true);
  });

  it('a General Note says its date, outcome, interest and next step', () => {
    expect(noteFacts({ callDate: '2026-12-26T03:00:00Z', callDuration: 12, callOutcome: 'Wants a quotation', qualification: 'Still Interest', nextStep: 'Follow-up', followUpDate: '2026-12-30', description: 'not a fact' }))
      .toEqual([
        { label: 'Date', value: '2026-12-26' }, { label: 'Duration', value: '12 min' }, { label: 'Outcome', value: 'Wants a quotation' },
        { label: 'Interested', value: 'Still Interest' }, { label: 'Next step', value: 'Follow-up' }, { label: 'Next follow-up', value: '2026-12-30' },
      ]);
    expect(noteFacts({ note: 'only a text', channel: 'call' })).toEqual([]);
  });

  it('a deal or an expense on the customer page: money as THB, no ids, nothing its title shows', () => {
    expect(recordFacts('deal', { dealName: 'Rolf', dealValue: 2500000, dealStatus: 'Holding', unitNo: 'B-702' }))
      .toEqual([{ label: 'Value', value: 'THB 2,500,000' }, { label: 'Status', value: 'Holding' }, { label: 'Unit', value: 'B-702' }]);
    expect(recordFacts('expense', { subject: 'Lunch', amount: 850, category: 'Meeting', agencyId: 'ag1', transactionDate: '2026-12-20' }))
      .toEqual([{ label: 'Amount', value: 'THB 850' }, { label: 'Category', value: 'Meeting' }, { label: 'Transaction date', value: '2026-12-20' }]);
  });

  it('a new customer: phone, what they are after, how they came, who they are', () => {
    expect(leadFacts({
      phone: '+66 81 000 0000', email: null, qualProject: 'Unio Test', interestedIn: 'Condo', qualBudget: '3-5M',
      source: 'Facebook', onlineChannel: 'Messenger', nationality: 'Russian', languageTag: 'Rus', agencyName: 'null',
    })).toEqual([
      { label: 'Phone', value: '+66 81 000 0000' }, { label: 'Interested in', value: 'Unio Test' }, { label: 'Budget', value: '3-5M' },
      { label: 'Came from', value: 'Facebook · Messenger' }, { label: 'Nationality', value: 'Russian' }, { label: 'Language', value: 'Rus' },
    ]);
  });

  it('a booking: project, unit, price (or rent), customer, phone, viewing day; what the card shows elsewhere is left out', () => {
    expect(bookingFacts({ projectName: 'Unio Test', unit: 'A-1203', customerName: 'Alal Neter' }, ['project', 'customer'])).toEqual([{ label: 'Unit', value: 'A-1203' }]);
    expect(bookingFacts({ projectName: 'Unio Test', unit: 'A-1203', sellingPrice: 3500000, customerName: 'Alal Neter', viewingDate: new Date('2026-12-27T00:00:00Z') }))
      .toEqual([
        { label: 'Project', value: 'Unio Test' }, { label: 'Unit', value: 'A-1203' }, { label: 'Price', value: 'THB 3,500,000' },
        { label: 'Customer', value: 'Alal Neter' }, { label: 'Viewing day', value: '2026-12-27' },
      ]);
    expect(bookingFacts({ dealType: 'rental', rentMonthly: 18000, rentMonths: 12, unitCount: 2 }))
      .toEqual([{ label: 'Unit', value: '2 units' }, { label: 'Rent', value: 'THB 18,000 a month × 12' }]);
  });

  it('an edit says what it was and what it is now; a checklist is the detail window\'s', () => {
    expect(changeFacts(['status', 'note', 'checklist', 'phone'], { status: 'open', checklist: { a: true }, phone: '081' }, { status: 'holding', note: 'Call back', checklist: { a: false }, phone: null }, labelFromKey, prettyValue))
      .toEqual([
        { label: 'Status', value: 'open → holding' }, { label: 'Note', value: 'Call back' }, { label: 'Phone', value: '081 → (cleared)' },
      ]);
    expect(changeFacts(['status'], { status: 'open' }, { status: 'open' }, labelFromKey, prettyValue)).toEqual([]);
  });
});

describe('where it came in', () => {
  it('respond.io, by its account, by what it writes, or by the customer it made', () => {
    expect(feedFrom({ kind: 'booking' }, { actor: 'respond.io' })).toBe('respond.io');
    expect(feedFrom({ kind: 'record', recordKind: 'conversation' }, { text: 'From respond.io AI Agent. Buyer type: null.' })).toBe('respond.io AI Agent');
    expect(feedFrom({ kind: 'audit', entity: 'customer_lead' }, { actor: 'Nina', dataSource: 'respondio' })).toBe('respond.io');
  });

  it('NEGATIVE - while respond.io is hidden, its records say the page they landed on', () => {
    expect(feedFrom({ kind: 'booking' }, { actor: 'respond.io', respondIo: false })).toBe('Leads / Booking');
    expect(feedFrom({ kind: 'record', recordKind: 'conversation' }, { text: 'From respond.io AI Agent', respondIo: false })).toBe('Customer page › General Note');
  });

  it('a person\'s work says the page, in the menu\'s words', () => {
    expect(feedFrom({ kind: 'record', recordKind: 'conversation' }, { actor: 'Nina' })).toBe('Customer page › General Note');
    expect(feedFrom({ kind: 'record', recordKind: 'quotation' })).toBe('Customer page › Quotation');
    expect(feedFrom({ kind: 'report' })).toBe('Activity Plan › Report');
    expect(feedFrom({ kind: 'checkin' })).toBe('Activity Plan › Check-in');
    expect(feedFrom({ kind: 'office_visit' })).toBe('Office Visits');
    expect(feedFrom({ kind: 'deposit' })).toBe('Deposit Tracking');
    expect(feedFrom({ kind: 'announcement' })).toBe('Company News');
    expect(feedFrom({ kind: 'audit', entity: 'customer_lead' })).toBe('Lead Registration');
    expect(feedFrom({ kind: 'audit', entity: 'agency_matrix' })).toBe('Agency Matrix');
    expect(feedFrom({ kind: 'audit', entity: 'appointment' })).toBe('Calendar');
    expect(feedFrom({ kind: 'task', sourceType: 'appointment' })).toBe('Calendar');
    expect(feedFrom({ kind: 'task', type: 'ai' })).toBe('Tasks (made by AI)');
    expect(feedFrom({ kind: 'task' })).toBe('Tasks');
  });

  it('an import says so', () => {
    expect(feedFrom({ kind: 'booking', dataSource: 'venio_import' })).toBe('Import from Venio');
    expect(feedFrom({ kind: 'audit', entity: 'customer_lead' }, { dataSource: 'excel_import' })).toBe('Import from Excel');
  });

  it('NEGATIVE - a person whose name only mentions respond.io later is not respond.io', () => {
    expect(feedFrom({ kind: 'booking' }, { actor: 'Nina (respond.io team)' })).toBe('Leads / Booking');
    expect(feedFrom({ kind: 'record', recordKind: 'conversation' }, { text: 'Customer came from respond.io' })).toBe('Customer page › General Note');
  });
});

// ─── the three cards of the screenshot, through the real feed ──────────────────────────────────

const AT = new Date('2026-12-25T14:57:00Z');
const LEAD = {
  id: 'l1', name: 'Alal Neter', phone: null, mobile: '+7 900 000 00 00', email: null, interestedIn: null, qualProject: 'Unio Test',
  qualBudget: null, qualUnitType: null, qualPurpose: null, qualTimeline: null, source: 'respond.io', onlineChannel: 'WhatsApp',
  leadType: null, nationality: null, languageTag: 'Rus', agencyName: null, note: null, dataSource: 'respondio',
};

function service(audits?: Row[]) {
  const empty = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, count: async () => 0 };
  const prisma: Row = new Proxy({}, {
    get: (_t, model: string) => {
      switch (model) {
        case 'customerRecord': return { ...empty, findMany: async () => [{
          id: 'r1', kind: 'conversation', customerLeadId: 'l1', createdById: null, status: null, createdAt: AT,
          data: { description: 'From respond.io AI Agent. Buyer type: null. respond.io contact id: 611208772' },
        }] };
        case 'customerLead': return { ...empty, findMany: async (a: Row) => (a.where.id.in.includes('l1') ? [LEAD] : []) };
        case 'booking': return { ...empty, findMany: async () => [{
          id: 'b1', status: 'open', saleId: 'u-rio', agencyId: null, projectId: 'p1', projectName: null, unit: 'A-1203', unitCount: 1,
          sellingPrice: 3500000, customerName: 'Alal Neter', customerPhone: null, viewingDate: new Date('2026-12-27T00:00:00Z'),
          dealType: 'sale', dataSource: 'system', note: null, createdAt: AT,
        }] };
        case 'project': return { ...empty, findMany: async () => [{ id: 'p1', name: 'Unio Test' }] };
        case 'user': return { ...empty, findMany: async (a: Row) => (a.where.id.in.includes('u-rio') ? [{ id: 'u-rio', name: 'respond.io', photoUrl: null }] : []) };
        case 'auditLog': return { ...empty, findMany: async (a: Row) => {
          if (audits) return audits;
          const ent = a.where?.entity;
          const ok = typeof ent === 'string' ? ent === 'customer_lead' : ent?.in ? ent.in.includes('customer_lead') : true;
          return ok ? [{ id: 'a1', entity: 'customer_lead', entityId: 'l1', action: 'create', userId: 'u-rio', user: { name: 'respond.io', photoUrl: null }, metadata: {}, createdAt: AT }] : [];
        } };
        default: return empty;
      }
    },
  });
  return new HomeService(prisma as never, {} as never, {} as never);
}
const MANAGER = { id: 'u-boss', role: 'manager' } as never;

describe('the screenshot\'s cards, now', () => {
  const was = process.env.RESPONDIO_HIDDEN;
  afterEach(() => { if (was === undefined) delete process.env.RESPONDIO_HIDDEN; else process.env.RESPONDIO_HIDDEN = was; });

  it('the General Note: no "Channel not recorded", no "Buyer type: null", and it says respond.io wrote it', async () => {
    const feed = await service().feed(MANAGER, {});
    const note = feed.find((p: Row) => p.id === 'cr-r1');
    expect(note).toMatchObject({
      title: 'Wrote a note', customerName: 'Alal Neter', from: 'respond.io AI Agent',
      description: 'From respond.io AI Agent. respond.io contact id: 611208772',
    });
    expect(note.facts).toBeUndefined();
  });

  it('the booking: the project in its title, the unit, price, customer and viewing day as facts', async () => {
    const feed = await service().feed(MANAGER, {});
    const bk = feed.find((p: Row) => p.id === 'bk-b1');
    // the project once (the title) and the customer once (the name line), not three and two times
    expect(bk).toMatchObject({ actor: 'respond.io', title: 'Booking · Unio Test', customerName: 'Alal Neter', status: 'open', from: 'respond.io', description: '' });
    expect(bk.facts).toEqual([
      { label: 'Unit', value: 'A-1203' }, { label: 'Price', value: 'THB 3,500,000' }, { label: 'Viewing day', value: '2026-12-27' },
    ]);
  });

  it('"Added a customer" names the customer and what they were registered with', async () => {
    const feed = await service().feed(MANAGER, {});
    const c = feed.find((p: Row) => p.id === 'au-a1');
    expect(c).toMatchObject({ title: 'Added a customer', customerName: 'Alal Neter', from: 'respond.io' });
    expect(c.facts).toEqual([
      { label: 'Phone', value: '+7 900 000 00 00' }, { label: 'Interested in', value: 'Unio Test' },
      { label: 'Came from', value: 'respond.io · WhatsApp' }, { label: 'Language', value: 'Rus' },
    ]);
  });

  it('an edit lists what changed from what, and no longer says "Changed status, note" over it', async () => {
    const svc = service([{
      id: 'a2', entity: 'booking', entityId: 'b1', action: 'update', userId: 'u-phak', user: { name: 'Phak', photoUrl: null }, createdAt: AT,
      metadata: { changes: ['status', 'note'], before: { status: 'open' }, after: { status: 'holding', note: 'Paid the booking fee' }, customerName: 'Ivan' },
    }]);
    const card = (await svc.feed(MANAGER, {})).find((p: Row) => p.id === 'au-a2');
    expect(card).toMatchObject({ title: 'Updated a booking', customerName: 'Ivan', from: 'Leads / Booking', description: '' });
    expect(card.facts).toEqual([{ label: 'Status', value: 'open → holding' }, { label: 'Note', value: 'Paid the booking fee' }]);
  });

  it('NEGATIVE - with respond.io hidden, no card says respond.io came in', async () => {
    process.env.RESPONDIO_HIDDEN = 'true';
    const feed = await service().feed(MANAGER, {});
    expect(feed.find((p: Row) => p.id === 'cr-r1')?.from).toBe('Customer page › General Note');
    expect(feed.find((p: Row) => p.id === 'bk-b1')?.from).toBe('Leads / Booking');
    expect(feed.find((p: Row) => p.id === 'au-a1')?.from).toBe('Lead Registration');
  });
});

describe('on screen', () => {
  const home = read('web', 'src', 'pages', 'HomePage.tsx');

  it('a card shows where it came from under its title, and its facts under the customer', () => {
    expect(home).toContain('<FeedFrom from={p.from} />');
    expect(home).toContain('<FeedFacts facts={p.facts} />');
    // the pieces are shared with an agency's History and a customer's notes (components/ActivityFacts)
    expect(home).toContain('const FeedFacts = ActivityFacts;');
    expect(home).toContain('const FeedFrom = ActivityFrom;');
    const shared = read('web', 'src', 'components', 'ActivityFacts.tsx');
    expect(shared).toMatch(/From \{from\}/);
    expect(shared).toContain("display: 'flex', flexWrap: 'wrap', columnGap: 1.75");
    expect(home.indexOf('<FeedFrom from={p.from} />')).toBeLessThan(home.indexOf('<FeedFacts facts={p.facts} />'));
  });

  it('the search finds a card by where it came from and by what was keyed in', () => {
    expect(home).toContain('p.from, ...(p.details ?? [])');
    expect(home).toContain('...(p.facts ?? []).map((f: FeedFact) => `${f.label} ${f.value}`)');
  });

  it('a longer description shows, with its lines', () => {
    expect(home).toContain("whiteSpace: 'pre-line', display: '-webkit-box', WebkitLineClamp: 5");
  });

  it('the window a card opens says where it came from too', () => {
    const dialog = read('web', 'src', 'components', 'FeedDetailDialog.tsx');
    expect(dialog).toContain('from?: string | null;');
    expect(dialog).toContain('From {data.from}');
    const svc = read('api', 'src', 'home', 'home.service.ts');
    for (const k of ["from: from({ kind: 'record', recordKind: r.kind, marks: { followUpReport: d.followUpReport, imported: d.imported } }", "from: from({ kind: 'task', sourceType: t.sourceType, type: t.type })",
      "from: from({ kind: 'booking', dataSource: b.dataSource }", "from: from({ kind: 'audit', entity: a.entity }"]) expect(svc).toContain(k);
  });

  it('NEGATIVE - no words of a chat are added: the owner kept chats as counts', () => {
    const rules = read('api', 'src', 'home', 'feed-facts.rules.ts');
    expect(rules).not.toMatch(/respondIoMessage|inboxMessage|inbox_messages|respondio_messages/);
  });
});
