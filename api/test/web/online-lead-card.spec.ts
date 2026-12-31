import { readFileSync } from 'fs';
import { join } from 'path';
import { leadLines, type LeadFields } from '../../../web/src/pages/online-sale/onlineLeads';
import { recordDataAsSent, said, saysNothing, withoutNothingSent } from '../../src/customer-lead/nothing-sent.rules';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { OnlineQueueService } from '../../src/online-sale/online-queue.service';

/**
 * Online Leads on a phone (owner, 2026-12-29, with a phone screenshot of the list: "Please fix this page
 * also to be visual better understanding more smart view"). Each lead was the table's cells laid out by
 * number, and read:
 *
 *     Picx Jinaxc                                   [ ] [Created in Agency Care]
 *     null · null                                       respond.io
 *     Interested in City Garden Olympus Condominium
 *     null
 *     Arrived 28 Dec 2026, 10:44   [No seller yet]  Waiting 33 h for a seller
 *                                                       [Contacted]  History
 *     [Never contacted] [No appointment yet]  Not contacted yet
 *     Note · December 28, 2026, 10:44
 *     From respond.io AI Agent. Buyer type: null. respond.io contact id: 612819760
 *     Next plan / Nothing planned
 *
 * Two faults: the word "null" where a value is missing, and a lead scattered over the screen. Now a
 * phone shows each lead as one card, read from top to bottom, and nothing on it says "null"; the server
 * no longer saves the word when respond.io's AI Agent sends it. The records saved before are not changed.
 */
const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const DIR = ['web', 'src', 'pages', 'online-sale'];
const ROW = read(...DIR, 'OnlineLeadRow.tsx');
const PAGE = read(...DIR, 'OnlineLeadsPage.tsx');
const HISTORY = read(...DIR, 'LeadHistoryDialog.tsx');
const CARD = ROW.slice(ROW.indexOf('function PhoneLead('), ROW.indexOf('export default function OnlineLeadRow'));
const TABLE_ROW = ROW.slice(ROW.indexOf('export default function OnlineLeadRow'));
const NOTE = 'From respond.io AI Agent. Buyer type: null. respond.io contact id: 612819760';

