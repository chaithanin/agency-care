import { BadRequestException, ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { CatchCron } from '../common/catch-cron';
import { describeError } from '../common/swallow';
import { markFirstContact } from '../online-sale/first-contact';
import { OnlineArrival } from '../online-sale/online-arrival';
import { CustomerIndex, buildIndex, emailKey, phoneKeysOf } from '../integrations/zoho/zoho-import.rules';
import { readAllPhoneKeys } from '../customer-lead/customer-phones.store';
import { RespondIoAuthError, RespondIoClient, RespondIoRefusedError } from './respondio.client';
import { ContactRow, MessageRow, epoch, readContact, readMessage } from './respondio-record.rules';
import {
  CONTACT_SOURCES_SQL, CREATING_SINCE_SQL, FACTS_SQL, FIRST_ANSWERS_SQL, GIVE_SELLERS_SQL, NEXT_CONTACTS_SQL, SELLER_OF_CONTACT_SQL, saveContacts, saveMessages,
} from './respondio-store';
import { isUnknownStage } from './respondio.constants';
import { RESPONDIO_SOURCE } from '../online-sale/online-queue.rules';
import {
  ConversationFacts, EXTERNAL_ID_PREFIX, MANUAL_RUN_MS, NotCustomers, REFUSED, RUN_DEAD_MS, RUN_MS, ReadState, RunDetail, afterPage, createsLeads, customerFromContact,
  emptyDetail, externalIdOfContact, isUnsortedMail, matchContact, mayBeMail, messagesRead, syncOff, whyNotALead,
} from './respondio-sync.rules';

/** Contacts joined or made into customers in one go: the only database connection is held that long. */
const SETTLE_BATCH = 100;
/** Two runs, or a run and a webhook, may meet the same person: one at a time, whatever server they are on. */
const SETTLE_LOCK = `SELECT pg_advisory_xact_lock(hashtext('respondio_contact_to_customer'))`;
/** More contacts than one run could ever read; the next run takes the rest. */
const READ_AT_MOST = 2000;

interface FactRow { id: number; first_in_at: Date | null; last_in_at: Date | null; first_answer_at: Date | null; channel_name: string | null; channel_source: string | null }
type Settled = Pick<RunDetail, 'joined' | 'created' | 'several'>;

/**
 * The respond.io connector (2026-12-08). Every 15 minutes: the contacts, then the new messages of as
 * many contacts as the time allows, newest conversations first, until the whole history is here. Then
 * contacts are joined to their customers, and answers sent from respond.io stop the 1-hour clock.
 *
 * Nothing is ever sent to respond.io. While RESPONDIO_HIDDEN=true, or without a token, nothing runs.
 * The webhook (respondio-webhook.controller.ts) brings the same things at once through `take`.
 */
@Injectable()
export class RespondIoSyncService {
  private readonly logger = new Logger(RespondIoSyncService.name);
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly client: RespondIoClient, @Optional() private readonly arrival?: OnlineArrival) {}

  off() {
    return syncOff({ configured: this.client.configured(), migrationsDone: this.prisma.migrationsDone });
  }

  @Cron('3,18,33,48 * * * *')
  @CatchCron({ everySeconds: 900 })
  async scheduled() {
    if (this.off()) return;
    const r = await this.run('cron', RUN_MS);
    // thrown, so CatchCron reports it and Cron Health shows it
    if (r && !r.ok) throw new Error(`respond.io sync failed: ${r.error}`);
  }

  /** "Sync now": the same run, short. What it does not reach, the schedule does. */
  async manual() {
    const off = this.off();
    if (off) throw new BadRequestException(off === 'not connected' ? 'respond.io is not configured (missing RESPONDIO_API_TOKEN)' : `The respond.io sync is ${off}`);
    const r = await this.run('manual', MANUAL_RUN_MS);
    if (!r) throw new ConflictException('respond.io is being read right now. The figures below show how far it is.');
    if (!r.ok) throw new BadRequestException(`respond.io sync failed: ${r.error}`);
    return { ok: true, fetched: r.detail.contacts, ...r.detail };
  }

  /** One run, recorded. Null when another one is at work, on this server or another. */
  async run(trigger: RunDetail['trigger'], budgetMs: number): Promise<{ ok: boolean; error?: string; detail: RunDetail } | null> {
    if (this.running) return null;
    this.running = true;
    const detail = emptyDetail(trigger, createsLeads());
    let runId: string | null = null;
    try {
      const alive = await this.prisma.respondIoSyncRun.findFirst({ where: { finishedAt: null, startedAt: { gt: new Date(Date.now() - RUN_DEAD_MS) } }, select: { id: true } });
      if (alive) return null;
      runId = (await this.prisma.respondIoSyncRun.create({ data: { resource: 'all', startedAt: new Date(), detail: detail as never }, select: { id: true } })).id;
      const until = Date.now() + budgetMs;
      let error: string | undefined;
      const step = async (work: () => Promise<void>) => {
        try { await work(); } catch (e) {
          const why = e instanceof RespondIoAuthError ? `auth: ${e.message}` : describeError(e, 500);
          error ??= why;
          this.logger.warn(`respond.io sync failed: ${why}`);
        }
      };
      await step(async () => {
        await this.readWorkspace();
        await this.readMessages(await this.readContacts(detail), until, detail);
      });
      // what is here already is joined even when respond.io stopped answering half way
      await step(async () => {
        Object.assign(detail, await this.settleAll());
        detail.answered = await this.markAnswers(null);
        if (detail.creates) detail.given = (await this.prisma.$queryRawUnsafe<unknown[]>(GIVE_SELLERS_SQL, RESPONDIO_SOURCE, EXTERNAL_ID_PREFIX)).length;
        detail.unknownStages = await this.unknownStages();
      });
      detail.unread = await this.prisma.respondIoContact.count({ where: { messagesThrough: null } }).catch(() => 0);
      await this.prisma.respondIoSyncRun.update({
        where: { id: runId }, data: { finishedAt: new Date(), ok: !error, fetched: detail.contacts, error: error?.slice(0, 500) ?? null, detail: detail as never },
      });
      this.logger.log(`respond.io sync (${trigger}): ${error ? 'FAILED' : 'ok'} · ${JSON.stringify(detail)}`);
      return { ok: !error, error, detail };
    } finally {
      this.running = false;
    }
  }

  // ─── reading ─────────────────────────────────────────────────────────────────────────────────

  /** Channel and user names. A list that cannot be read keeps the names we have; a refused token stops the run. */
  private async readWorkspace() {
    const read = async (what: string, list: Promise<any[]>) => {
      try { return await list; } catch (e) {
        if (e instanceof RespondIoAuthError) throw e;
        this.logger.warn(`respond.io: ${what} not read: ${describeError(e)}`);
        return [];
      }
    };
    const text = (v: unknown) => (v == null ? null : String(v));
    const syncedAt = new Date();
    for (const c of await read('channels', this.client.listChannels())) {
      if (c?.id == null) continue;
      const data = { name: text(c.name), source: text(c.source), meta: c as never, syncedAt };
      await this.prisma.respondIoChannel.upsert({ where: { id: Number(c.id) }, create: { id: Number(c.id), ...data }, update: data });
    }
    for (const u of await read('users', this.client.listUsers())) {
      if (u?.id == null) continue;
      const data = { firstName: text(u.firstName), lastName: text(u.lastName), email: text(u.email), syncedAt };
      await this.prisma.respondIoUser.upsert({ where: { id: Number(u.id) }, create: { id: Number(u.id), ...data }, update: data });
    }
    for (const f of await read('custom fields', this.client.listCustomFields())) {
      if (f?.id == null) continue;
      const data = { name: text(f.name), type: text(f.type), meta: f as never, syncedAt };
      await this.prisma.respondIoCustomField.upsert({ where: { id: Number(f.id) }, create: { id: Number(f.id), ...data }, update: data });
    }
  }

  /** Every contact; only the ones that differ are written. Returns their ids. */
  private async readContacts(detail: RunDetail): Promise<number[]> {
    const changed: number[] = [];
    for await (const page of this.client.contactPages()) {
      const rows = page.map((c) => readContact(c)).filter((c): c is ContactRow => !!c);
      changed.push(...(await saveContacts(this.prisma, rows)));
      detail.contacts += rows.length;
    }
    detail.changed = changed.length;
    return changed;
  }

  private async readMessages(changed: number[], until: number, detail: RunDetail) {
    const next = await this.prisma.$queryRawUnsafe<{ id: number; through: string | null; cursor: string | null; newest: string | null }[]>(NEXT_CONTACTS_SQL, changed, READ_AT_MOST);
    const big = (v: string | null) => (v === null ? null : BigInt(v));
    for (const c of next) {
      if (Date.now() >= until) return;
      try {
        detail.messages += await this.readContactMessages(c.id, { through: big(c.through), cursor: c.cursor, newest: big(c.newest) }, until);
        detail.read++;
      } catch (e) {
        if (e instanceof RespondIoRefusedError) {
          // deleted or merged in respond.io: what we hold stays, and it goes to the back of the line
          detail.failed++;
          this.logger.warn(`respond.io: the messages of contact ${c.id} were refused: ${describeError(e)}`);
          await this.prisma.respondIoContact.update({ where: { id: c.id }, data: { messagesThrough: big(c.through) ?? REFUSED, messagesCheckedAt: new Date(), messagesCursor: null, messagesNewest: null } });
          continue;
        }
        throw e;
      }
    }
  }

  /**
   * Every message of one contact that is not here yet. The place is written down after each page, with
   * the page itself already stored, so a run that ends anywhere goes on from there.
   */
  async readContactMessages(contactId: number, from: ReadState, until: number): Promise<number> {
    let state = from;
    let stored = 0;
    for (;;) {
      const page = await this.client.messagePage(`id:${contactId}`, state.cursor);
      const rows = page.items.map((m) => readMessage(m, contactId)).filter((m): m is MessageRow => !!m);
      await this.knowChannels(contactId, rows);
      stored += (await saveMessages(this.prisma, rows)).length;
      const { done, ...next } = afterPage(state, rows.map((m) => BigInt(m.id)), page.next);
      state = next;
      await this.prisma.respondIoContact.update({
        where: { id: contactId },
        data: { messagesThrough: state.through ?? (done ? BigInt(0) : null), messagesCursor: state.cursor, messagesNewest: state.newest, ...(done ? { messagesCheckedAt: new Date() } : {}) },
      });
      if (done || Date.now() >= until) return stored;
    }
  }

  private known: Set<number> | null = null;
  /** A channel that was removed from the workspace is not in its list; its name comes from the contact. */
  private async knowChannels(contactId: number, rows: MessageRow[]) {
    if (!this.known) {
      const [a, b] = [await this.prisma.respondIoChannel.findMany({ select: { id: true } }), await this.prisma.respondIoContactChannel.findMany({ select: { id: true } })];
      this.known = new Set([...a, ...b].map((c) => c.id));
    }
    const missing = [...new Set(rows.map((m) => m.channel_id))].filter((id): id is number => id !== null && !this.known!.has(id));
    if (!missing.length) return;
    for (const id of missing) this.known.add(id); // asked once, whatever the answer
    const list = await this.client.listContactChannels(`id:${contactId}`).catch((e) => { this.logger.warn(`respond.io: channels of contact ${contactId} not read: ${describeError(e)}`); return []; });
    for (const ch of list) {
      const id = Number(ch?.id);
      if (!missing.includes(id)) continue;
      const data = {
        contactId, name: ch.name == null ? null : String(ch.name), source: ch.source == null ? null : String(ch.source), meta: ch as never,
        lastMessageAt: epoch(ch.lastMessageTime ?? ch.last_message_at), lastIncomingMessageAt: epoch(ch.lastIncomingMessageTime ?? ch.last_incoming_message_at), syncedAt: new Date(),
      };
      await this.prisma.respondIoContactChannel.upsert({ where: { id }, create: { id, ...data }, update: data });
    }
  }

  /** Stages somebody added or renamed in respond.io. Their contacts stay messages only until the name is known here. */
  private async unknownStages(): Promise<RunDetail['unknownStages']> {
    const all = await this.prisma.respondIoContact.groupBy({ by: ['lifecycle'], _count: { _all: true } });
    return all.filter((s) => isUnknownStage(s.lifecycle)).map((s) => ({ name: s.lifecycle!, contacts: s._count._all })).sort((a, b) => b.contacts - a.contacts).slice(0, 20);
  }

  // ─── one event from the webhook ──────────────────────────────────────────────────────────────

  /** A contact and perhaps a message, as an event sends them. Safe to repeat: the same event changes nothing twice. */
  async take(ev: { contact: any; message?: any; channel?: any }) {
    const id = Number(ev.contact?.id);
    const before = Number.isInteger(id) ? await this.prisma.respondIoContact.findUnique({ where: { id } }) : null;
    const contact = readContact(ev.contact, before ? storedRow(before) : null);
    if (!contact) return { taken: false };
    const changed = await saveContacts(this.prisma, [contact]);
    const channelId = Number(ev.channel?.id);
    if (Number.isInteger(channelId) && channelId > 0) {
      const data = { name: ev.channel.name == null ? null : String(ev.channel.name), source: ev.channel.source == null ? null : String(ev.channel.source) };
      await this.prisma.respondIoChannel.upsert({ where: { id: channelId }, create: { id: channelId, ...data, meta: ev.channel as never }, update: data });
    }
    const message = ev.message ? readMessage(ev.message, contact.id) : null;
    const stored = message ? await saveMessages(this.prisma, [message]) : [];
    if (changed.length || stored.length) await this.settle([contact.id]);
    if (stored.length) await this.markAnswers([contact.id]);
    return { taken: true };
  }

  // ─── joining contacts to customers ───────────────────────────────────────────────────────────

  /**
   * `stored`: the customers' further numbers (#11). Read OUTSIDE the transaction below, on purpose: a
   * failed read inside it would abort the whole transaction, and the further numbers are a help to the
   * matching, never a reason for it to stop. A number stored in the seconds between is found next run.
   */
  private async customerIndex(db: Pick<PrismaService, 'customerLead'>, stored: { customerLeadId: string; normalized: string }[] = []): Promise<CustomerIndex> {
    return buildIndex(await db.customerLead.findMany({ select: { id: true, email: true, phone: true, mobile: true, externalRecordId: true } }), stored);
  }

  private storedPhoneKeys() {
    return readAllPhoneKeys(this.prisma, (e) => this.logger.warn(`respond.io: further numbers not read: ${describeError(e)}`));
  }

  /** Numbers and addresses that are not a customer's: agencies, their staff, our own people. */
  private async notCustomers(): Promise<NotCustomers> {
    const [agencies, staff, own] = [
      await this.prisma.agency.findMany({ select: { phone: true, whatsapp: true, email: true } }),
      await this.prisma.agencyStaff.findMany({ select: { phone: true, email: true } }),
      await this.prisma.employee.findMany({ select: { phone: true, whatsappNumber: true, user: { select: { email: true } } } }),
    ];
    const emails = [...agencies.map((a) => a.email), ...staff.map((s) => s.email), ...own.map((e) => e.user?.email)];
    return {
      phones: new Set(phoneKeysOf([...agencies.flatMap((a) => [a.phone, a.whatsapp]), ...staff.map((s) => s.phone), ...own.flatMap((e) => [e.phone, e.whatsappNumber])])),
      emails: new Set(emails.map((e) => emailKey(e)).filter((e): e is string => !!e)),
    };
  }

  private async settleAll(): Promise<Settled> {
    const open = await this.prisma.respondIoContact.findMany({ where: { link: null, OR: [{ phone: { not: null } }, { email: { not: null } }] }, select: { id: true }, orderBy: { id: 'desc' } });
    return this.settle(open.map((c) => c.id));
  }

  /**
   * Contacts nobody has joined yet: the customer they are, a new customer if that is switched on, or
   * nothing. A contact somebody joined or took apart by hand has a link row and is never touched.
   *
   * Looked at once without a lock, because nearly always there is nothing to do. What there is to do is
   * then decided AGAIN inside one transaction under a lock, against the customers as they are by then:
   * that is what keeps two runs, or two contacts with one number, from making the same person twice.
   */
  async settle(ids: number[]): Promise<Settled> {
    const out: Settled = { joined: 0, created: 0, several: 0 };
    if (!ids.length) return out;
    const creating = createsLeads();
    const contacts = (await this.prisma.respondIoContact.findMany({ where: { id: { in: ids }, link: null } })).map((c) => ({ ...storedRow(c), read: messagesRead(c.messagesThrough) }));
    if (!contacts.length) return out;
    const others = creating ? await this.notCustomers() : { phones: new Set<string>(), emails: new Set<string>() };
    // its messages must have been read to the end, or "when the customer first wrote" is not known yet
    const asLead = (c: ContactRow & { read: boolean }) => creating && c.read && !whyNotALead(c, others);
    // decided here and not in the batches: this mail stays unjoined, and would be taken up again every run
    const wroteOn = await this.facts(contacts.filter((c) => asLead(c) && mayBeMail(c)).map((c) => c.id));
    const mayCreate = (c: ContactRow & { read: boolean }) => asLead(c) && !isUnsortedMail(c, wroteOn.get(c.id));

    const stored = await this.storedPhoneKeys();
    const first = await this.customerIndex(this.prisma, stored);
    const todo = contacts.filter((c) => {
      const m = matchContact(c, first);
      if ('customerId' in m) return true;
      if (m.none === 'several') out.several++;
      return m.none === 'nobody' && mayCreate(c);
    });
    const since = todo.some(mayCreate) ? (await this.prisma.$queryRawUnsafe<{ at: Date | null }[]>(CREATING_SINCE_SQL))[0]?.at ?? null : null;
    for (let i = 0; i < todo.length; i += SETTLE_BATCH) {
      const batch = todo.slice(i, i + SETTLE_BATCH);
      const mayBe = batch.filter(mayCreate).map((c) => c.id);
      const facts = await this.facts(mayBe);
      const sellers = new Map(mayBe.length ? (await this.prisma.$queryRawUnsafe<{ id: number; employee_id: string }[]>(SELLER_OF_CONTACT_SQL, mayBe)).map((r) => [r.id, r.employee_id]) : []);
      const did = await this.prisma.$transaction(async (tx) => {
        const n = { joined: 0, created: 0, made: [] as string[] };
        await tx.$executeRawUnsafe(SETTLE_LOCK);
        const taken = new Set((await tx.respondIoContactLink.findMany({ where: { respondIoContactId: { in: batch.map((c) => c.id) } }, select: { respondIoContactId: true } })).map((l) => l.respondIoContactId));
        const idx = await this.customerIndex(tx as never, stored);
        for (const c of batch) {
          if (taken.has(c.id)) continue;
          const m = matchContact(c, idx);
          let customerId = 'customerId' in m ? m.customerId : null;
          let by: string = 'by' in m ? m.by : '';
          if (!customerId) {
            if (!('none' in m) || m.none !== 'nobody' || !mayCreate(c)) continue;
            const now = new Date(); // when it is written, not when the run began
            const f = facts.get(c.id) ?? { firstInAt: null, lastInAt: null, firstAnswerAt: null, channelName: null, channelSource: null };
            customerId = (await tx.customerLead.create({ data: customerFromContact(c, f, { now, since, sellerId: sellers.get(c.id) ?? null }) as never, select: { id: true } })).id;
            by = 'created';
            remember(idx, customerId, c);
            n.created++;
            n.made.push(customerId);
          } else n.joined++;
          await tx.respondIoContactLink.create({ data: { respondIoContactId: c.id, customerLeadId: customerId, matchedBy: by } });
        }
        return n;
      }, { maxWait: 20_000, timeout: 60_000 });
      out.joined += did.joined;
      out.created += did.created;
      // new online leads, committed with their links: the online-lead rules may give them a seller,
      // unless respond.io had somebody on them (2026-12-10)
      if (did.made.length) void this.arrival?.arrived(did.made);
    }
    return out;
  }

  private async facts(ids: number[]): Promise<Map<number, ConversationFacts>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRawUnsafe<FactRow[]>(FACTS_SQL, ids);
    return new Map(rows.map((r) => [r.id, {
      firstInAt: r.first_in_at, lastInAt: r.last_in_at, firstAnswerAt: r.first_answer_at, channelName: r.channel_name, channelSource: r.channel_source,
    }]));
  }

  /** An answer sent from respond.io is an answer: the customer's 1-hour clock stops at the time it was sent. */
  private async markAnswers(contactIds: number[] | null): Promise<number> {
    const rows = await this.prisma.$queryRawUnsafe<{ lead_id: string; at: Date }[]>(FIRST_ANSWERS_SQL, contactIds);
    let n = 0;
    for (const r of rows) if (await markFirstContact(this.prisma, r.lead_id, new Date(r.at))) n++;
    return n;
  }

  /** The kinds of channel each contact wrote on, for the Conversations list. */
  async sourcesOf(ids: number[]): Promise<Map<number, string[]>> {
    const out = new Map<number, string[]>();
    if (!ids.length) return out;
    for (const r of await this.prisma.$queryRawUnsafe<{ id: number; source: string }[]>(CONTACT_SOURCES_SQL, ids)) out.set(r.id, [...(out.get(r.id) ?? []), r.source]);
    return out;
  }
}

