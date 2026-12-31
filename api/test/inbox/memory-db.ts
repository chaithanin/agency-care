/**
 * A small database in memory that answers the Prisma calls the Unified Inbox makes, so its tests run the
 * real services and the real filters. It reads `where` the way Postgres would: a comparison with an empty
 * field is never true. An operator it does not know is an error, not a match.
 */
import { ALL_CHATS_SQL, ASSIGNED_HERE_SQL, CHATS_OF_CONTACTS_SQL, CONTACTS_SINCE_SQL } from '../../src/inbox/inbox-respondio.rules';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
type Relation = { table: string; from: string; to: string; many?: boolean };

const RELATIONS: Record<string, Record<string, Relation>> = {
  inboxConversation: { customer: { table: 'customerLead', from: 'customerLeadId', to: 'id' } },
  employee: { user: { table: 'user', from: 'userId', to: 'id' } },
  user: { employee: { table: 'employee', from: 'id', to: 'userId' } },
  auditLog: { user: { table: 'user', from: 'userId', to: 'id' } },
  task: { assignedTo: { table: 'employee', from: 'assignedToId', to: 'id' }, agency: { table: 'agency', from: 'agencyId', to: 'id' } },
  lineContact: { roles: { table: 'lineContactRole', from: 'id', to: 'contactId', many: true } },
  // the agencies a seller sees (common/customer-sight.ts)
  agency: { assignments: { table: 'agencyAssignment', from: 'id', to: 'agencyId', many: true } },
};
const UNIQUE: Record<string, string[][]> = {
  inboxConversation: [['channel', 'accountId', 'contactId']], inboxMessage: [['externalId']], inboxFile: [['messageId']], inboxCard: [['pipelineId', 'subjectKey']],
  waMessage: [['wamid']], task: [['sourceType', 'sourceId']], lineProfile: [['accountId', 'userId']],
};
const DEFAULTS: Record<string, () => Row> = {
  inboxConversation: () => ({
    name: null, pictureUrl: null, contactType: 'unknown', customerLeadId: null, agencyId: null, employeeId: null, assigneeId: null, status: 'open', resolvedAt: null, resolvedById: null,
    reopenedAt: null, followUpAt: null, labels: [], blockedAt: null, deletedAt: null, lastInAt: null, lastText: null, lastDirection: 'in', groupKind: null, leftAt: null, department: null,
  }),
  inboxMessage: () => ({ externalId: null, type: 'text', text: null, status: null, sentById: null, raw: null, senderId: null, senderName: null }),
  lineAccount: () => ({
    section: 'other', building: null, channelId: null, botUserId: null, botName: null, basicId: null, pictureUrl: null, secretCipher: null, tokenCipher: null, enabled: false,
    lastCheckedAt: null, lastCheckOk: null, lastCheckMessage: null, lastEventAt: null, createdById: null, updatedById: null,
  }),
  lineProfile: () => ({ displayName: null, pictureUrl: null }),
  inboxCard: () => ({ customerLeadId: null, conversationId: null, stageAt: new Date() }),
  waMessage: () => ({ type: 'text', text: null, status: null, sentById: null, customerLeadId: null, raw: null }),
  customerLead: () => ({
    phone: null, mobile: null, email: null, status: 'active', primaryType: 'lead', ownerIds: [], ownerName: null, nextFollowUpAt: null, interestedIn: null, interestedProjects: [],
    leadType: 'online', dataScope: 'operational', firstContactedAt: null, externalRecordId: null,
  }),
  task: () => ({ status: 'pending', priority: 'medium', description: null, dueDate: null, dueTime: null, assigneeIds: [], agencyId: null, customerLeadId: null, sourceType: null, sourceId: null }),
  employee: () => ({ isActive: true, position: null, userId: null, lineUserId: null, teamId: null }),
  agencyAssignment: () => ({ isActive: true }),
  booking: () => ({ deletedAt: null, saleId: null, closerId: null, createdById: null, leadId: null, agencyId: null }),
  user: () => ({ isActive: true }),
  respondIoContact: () => ({
    firstName: null, lastName: null, phone: null, email: null, profilePic: null, lifecycle: null, status: 'open', assigneeId: null, blocked: false, syncedAt: new Date(), messagesCheckedAt: null,
  }),
  respondIoMessage: () => ({ channelId: null, traffic: 'incoming', type: 'text', text: null, payload: null, status: null, sentAt: null }),
  respondIoChannel: () => ({ name: null, source: null }),
  respondIoContactChannel: () => ({ name: null, source: null }),
  respondIoUser: () => ({ firstName: null, lastName: null, email: null }),
  respondIoContactLink: () => ({ customerLeadId: null, agencyId: null, linkedAt: new Date() }),
  respondIoSyncRun: () => ({ resource: 'all', ok: false, finishedAt: null, detail: null }),
};

