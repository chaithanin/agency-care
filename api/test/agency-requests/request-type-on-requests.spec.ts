import { HelpRequestService } from '../../src/help-request/help-request.service';
import { AgencyRequestsService } from '../../src/agency-requests/agency-requests.service';
import { matchesQuery, toRow, withAgencyContact, type RequestRecord } from '../../src/agency-requests/agency-requests.rules';

/**
 * A General Request Support request with a type a manager added, details, urgency and who to
 * contact (owner, 2026-12-15), from the form to the Agency Requests list.
 */

type Row = Record<string, unknown>;
const NOW = new Date('2026-12-15T05:00:00.000Z');
const SELLER = { id: 'u-me', name: 'Me', email: 'me@x', role: 'sales', activeRole: 'sales', additionalRoles: [], isImpersonated: false } as never;
const BOSS = { id: 'u-boss', name: 'Boss', email: 'b@x', role: 'manager', activeRole: 'manager', additionalRoles: [], isImpersonated: false } as never;

// ─── making one ──────────────────────────────────────────────────────────────

function helpWorld(types: Row[] = []) {
  const made: Row[] = [];
  const prisma = {
    helpRequest: {
      count: async () => made.length,
      create: async ({ data }: { data: Row }) => { const r = { id: `hr${made.length + 1}`, ...data }; made.push(r); return r; },
      findMany: async () => made,
    },
    helpRequestEvent: { create: async () => null },
    agencyRequestType: {
      findUnique: async ({ where }: { where: { id: string } }) => types.find((t) => t.id === where.id) ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => types.filter((t) => where.id.in.includes(t.id as string)),
    },
    agency: { findUnique: async () => ({ name: 'World Class' }), findMany: async () => [{ id: 'ag-1', name: 'World Class' }] },
    user: { findMany: async () => [{ id: 'u-me', name: 'Me' }] },
    employee: { findFirst: async () => null },
  };
  const audit = { log: jest.fn(async () => null) };
  const realtime = { emitChange: jest.fn() };
  const gate = { isOn: async () => false };
  const line = { buildCard: jest.fn(() => ({})) };
  const svc = new HelpRequestService(prisma as never, audit as never, realtime as never, {} as never, {} as never, line as never, gate as never);
  return { svc, made, audit, line };
}

const base = { recipientType: 'user' as const, recipientUserId: 'u-handler', subject: 'Fix the signboard', agencyId: 'ag-1' };
const TYPES = [
  { id: 'sign', name: 'Signboard', retiredAt: null },
  { id: 'old', name: 'Old type', retiredAt: new Date('2026-12-01T00:00:00Z') },
];

describe('the form keeps the type, the urgency, the details and the contact', () => {
  it('a General Request Support request carries them', async () => {
    const { svc, made, audit, line } = helpWorld(TYPES);
    await svc.create(SELLER, {
      ...base, category: 'general_support', priority: 'urgent', description: 'The light is off',
      requestTypeId: 'sign', contactName: '  Khun  Nok ', contactPhone: ' 081 234 5678 ',
    });
    expect(made[0]).toMatchObject({
      category: 'general_support', priority: 'urgent', description: 'The light is off',
      requestTypeId: 'sign', contactName: 'Khun Nok', contactPhone: '081 234 5678',
    });
    expect(audit.log).toHaveBeenCalledWith('u-me', 'create', 'help_request', 'hr1', { after: expect.objectContaining({ requestType: 'Signboard' }) });
    // whoever is told about it sees the type and who to call
    const card = (line.buildCard.mock.calls[0] as unknown as [{ rows: { label: string; value: string }[] }])[0];
    expect(card.rows).toContainEqual(expect.objectContaining({ label: '🏷️ Category', value: 'General Support · Signboard' }));
    expect(card.rows).toContainEqual(expect.objectContaining({ label: '📞 Contact', value: 'Khun Nok · 081 234 5678' }));
  });

  it('without a type or a contact it is made exactly as before', async () => {
    const { svc, made } = helpWorld(TYPES);
    await svc.create(SELLER, { ...base, category: 'general_support' });
    expect(made[0]).toMatchObject({ requestTypeId: null, contactName: null, contactPhone: null, priority: 'normal' });
  });

  it('a retired type, an unknown one, or a type on another category is refused before anything is made', async () => {
    const { svc, made } = helpWorld(TYPES);
    await expect(svc.create(SELLER, { ...base, category: 'general_support', requestTypeId: 'old' })).rejects.toThrow('"Old type" has been retired');
    await expect(svc.create(SELLER, { ...base, category: 'general_support', requestTypeId: 'nope' })).rejects.toThrow('does not exist');
    await expect(svc.create(SELLER, { ...base, category: 'closing_assistance', requestTypeId: 'sign' })).rejects.toThrow('only for General Request Support');
    expect(made).toHaveLength(0);
  });

  it('a phone with no number in it is refused; another category ignores the contact as it always has', async () => {
    const { svc, made } = helpWorld(TYPES);
    await expect(svc.create(SELLER, { ...base, category: 'general_support', contactPhone: 'ask the owner' })).rejects.toThrow('needs a number');
    await svc.create(SELLER, { ...base, category: 'closing_assistance', contactName: 'Nok', contactPhone: '0812' });
    expect(made[0]).toMatchObject({ contactName: null, contactPhone: null, requestTypeId: null });
  });

  it('the list and the request itself name the type', async () => {
    const { svc } = helpWorld(TYPES);
    await svc.create(SELLER, { ...base, category: 'general_support', requestTypeId: 'sign' });
    const [row] = await svc.list(SELLER, { category: 'general_support' });
    expect(row).toMatchObject({ requestTypeId: 'sign', requestTypeName: 'Signboard' });
  });
});

