import {
  CONTACT_SOURCES_SQL, CREATING_SINCE_SQL, FACTS_SQL, FIRST_ANSWERS_SQL, GIVE_SELLERS_SQL, NEXT_CONTACTS_SQL, SAVE_CONTACTS_SQL, SAVE_MESSAGES_SQL, SELLER_OF_CONTACT_SQL,
} from '../../src/respondio/respondio-store';

/**
 * The tables the respond.io sync uses, in memory, so a test can stop a run anywhere and start another
 * on the same data. Transactions wait for each other, as the advisory lock makes them.
 */
type Row = Record<string, any>;
export interface FakeDb {
  prisma: any; contacts: Map<number, Row>; messages: Map<string, Row>; links: Map<number, Row>; leads: Row[]; runs: Row[]; sellerOf: Map<number, string>; channelOf: Map<number, string>; writes: string[];
}

export function fakeDb(leads: Row[] = []): FakeDb {
  const d: FakeDb = { prisma: null, contacts: new Map(), messages: new Map(), links: new Map(), leads, runs: [], sellerOf: new Map(), channelOf: new Map(), writes: [] };
  const incoming = (id: number) => [...d.messages.values()].filter((m) => m.contact_id === id && m.traffic === 'incoming' && m.sent_at).map((m) => new Date(m.sent_at)).sort((a, b) => +a - +b);
  const save = (into: Map<any, Row>, rows: Row[], keep: string[]) => rows.filter((r) => {
    const was = into.get(r.id);
    const next = { ...was, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null && keep.includes(k) ? was?.[k] ?? null : v])) };
    if (was && JSON.stringify({ ...was }, bigint) === JSON.stringify(next, bigint)) return false;
    into.set(r.id, next);
    return true;
  }).map((r) => ({ id: String(r.id) }));
  const raw = async (sql: string, ...p: any[]): Promise<any> => {
    switch (sql) {
      case SAVE_CONTACTS_SQL: return save(d.contacts, JSON.parse(p[0]), ['remote_created_at']);
      case SAVE_MESSAGES_SQL: return save(d.messages, JSON.parse(p[0]), ['channel_id', 'text', 'subject', 'status', 'sent_at']);
      case NEXT_CONTACTS_SQL:
        return [...d.contacts.values()].sort((a, b) => +(a.checked ?? 0) - +(b.checked ?? 0) || b.id - a.id).slice(0, p[1])
          .map((c) => ({ id: c.id, through: c.through == null ? null : String(c.through), cursor: c.cursor ?? null, newest: c.newest == null ? null : String(c.newest) }));
      case FACTS_SQL:
        return p[0].filter((id: number) => incoming(id).length).map((id: number) => ({ id, first_in_at: incoming(id)[0], last_in_at: incoming(id).pop(), first_answer_at: null, channel_name: 'LINE OA', channel_source: d.channelOf.get(id) ?? 'line' }));
      case SELLER_OF_CONTACT_SQL: return p[0].filter((id: number) => d.sellerOf.has(id)).map((id: number) => ({ id, employee_id: d.sellerOf.get(id) }));
      case CREATING_SINCE_SQL: return [{ at: d.runs.filter((r) => r.detail?.creates === true).map((r) => r.startedAt).sort((a, b) => +a - +b)[0] ?? null }];
      case FIRST_ANSWERS_SQL: case GIVE_SELLERS_SQL: case CONTACT_SOURCES_SQL: return [];
      default: throw new Error(`unexpected SQL: ${sql.slice(0, 80)}`);
    }
  };
  const stored = (c: Row) => ({
    id: c.id, firstName: c.first_name, lastName: c.last_name, phone: c.phone, email: c.email, lifecycle: c.lifecycle, status: c.status, tags: c.tags ?? [], blocked: c.blocked,
    assigneeId: c.assignee_id, assigneeName: c.assignee_name, remoteCreated: c.remote_created_at ? new Date(c.remote_created_at) : null, messagesThrough: c.through ?? null,
  });
  const nothing = { findMany: async () => [], upsert: async () => ({}) };
  let last: Promise<unknown> = Promise.resolve();
  d.prisma = {
    migrationsDone: true,
    $queryRawUnsafe: raw,
    $executeRawUnsafe: async () => 1,
    $transaction: (work: (tx: any) => Promise<unknown>) => { const mine = last.then(() => work(d.prisma)); last = mine.catch(() => undefined); return mine; },
    respondIoChannel: nothing, respondIoContactChannel: nothing, respondIoUser: nothing, respondIoCustomField: nothing,
    agency: { findMany: async () => [] }, agencyStaff: { findMany: async () => [] }, employee: { findMany: async () => [] },
    respondIoSyncRun: {
      findFirst: async ({ where }: any) => d.runs.find((r) => !r.finishedAt && r.startedAt > where.startedAt.gt) ?? null,
      create: async ({ data }: any) => { const r = { id: `run${d.runs.length + 1}`, ...data, detail: { ...data.detail } }; d.runs.push(r); return r; },
      update: async ({ where, data }: any) => Object.assign(d.runs.find((r) => r.id === where.id)!, data),
    },
    respondIoContact: {
      count: async () => [...d.contacts.values()].filter((c) => c.through == null).length,
      groupBy: async () => [...new Set([...d.contacts.values()].map((c) => c.lifecycle))].map((l) => ({ lifecycle: l, _count: { _all: [...d.contacts.values()].filter((c) => c.lifecycle === l).length } })),
      findUnique: async ({ where }: any) => (d.contacts.has(where.id) ? stored(d.contacts.get(where.id)!) : null),
      findMany: async ({ where }: any) => [...d.contacts.values()].filter((c) => !d.links.has(c.id) && (!where.id || where.id.in.includes(c.id))).map(stored),
      update: async ({ where, data }: any) => {
        const c = d.contacts.get(where.id)!;
        c.through = data.messagesThrough; c.cursor = data.messagesCursor; c.newest = data.messagesNewest;
        if (data.messagesCheckedAt) c.checked = data.messagesCheckedAt;
      },
    },
    respondIoContactLink: {
      findMany: async ({ where }: any) => where.respondIoContactId.in.filter((id: number) => d.links.has(id)).map((id: number) => ({ respondIoContactId: id })),
      create: async ({ data }: any) => {
        if (d.links.has(data.respondIoContactId)) throw new Error('P2002: this contact has a link');
        d.links.set(data.respondIoContactId, data);
      },
    },
    customerLead: {
      findMany: async () => d.leads.map((l) => ({ phone: null, mobile: null, email: null, externalRecordId: null, ...l })),
      create: async ({ data }: any) => { await null; const l = { id: `new${d.leads.length + 1}`, ...data }; d.leads.push(l); return l; },
    },
  };
  return d;
}
const bigint = (_k: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v);