// by its name: a copy made by structuredClone has the Date of another world under jest
const isDate = (v: unknown): v is Date => Object.prototype.toString.call(v) === '[object Date]';
const num = (v: unknown) => (isDate(v) ? v.getTime() : v);
const same = (a: unknown, b: unknown) => num(a) === num(b);
const empty = (v: unknown) => v === null || v === undefined;
const isFilter = (v: unknown): v is Row => !!v && typeof v === 'object' && !isDate(v) && !Array.isArray(v);

export class MemoryDb {
  readonly rows: Record<string, Row[]> = {};
  private seq = 0;
  [table: string]: any;

  constructor(seed: Record<string, Row[]> = {}) {
    const tables = new Set([...Object.keys(RELATIONS), ...Object.keys(UNIQUE), ...Object.keys(DEFAULTS), ...Object.keys(seed),
      'agency', 'inboxTaskLink', 'inboxPipeline', 'lineContactRole', 'customerRecord', 'metaAsset', 'attachment', 'inboxAccountDepartment']);
    for (const t of tables) { this.rows[t] = []; this[t] = this.model(t); }
    for (const [t, rows] of Object.entries(seed)) for (const r of rows) this.insert(t, r);
  }

  private insert(table: string, data: Row): Row {
    const now = new Date();
    const given = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
    const row: Row = { id: `${table}-${++this.seq}`, createdAt: now, updatedAt: now, ...(DEFAULTS[table]?.() ?? {}), ...given };
    for (const key of UNIQUE[table] ?? []) {
      if (key.every((k) => !empty(row[k])) && this.rows[table].some((r) => key.every((k) => same(r[k], row[k])))) throw Object.assign(new Error(`Unique constraint failed on ${table} (${key})`), { code: 'P2002' });
    }
    this.rows[table].push(row);
    return row;
  }

  private related(table: string, name: string, row: Row): Row | Row[] | null {
    const r = RELATIONS[table][name];
    const found = empty(row[r.from]) ? [] : this.rows[r.table].filter((x) => x[r.to] === row[r.from]);
    return r.many ? found : found[0] ?? null;
  }

  matches(table: string, row: Row, where: Row | undefined): boolean {
    return Object.entries(where ?? {}).every(([k, v]) => {
      if (v === undefined) return true;
      const all = (x: unknown) => (Array.isArray(x) ? x : [x]) as Row[];
      if (k === 'AND') return all(v).every((w) => this.matches(table, row, w));
      if (k === 'OR') return all(v).some((w) => this.matches(table, row, w));
      if (k === 'NOT') return all(v).every((w) => !this.matches(table, row, w));
      const rel = RELATIONS[table]?.[k];
      if (rel?.many) {
        if (Object.keys(v ?? {}).join() !== 'some') throw new Error(`Relation filter on ${k} must use "some"`);
        return (this.related(table, k, row) as Row[]).some((o) => this.matches(rel.table, o, v.some));
      }
      if (rel) {
        if (Object.keys(v ?? {}).join() !== 'is') throw new Error(`Relation filter on ${k} must use "is"`);
        // Prisma reads "is: null" from the id itself, when the id is on this row
        if (v.is === null) return empty(row[rel.from]);
        const other = this.related(table, k, row) as Row | null;
        return !!other && this.matches(rel.table, other, v.is);
      }
      if (k.includes('_') && isFilter(v)) return Object.entries(v).every(([kk, vv]) => same(row[kk], vv)); // a compound key
      return this.field(row[k], v, `${table}.${k}`);
    });
  }