// ─── the Agency Requests list ────────────────────────────────────────────────

const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const rec = (over: Partial<RequestRecord> = {}): RequestRecord => ({
  kind: 'support', id: 'h1', requestNo: 'HR-1', agencyId: 'ag-x', agencyName: 'World Class', agencyCode: 'WC',
  what: 'Fix the signboard', stage: 'pending', stageLabel: 'Pending', asked: true,
  askedBy: { name: 'Nok', userId: 'u-nok' }, answer: { people: [], group: null }, answerKeys: [],
  createdAt: ago(1), openedAt: ago(1), closedAt: null, priority: 'normal', dueAt: null, dueWhat: null,
  fileCount: 0, path: '/help-requests?id=h1', canOpen: true, searchText: '', historyIds: ['h1'],
  ...over,
});

describe('who to contact, on the list', () => {
  const contact = { name: 'Agency Owner', phone: '038 000 000' };

  it('the contact kept on the request comes first', () => {
    const r = withAgencyContact(rec({ contactName: 'Khun Nok', contactPhone: null }), contact, { all: true, agencyIds: new Set() });
    expect(r).toMatchObject({ contactName: 'Khun Nok', contactPhone: null, contactFrom: 'request' });
  });

  it('else the agency\'s own - to somebody who may see the agency, and to nobody else', () => {
    expect(withAgencyContact(rec(), contact, { all: false, agencyIds: new Set(['ag-x']) }))
      .toMatchObject({ contactName: 'Agency Owner', contactPhone: '038 000 000', contactFrom: 'agency' });
    expect(withAgencyContact(rec(), contact, { all: true, agencyIds: new Set() })).toMatchObject({ contactFrom: 'agency' });
    // answering a request does not open the agency's record
    expect(withAgencyContact(rec(), contact, { all: false, agencyIds: new Set(['ag-other']) }))
      .toMatchObject({ contactFrom: null });
    expect(withAgencyContact(rec({ agencyId: null }), contact, { all: true, agencyIds: new Set() }).contactName).toBeUndefined();
  });

  it('the search finds a request by its type, its details and its contact', () => {
    const r = rec({ typeName: 'Signboard', details: 'The light is off', contactName: 'Khun Nok', contactPhone: '0812345678' });
    expect(matchesQuery(r, 'signboard')).toBe(true);
    expect(matchesQuery(r, 'light off')).toBe(true);
    expect(matchesQuery(r, 'nok 0812')).toBe(true);
    // without them the same words find nothing
    expect(matchesQuery(rec(), 'light off')).toBe(false);
    expect(matchesQuery(rec(), 'nok 0812')).toBe(false);
  });

  it('the row the page gets carries them; the access fields stay behind', () => {
    const row = toRow(rec({ typeId: 'sign', typeName: 'Signboard', details: 'd', contactName: 'N', contactPhone: '1', contactFrom: 'request' }), NOW);
    expect(row).toMatchObject({ typeId: 'sign', typeName: 'Signboard', details: 'd', contactName: 'N', contactPhone: '1', contactFrom: 'request' });
    expect(row).not.toHaveProperty('answerKeys');
  });
});