describe('a lead on a phone is one card', () => {
  it('the page asks once whether it is a phone, at the width the table turns into cards, and tells every row', () => {
    expect(PAGE).toContain("const phone = useMediaQuery((t: Theme) => t.breakpoints.down('sm'), { noSsr: true });");
    expect(PAGE).toContain('<OnlineLeadRow key={it.id} it={it} phone={phone} ');
    // the loading rows still have seven cells, laid out by number; the cards get room around them
    expect(PAGE).toContain('const PHONE = phoneCards(2, 6);');
    expect(PAGE).toContain("[t.breakpoints.down('sm')]: PHONE_LIST");
  });

  it('on a phone the row is one cell over the whole table, holding the card', () => {
    expect(TABLE_ROW).toContain("if (phone) {\n    return (\n      <TableRow selected={picked}>\n        <TableCell colSpan={ROW_CELLS}><PhoneLead {...props} /></TableCell>");
  });

  it('the card reads from top to bottom: who, reach, status, talk, plan, actions', () => {
    const parts = [
      '<Checkbox', '<NameLink it={it} />', '<FromLines lines={lines} />', 'label={originLabel(it.origin)}',
      '<CustomerFacts lines={lines} />',
      '<Box sx={STATUS_BAND}>', '<PartLabel>Arrived</PartLabel><Arrival it={it} />', '<PartLabel>Seller</PartLabel><Sellers it={it} />',
      '<Contacts it={it} query={query} />',
      '<NextPlan it={it} label={<PartLabel>Next plan</PartLabel>} />',
      '>Contacted</Button>', '>History</Button>',
    ];
    const at = parts.map((p) => CARD.indexOf(p));
    expect(parts.filter((_, i) => at[i] < 0)).toEqual([]);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('the tick box, the name and the origin chip are one header line; the chip never squeezes the name out', () => {
    const header = CARD.slice(CARD.indexOf('<Stack direction="row" alignItems="flex-start"'), CARD.indexOf('<CustomerFacts'));
    expect(header).toContain('<Checkbox size="small" checked={picked} onChange={onPick}');
    expect(header).toContain('<Box sx={{ flex: 1, minWidth: 0 }}>');
    expect(header).toMatch(/<Chip size="small" label=\{originLabel\(it\.origin\)\} sx=\{\{ \.\.\.WRAPS, mt: 0, maxWidth: '45%', flexShrink: 0 \}\} \/>/);
  });

  it('the arrival and the seller share one band, side by side where there is room', () => {
    expect(ROW).toContain("display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))'");
    expect(ROW).toContain("bgcolor: 'action.hover'");
  });

  it('the two buttons are a row at the bottom, each half the width', () => {
    const actions = CARD.slice(CARD.indexOf('<Stack direction="row" gap={1}>'));
    expect(actions).toContain('<Button fullWidth variant="outlined" onClick={onContacted} aria-label={`Record a contact with ${it.name}`}>Contacted</Button>');
    expect(actions).toContain('<Button fullWidth onClick={onHistory} aria-label={`History of ${it.name}`}>History</Button>');
  });

  it('the card has every part the wide row has; the wide table keeps its seven columns', () => {
    for (const part of ['<NameLink', '<CustomerFacts', '<FromLines', 'originLabel(it.origin)', '<Arrival', '<Sellers', '<Contacts', '<NextPlan', '>Contacted<', '>History<', '<Checkbox']) {
      expect([part, TABLE_ROW.includes(part), CARD.includes(part)]).toEqual([part, true, true]);
    }
    const wide = TABLE_ROW.slice(TABLE_ROW.indexOf('const lines = leadLines(it);'));
    expect(wide.match(/<TableCell\b/g)).toHaveLength(7);
    expect(ROW).toContain('export const ROW_CELLS = 7;');
    const head = PAGE.slice(PAGE.indexOf('<TableHead>'), PAGE.indexOf('</TableHead>'));
    expect(head.match(/<TableCell\b/g)).toHaveLength(7);
  });

  it('sellers keep their faces on the card and in the table', () => {
    const sellers = ROW.slice(ROW.indexOf('function Sellers('), ROW.indexOf('function Assignment('));
    expect(sellers.match(/<StaffName /g)).toHaveLength(3);
  });

  it('the next plan shows even when the last contacts could not be read', () => {
    const contacts = ROW.slice(ROW.indexOf('function Contacts('), ROW.indexOf('function NextPlan('));
    expect(contacts).not.toContain('NextStep');
    expect(contacts).toContain('<JourneyChips it={it} />\n      {/* not read is not "never contacted"');
  });
});

describe('nothing on the card says "null"', () => {
  const lead = (o: Partial<LeadFields> = {}): LeadFields => ({
    phone: null, mobile: null, email: null, nationality: null, project: null, source: null, campaign: null, leadForm: null, respondIo: null, ...o,
  });

  it('the screenshot\'s first lead: no "null · null", no line of "null", the project and the source kept', () => {
    expect(leadLines(lead({ phone: 'null', email: 'null', nationality: 'null', project: 'City Garden Olympus Condominium', source: 'respond.io' })))
      .toEqual({ reach: '', from: 'respond.io', project: 'City Garden Olympus Condominium', nationality: null, stage: null });
  });
  it('the second lead: no "Interested in null"', () => {
    expect(leadLines(lead({ phone: 'null', email: 'null', nationality: 'null', project: 'null' }))).toMatchObject({ reach: '', project: null, nationality: null });
  });
  it('a phone of "null" leaves the mobile its place; real values as before', () => {
    expect(leadLines(lead({ phone: 'null', mobile: '081 234 5678', email: 'nina@mail.com' })).reach).toBe('081 234 5678 · nina@mail.com');
    expect(leadLines(lead({ phone: '02 111 2222', mobile: '081 234 5678' })).reach).toBe('02 111 2222');
    expect(leadLines(lead({ nationality: 'Thai', project: 'Unio' }))).toMatchObject({ nationality: 'Thai', project: 'Unio' });
  });
  it('the source, campaign and form: "undefined" and repeats out; the respond.io stage too', () => {
    expect(leadLines(lead({ source: 'Facebook', campaign: 'undefined', leadForm: 'Facebook' })).from).toBe('Facebook');
    expect(leadLines(lead({ respondIo: { stage: 'null' } })).stage).toBeNull();
    expect(leadLines(lead({ respondIo: { stage: 'New Lead' } })).stage).toBe('New Lead');
  });

  it('the row and the card print no field as it was saved: every one goes through leadLines or shown', () => {
    expect(ROW).not.toMatch(/\{\s*it\.(?:phone|mobile|email|project|nationality|source|campaign|leadForm)\b/);
    expect(ROW).not.toMatch(/it\.(?:phone|mobile|email|project|nationality|source|campaign|leadForm)\s*(?:\|\||&&|,)/);
    expect(ROW).not.toContain('it.respondIo?.stage');
    expect(ROW.match(/it\.ownerName/g)).toEqual(['it.ownerName']);
    expect(ROW).toContain('const typed = shown(it.ownerName);');
  });

  it('the note\'s words lose "Buyer type: null.", on the card, in the table and in the History', () => {
    expect(ROW).toContain('<WrittenReport text={withoutEmptyFields(l.words?.text)} query={query} fontSize={16} lines={3} />');
    expect(ROW).toContain('<WrittenReport text={withoutEmptyFields(l.found.text)} query={query} fontSize={16} lines={3} />');
    expect(ROW).not.toMatch(/text=\{l\.(?:words\?|found)\.text\}/);
    expect(HISTORY).toContain('{withoutEmptyFields(e.text) && <WrittenReport text={withoutEmptyFields(e.text)} fontSize={15} lines={4} />}');
  });
});

describe('the server no longer saves the word "null" (customer-lead/nothing-sent.rules.ts)', () => {
  it('only "null" and "undefined" say nothing; a blank, a dash and a value are kept', () => {
    expect(['null', ' NULL ', 'undefined'].map(saysNothing)).toEqual([true, true, true]);
    expect(['', ' ', '-', 'N/A', 'Nullarbor', null, undefined, 0].map(saysNothing)).toEqual([false, false, false, false, false, false, false, false]);
    expect([said(' Unio '), said('null'), said(' '), said(null), said(5)]).toEqual(['Unio', null, null, null, null]);
  });

  it('the fields sent as "null" are left out, a list loses its "null" entries, a blank stays (a form clears with it)', () => {
    expect(withoutNothingSent({
      name: 'Picx Jinaxc', phone: 'null', email: 'NULL', nationality: ' undefined ', interestedIn: 'null',
      interestedProjects: ['null', 'City Garden Olympus Condominium'], note: '', source: 'respond.io', ownerIds: [],
    })).toEqual({ name: 'Picx Jinaxc', interestedProjects: ['City Garden Olympus Condominium'], note: '', source: 'respond.io', ownerIds: [] });
    expect(withoutNothingSent(null)).toBeNull();
    expect(withoutNothingSent(['null'])).toEqual(['null']);
  });

  it('respond.io\'s Details lose "Buyer type: null."; what a person typed, and anybody else\'s Details, are kept as written', () => {
    expect(recordDataAsSent({ description: NOTE, callOutcome: 'null', followUpDate: 'undefined', conversationType: 'Chat' }))
      .toEqual({ description: 'From respond.io AI Agent. respond.io contact id: 612819760', conversationType: 'Chat' });
    expect(recordDataAsSent({ note: 'Buyer type: null. Called back.' })).toEqual({ note: 'Buyer type: null. Called back.' });
    expect(recordDataAsSent({ description: 'Budget: null.' })).toEqual({ description: 'Budget: null.' });
  });

  // the routes respond.io's AI Agent calls, on a stand-in database
  const manager = { id: 'u-rio', role: 'manager' } as never;
  const build = () => {
    const saved: { created?: Record<string, unknown>; updated?: Record<string, unknown>; record?: Record<string, any> } = {};
    const prisma = {
      customerLead: {
        findUnique: async () => ({ id: 'c1', name: 'Picx Jinaxc', phone: '081 234 5678', nationality: null, status: 'active' }),
        findFirst: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) => { saved.created = data; return { id: 'c9', ...data }; },
        update: async ({ data }: { data: Record<string, unknown> }) => { saved.updated = data; return { id: 'c1', name: 'Picx Jinaxc', ...data }; },
      },
      customerRecord: { create: async ({ data }: { data: Record<string, any> }) => { saved.record = data; return { id: 'r1', ...data }; } },
      employee: { findFirst: async () => null },
    };
    const svc = new CustomerLeadService(prisma as never, {} as never, { log: async () => {} } as never, {} as never, { emit: () => {} } as never, undefined);
    (svc as unknown as { checkDuplicate: unknown }).checkDuplicate = async () => ({ blocked: false });
    return { svc, saved };
  };

  it('a new customer sent with "null" fields is saved without them', async () => {
    const { svc, saved } = build();
    await svc.create({ firstName: 'Picx', lastName: 'Jinaxc', phone: 'null', email: 'null', nationality: 'null', interestedIn: 'null', interestedProjects: ['City Garden Olympus Condominium'], source: 'respond.io' });
    expect(saved.created).toMatchObject({ name: 'Picx Jinaxc', interestedProjects: ['City Garden Olympus Condominium'], source: 'respond.io' });
    for (const k of ['phone', 'email', 'nationality', 'interestedIn']) expect([k, k in (saved.created ?? {})]).toEqual([k, false]);
  });

  it('an edit sent with "null" leaves the field as it was, and saves the rest', async () => {
    const { svc, saved } = build();
    await svc.update('c1', { phone: 'null', nationality: 'Thai' }, manager);
    expect(saved.updated).toEqual({ nationality: 'Thai' });
  });

  it('a note is saved without "Buyer type: null.", and a follow-up date of "null" is no date', async () => {
    const { svc, saved } = build();
    await svc.createRecord('c1', 'u-rio', { kind: 'conversation', data: { description: NOTE, followUpDate: 'null' } }, manager);
    expect(saved.record).toMatchObject({ kind: 'conversation', data: { description: 'From respond.io AI Agent. respond.io contact id: 612819760' }, dueDate: undefined });
    expect(saved.record?.data).not.toHaveProperty('followUpDate');
  });
});

describe('the list sends the first project that says something', () => {
  const lead = (id: string, o = {}) => ({
    id, name: id, phone: null, mobile: null, email: null, source: null, onlineChannel: null, dataSource: null, nationality: null, status: 'active', reportStatus: null, ownerIds: [], ownerName: null,
    createdAt: new Date('2026-12-28T03:44:00Z'), originalCreatedAt: null, importedAt: null, responseDueAt: null, firstContactedAt: null, lastContactedAt: null, nextFollowUpAt: null,
    interestedIn: null, interestedProjects: [], qualProject: null, ...o,
  });
  const list = (rows: any[], records: any[] = []) => {
    const prisma: any = {
      $queryRawUnsafe: async (sql: string) => (sql.includes('json_build_object(') ? [{ counts: { lead_all: rows.length }, ids: rows.map((r) => r.id) }] : []),
      customerLead: { findMany: async () => rows }, customerRecord: { findMany: async () => records },
      employee: { findMany: async () => [] }, respondIoContact: { count: async () => 0 },
      ...Object.fromEntries(['conversationLog', 'officeVisit', 'callHistory', 'waMessage', 'appointment', 'booking', 'dealStage', 'auditLog', 'task', 'dealFollowUp', 'user']
        .map((m) => [m, { findMany: async () => [], findFirst: async () => null, findUnique: async () => null }])),
    };
    return new OnlineQueueService(prisma, { viewer: async () => ({ employeeId: null }) } as never)
      .queue({ id: 'u', role: 'manager', activeRole: 'manager' } as never, { view: 'all' });
  };

  it('an "Interested in" of "null" leaves the qualified project its place; a list of "null" is none', async () => {
    const r = await list([
      lead('a', { interestedIn: 'null', qualProject: 'Lumpini Place' }),
      lead('b', { interestedProjects: ['null', 'City Garden Olympus Condominium'] }),
      lead('c', { interestedProjects: ['null'], interestedIn: 'undefined' }),
    ]);
    expect(r.items.map((i) => i.project)).toEqual(['Lumpini Place', 'City Garden Olympus Condominium', null]);
  });

  it('a campaign or a form saved as "null" is none; the ad has its place', async () => {
    const r = await list([lead('a')], [{ customerLeadId: 'a', kind: 'attribution', data: { campaign: 'null', ad: 'Ad 7', leadForm: 'null' } }]);
    expect(r.items[0]).toMatchObject({ campaign: 'Ad 7', leadForm: null });
  });
});