  private field(have: any, want: any, where: string): boolean {
    if (want === null) return empty(have);
    if (!isFilter(want)) return !empty(have) && same(have, want);
    const low = (s: unknown) => (want.mode === 'insensitive' ? String(s).toLowerCase() : String(s));
    return Object.entries(want).every(([op, v]) => {
      switch (op) {
        case 'mode': return true;
        case 'equals': return !empty(have) && low(have) === low(v);
        case 'not': return v === null ? !empty(have) : !empty(have) && !same(have, v);
        case 'in': return !empty(have) && (v as unknown[]).some((x) => same(have, x));
        case 'notIn': return !empty(have) && !(v as unknown[]).some((x) => same(have, x));
        case 'lt': return !empty(have) && num(have)! < num(v)!;
        case 'lte': return !empty(have) && num(have)! <= num(v)!;
        case 'gt': return !empty(have) && num(have)! > num(v)!;
        case 'gte': return !empty(have) && num(have)! >= num(v)!;
        case 'startsWith': return !empty(have) && low(have).startsWith(low(v));
        case 'contains': return !empty(have) && low(have).includes(low(v));
        case 'has': return (have ?? []).includes(v);
        case 'hasSome': return (v as unknown[]).some((x) => (have ?? []).includes(x));
        case 'isEmpty': return ((have ?? []).length === 0) === v;
        default: throw new Error(`The memory database does not know "${op}" (${where})`);
      }
    });
  }

  private shape(table: string, row: Row, args: { select?: Row; include?: Row } = {}): Row {
    const rel = RELATIONS[table] ?? {};
    const out: Row = args.select ? {} : { ...row };
    for (const [k, v] of Object.entries({ ...(args.select ?? {}), ...(args.include ?? {}) })) {
      if (!v) continue;
      if (!rel[k]) { out[k] = row[k] ?? null; continue; }
      const other = this.related(table, k, row);
      const inner = (o: Row) => this.shape(rel[k].table, o, v === true ? {} : v);
      out[k] = Array.isArray(other) ? other.map(inner) : other && inner(other);
    }
    return structuredClone(out);
  }

  private model(table: string) {
    const all = () => this.rows[table];
    const find = (a: Row = {}) => {
      let rows = all().filter((r) => this.matches(table, r, a.where));
      const order = (Array.isArray(a.orderBy) ? a.orderBy : a.orderBy ? [a.orderBy] : []).map((o: Row) => Object.entries(o)[0]);
      // an empty value comes last going up and first going down, as in Postgres
      const rank = (v: unknown) => (empty(v) ? Infinity : num(v)) as any;
      rows = [...rows].sort((x, y) => { for (const [k, d] of order) { const p = rank(x[k]); const q = rank(y[k]); if (p !== q) return (p < q ? -1 : 1) * (d === 'desc' ? -1 : 1); } return 0; });
      if (a.distinct) rows = rows.filter((r, i) => rows.findIndex((x) => a.distinct.every((k: string) => same(x[k], r[k]))) === i);
      return rows.slice(a.skip ?? 0, a.take === undefined ? undefined : (a.skip ?? 0) + a.take);
    };
    // as in Prisma, an updatedAt that is written is the one kept
    const put = (row: Row, data: Row) => { for (const [k, v] of Object.entries(data)) if (v !== undefined) row[k] = v; row.updatedAt = data.updatedAt ?? new Date(); return row; };
    const must = (a: Row) => { const row = find(a)[0]; if (!row) throw Object.assign(new Error(`No ${table} to change`), { code: 'P2025' }); return row; };
    return {
      findMany: async (a: Row = {}) => find(a).map((r) => this.shape(table, r, a)),
      findFirst: async (a: Row = {}) => { const r = find({ ...a, take: 1 })[0]; return r ? this.shape(table, r, a) : null; },
      findUnique: async (a: Row) => { const r = find({ where: a.where, take: 1 })[0]; return r ? this.shape(table, r, a) : null; },
      count: async (a: Row = {}) => find(a).length,
      groupBy: async (a: Row) => {
        const groups = new Map<string, Row[]>();
        for (const r of find({ where: a.where })) { const key = JSON.stringify(a.by.map((k: string) => r[k])); groups.set(key, [...(groups.get(key) ?? []), r]); }
        return [...groups.values()].map((rows) => ({
          ...Object.fromEntries(a.by.map((k: string) => [k, rows[0][k]])), _count: { _all: rows.length },
          ...(a._max ? { _max: Object.fromEntries(Object.keys(a._max).map((k) => [k, rows.map((r) => r[k]).filter((v) => !empty(v)).reduce((x, y) => (x === undefined || y > x ? y : x), undefined) ?? null])) } : {}),
        }));
      },
      create: async (a: Row) => this.shape(table, this.insert(table, a.data), a),
      createMany: async (a: Row) => {
        let count = 0;
        for (const d of a.data) {
          if (a.skipDuplicates && d.id && all().some((r) => r.id === d.id)) continue;
          try { this.insert(table, d); } catch (e) { if (a.skipDuplicates && (e as { code?: string }).code === 'P2002') continue; throw e; }
          count += 1;
        }
        return { count };
      },
      update: async (a: Row) => this.shape(table, put(must(a), a.data), a),
      updateMany: async (a: Row) => { const rows = find({ where: a.where }); rows.forEach((r) => put(r, a.data)); return { count: rows.length }; },
      upsert: async (a: Row) => { const r = find({ where: a.where })[0]; return this.shape(table, r ? put(r, a.update) : this.insert(table, a.create), a); },
      delete: async (a: Row) => { const r = must(a); all().splice(all().indexOf(r), 1); return this.shape(table, r, a); },
      deleteMany: async (a: Row) => { const rows = find({ where: a.where }); rows.forEach((r) => all().splice(all().indexOf(r), 1)); return { count: rows.length }; },
    };
  }