function listDb(help: Row[], sightAgencies: string[], agencyContacts: Row[]) {
  const asked: Row[] = [];
  return {
    asked,
    employee: { findFirst: async () => ({ id: 'e-me', position: 'sales', teamId: null }), findMany: async () => [] },
    customerLead: { findMany: async () => [] },
    agency: {
      findMany: async (args: { select?: Row }) => {
        if (args.select && Object.keys(args.select).length === 1) return sightAgencies.map((id) => ({ id }));
        if (args.select && 'contactName' in args.select) { asked.push(args); return agencyContacts; }
        return [{ id: 'ag-mine', name: 'Mine Co', code: 'M1' }, { id: 'ag-x', name: 'Other Co', code: 'X1' }];
      },
    },
    user: { findMany: async () => [{ id: 'u-me', name: 'Me' }, { id: 'u-other', name: 'Other' }] },
    team: { findMany: async () => [] },
    agencyRequestType: { findMany: async () => [{ id: 'sign', name: 'Signboard' }] },
    helpRequest: { findMany: async () => help },
    $queryRaw: async () => [],
  };
}
const sightOf = (all: boolean) => ({
  sightFor: async () => (all ? { all: true } : { all: false, employeeIds: ['e-me'], userIds: ['u-me'], teamIds: [], dealLeadIds: [], dealAgencyIds: [] }),
});
const help = (id: string, over: Row = {}): Row => ({
  id, requestNo: `HR-${id}`, requesterId: 'u-me', category: 'general_support', priority: 'urgent', recipientType: 'role',
  recipientRole: 'closer', recipientTeamId: null, recipientUserId: null, subject: `Help ${id}`, description: 'The light is off',
  attachments: [], agencyId: 'ag-mine', status: 'pending', acceptedById: null, completedAt: null, rejectReason: null, slaDueAt: null,
  createdAt: ago(3), updatedAt: ago(3), requestTypeId: null, contactName: null, contactPhone: null, ...over,
});

describe('the Agency Requests list, end to end', () => {
  it('a support row is called by its type, with its details, urgency, opened date and contact', async () => {
    const db = listDb([help('typed', { requestTypeId: 'sign', contactName: 'Khun Nok', contactPhone: '0812' })], ['ag-mine'], []);
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const [row] = (await svc.list(SELLER, { kind: 'support' })).rows;
    expect(row).toMatchObject({
      kind: 'support', typeId: 'sign', typeName: 'Signboard', details: 'The light is off', urgency: 'urgent',
      contactName: 'Khun Nok', contactPhone: '0812', contactFrom: 'request',
    });
    expect(new Date(row.createdAt).getTime()).toBe(ago(3).getTime());
    // nothing to look up: the request has its own contact
    expect(db.asked).toHaveLength(0);
  });

  it('a request without a contact shows the agency\'s, read only for agencies in sight', async () => {
    const db = listDb([help('mine'), help('theirs', { agencyId: 'ag-x', requesterId: 'u-me' })], ['ag-mine'],
      [{ id: 'ag-mine', contactName: null, managerName: 'Khun Manager', ownerName: 'Owner', phone: '038 111' }]);
    const svc = new AgencyRequestsService(db as never, sightOf(false) as never);
    const rows = (await svc.list(SELLER, { kind: 'support' })).rows;
    expect(rows.find((r) => r.id === 'mine')).toMatchObject({ contactName: 'Khun Manager', contactPhone: '038 111', contactFrom: 'agency' });
    // made by them about another agency: they see the request, not that agency's phone
    expect(rows.find((r) => r.id === 'theirs')).toMatchObject({ contactFrom: null });
    expect((db.asked[0] as { where: { id: { in: string[] } } }).where.id.in).toEqual(['ag-mine']);
  });

  it('a request type that cannot be read leaves the row as General support, never fails the list', async () => {
    const db = listDb([help('typed', { requestTypeId: 'sign' })], ['ag-mine'], []);
    (db as unknown as { agencyRequestType: unknown }).agencyRequestType = { findMany: async () => { throw new Error('relation does not exist'); } };
    const svc = new AgencyRequestsService(db as never, sightOf(true) as never);
    const out = await svc.list(BOSS, { kind: 'support' });
    expect(out.failed).toEqual([]);
    expect(out.rows[0]).toMatchObject({ typeId: 'sign', typeName: null });
  });
});