/** A stored contact in the shape the rules read. */
function storedRow(c: {
  id: number; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; language: string | null; countryCode: string | null; profilePic: string | null;
  lifecycle: string | null; status: string | null; assigneeId: number | null; assigneeName: string | null; tags: string[]; customFields: unknown; blocked: boolean; remoteCreated: Date | null;
}): ContactRow {
  return {
    id: c.id, first_name: c.firstName, last_name: c.lastName, phone: c.phone, email: c.email, language: c.language, country_code: c.countryCode, profile_pic: c.profilePic,
    lifecycle: c.lifecycle, status: c.status, assignee_id: c.assigneeId, assignee_name: c.assigneeName, tags: c.tags, custom_fields: c.customFields, blocked: c.blocked,
    remote_created_at: c.remoteCreated?.toISOString() ?? null,
  };
}

/** So the next contact of the same batch with the same number joins this customer. */
function remember(idx: CustomerIndex, id: string, c: Pick<ContactRow, 'id' | 'phone' | 'email'>) {
  const add = (m: Map<string, Set<string>>, k: string) => m.set(k, new Set([...(m.get(k) ?? []), id]));
  idx.byExternal.set(externalIdOfContact(c.id), id);
  const e = emailKey(c.email);
  if (e) add(idx.byEmail, e);
  for (const p of phoneKeysOf([c.phone])) add(idx.byPhone, p);
}