  /** Statements together, or a function that takes its turn at the one lock (pg_advisory_xact_lock) it asks for. */
  private turn: Promise<unknown> = Promise.resolve();
  $transaction = async (ops: Promise<unknown>[] | ((tx: MemoryDb) => Promise<unknown>)): Promise<any> => {
    if (typeof ops !== 'function') return Promise.all(ops);
    const mine = this.turn.then(() => ops(this));
    this.turn = mine.catch(() => undefined);
    return mine;
  };

  /** The one UPDATE written in SQL: the moment a lead was first answered (online-sale/first-contact.ts). */
  $executeRawUnsafe = async (sql: string, leadId: string, at: Date): Promise<number> => {
    if (!sql.includes('"first_contacted_at" = $2')) throw new Error('The memory database does not know this statement');
    const lead = this.rows.customerLead.find((l) => l.id === leadId && !l.firstContactedAt && l.createdAt.getTime() <= at.getTime() + 60_000);
    if (lead) lead.firstContactedAt = at;
    return lead ? 1 : 0;
  };

  /** Chats of deleted customers let go of them (InboxIntakeService). */
  $executeRaw = async (first: TemplateStringsArray): Promise<number> => {
    const text = first.join('?');
    if (text.startsWith('SELECT pg_advisory_xact_lock(hashtext(')) return 0; // $transaction above takes the turns
    if (!/UPDATE "inbox_conversations" c\s+SET "customer_lead_id" = NULL/.test(text)) throw new Error('The memory database does not know this statement');
    const left = this.rows.inboxConversation.filter((c) => c.customerLeadId && !this.rows.customerLead.some((l) => l.id === c.customerLeadId));
    for (const c of left) Object.assign(c, { customerLeadId: null, contactType: c.contactType === 'customer' ? 'unknown' : c.contactType });
    return left.length;
  };

  /** An answer by one of our people, in respond.io or on the phone or Page itself (RESPONDIO_ANSWER_SQL). */
  private answered = (m: Row) => m.traffic === 'outgoing' && m.status !== 'failed' && ['user', 'echo'].includes(String(m.payload?.sender?.source ?? '').toLowerCase());

  /**
   * respond.io's chats (inbox-respondio.rules.ts). The statements themselves were run on Postgres; this says the same in code.
   * `p`: the channels, the mailboxes among them (2026-12-15), and the contacts when only some are asked for.
   */
  $queryRawUnsafe = async (sql: string, ...p: any[]): Promise<Row[]> => {
    const link = (id: number) => this.rows.respondIoContactLink.find((k) => k.respondIoContactId === id);
    if (sql === CONTACTS_SINCE_SQL) return this.rows.respondIoContact.filter((c) => c.messagesCheckedAt >= p[0] || c.syncedAt >= p[0] || (link(c.id)?.linkedAt ?? 0) >= p[0] || this.rows.respondIoMessage.some((m) => m.contactId === c.id && m.sentAt >= p[0])).map((c) => ({ id: c.id }));
    if (sql === ASSIGNED_HERE_SQL) return this.rows.auditLog.filter((a) => a.entity === 'inbox_conversation' && p[0].includes(a.entityId) && a.metadata?.changes?.includes('assigned to')).map((a) => ({ id: a.entityId }));
    if (sql !== ALL_CHATS_SQL && sql !== CHATS_OF_CONTACTS_SQL) throw new Error('The memory database does not know this query');
    const groups = new Map<string, Row[]>();
    const mailbox = (channelId: number) => (p[1] as number[]).includes(channelId);
    for (const m of this.rows.respondIoMessage) {
      if ((m.type === 'email' && !mailbox(m.channelId)) || !p[0].includes(m.channelId) || !m.sentAt || (p[2] && !p[2].includes(m.contactId)) || (m.traffic !== 'incoming' && !this.answered(m))) continue;
      groups.set(`${m.contactId}/${m.channelId}`, [...(groups.get(`${m.contactId}/${m.channelId}`) ?? []), m]);
    }
    // of a mailbox, only the contacts worth a look (MAIL_TO_LOOK_AT_SQL)
    const worthALook = (c: Row, channelId: number) => !mailbox(channelId) || !!link(c.id)?.customerLeadId || !!link(c.id)?.agencyId || !!(c.phone ?? '').trim()
      || (c.lifecycle !== null && !/new ?lead/i.test(c.lifecycle));
    return [...groups.values()].filter((all) => worthALook(this.rows.respondIoContact.find((x) => x.id === all[0].contactId)!, all[0].channelId)).map((all) => {
      const last = [...all].sort((a, b) => b.sentAt - a.sentAt || (a.id < b.id ? 1 : -1))[0];
      const c = this.rows.respondIoContact.find((x) => x.id === last.contactId)!;
      const customer = this.rows.customerLead.find((l) => l.id === link(c.id)?.customerLeadId);
      const address = this.rows.respondIoUser.find((u) => u.id === c.assigneeId)?.email?.trim().toLowerCase();
      const login = address && this.rows.user.find((u) => u.email?.toLowerCase() === address);
      return {
        contact_id: c.id, channel_id: last.channelId, last_in_at: all.filter((m) => m.traffic === 'incoming').map((m) => m.sentAt).sort((a, b) => b - a)[0] ?? null,
        last_at: last.sentAt, traffic: last.traffic, text: last.text, message: last.payload?.message ?? null,
        first_name: c.firstName, last_name: c.lastName, phone: c.phone, email: c.email, profile_pic: c.profilePic, status: c.status, lifecycle: c.lifecycle, blocked: c.blocked,
        employee_id: (login && this.rows.employee.find((e) => e.userId === login.id && e.isActive)?.id) || null, agency_id: this.rows.agency.find((a) => a.id === link(c.id)?.agencyId)?.id ?? null,
        customer_id: customer?.id ?? null, follow_up_at: customer?.nextFollowUpAt ?? null, has_seller: customer ? customer.ownerIds.length > 0 || !!customer.ownerName : null,
      };
    });
  };

  /** The Inbox's two queries written in SQL: the labels in use, and the chats by what was said in them. */
  $queryRaw = async (first: any, ...params: any[]): Promise<Row[]> => {
    const text: string = (Array.isArray(first) ? first : first.strings).join('?');
    if (text.includes('unnest("labels")')) {
      // one inbox's labels (2026-12-10): ("contact_type" = 'agency') = <is it the Agency Inbox>
      const space = text.includes(`("contact_type" = 'agency') = ?`) ? (c: Row) => (c.contactType === 'agency') === params[0] : () => true;
      return [...new Set(this.rows.inboxConversation.filter((c) => !c.deletedAt && space(c)).flatMap((c) => c.labels as string[]))].sort().map((label) => ({ label }));
    }
    if (!text.includes('"inbox_messages" m') || !text.includes('"wa_messages" w')) throw new Error('The memory database does not know this query');
    const account = first.values.indexOf('respondio:'); // the same conditions, once for each table
    const values: any[] = first.values.slice(0, account / 2);
    const like = text.includes('ILIKE') ? String(values.shift()).slice(1, -1).replace(/\\(.)/g, '$1').toLowerCase() : null;
    const gte = text.includes('>=') ? (values.shift() as Date) : null;
    const lt = /[^<]< \?/.test(text) ? (values.shift() as Date) : null;
    const hit = (m: Row) => (like === null ? m.direction !== 'note' : (m.text ?? '').toLowerCase().includes(like)) && (!gte || m.sentAt >= gte) && (!lt || m.sentAt < lt);
    const ids = new Set<string>(this.rows.inboxMessage.filter(hit).map((m) => m.conversationId));
    for (const w of this.rows.waMessage.filter(hit)) {
      const c = this.rows.inboxConversation.find((x) => x.channel === 'whatsapp' && x.accountId === w.phoneNumberId && x.contactId === w.waId);
      if (c) ids.add(c.id);
    }
    for (const r of this.rows.respondIoMessage.filter(hit)) {
      const c = this.rows.inboxConversation.find((x) => x.accountId === `respondio:${r.channelId}` && x.contactId === String(r.contactId));
      // e-mail: never by its words; by its day, on a mailbox's chat
      if (c && (r.type !== 'email' || (like === null && c.channel === 'email'))) ids.add(c.id);
    }
    return [...ids].map((id) => ({ id }));
  };
}
