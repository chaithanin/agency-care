import { intakeTarget } from '../online-sale/online-sale.rules';
import { reachable } from '../online-sale/lead-or-message.rules';
import { RESPONDIO_SOURCE } from '../online-sale/online-queue.rules';
import { CustomerIndex, emailKey, phoneKeysOf } from '../integrations/zoho/zoho-import.rules';
import { respondIoHidden } from '../common/feature-flags';
import { ContactRow, contactName } from './respondio-record.rules';
import { channelOfSource, kindOfChannel, projectOfChannel, sourceText } from './respondio-channel.rules';
import { FIRST_STAGE, isCustomerStage, lifecycleToPrimaryType, stageKey } from './respondio.constants';

/**
 * respond.io, kept up to date (2026-12-08: "add a connector for respond.io to get all our messages,
 * messages record as a messages record but leads as leads record, link the data"). The decisions; the
 * reading and writing is in respondio-sync.service.ts.
 *
 * The messages are kept as messages (`respondio_messages`). A contact is joined to the customer who
 * has its phone or e-mail. It becomes a NEW customer only when the owner has switched that on, and
 * then only when it is a lead by our rule and has one of the customer stages in respond.io.
 */

type Env = Record<string, string | undefined>;
export const SYNC_EVERY_MINUTES = 15;

/** Off until the owner sets RESPONDIO_CREATE_LEADS=true. Joining to existing customers does not need it. */
export const createsLeads = (env: Env = process.env) => env.RESPONDIO_CREATE_LEADS === 'true';
/** The kill switch, like every other sync's. */
export const syncDisabled = (env: Env = process.env) => env.RESPONDIO_SYNC_DISABLED === 'true';

/** Why the scheduled read does not run now; null when it does. Hidden means hidden: nothing is even read. */
export function syncOff(o: { configured: boolean; migrationsDone: boolean }, env: Env = process.env): string | null {
  if (respondIoHidden(env)) return 'hidden';
  if (syncDisabled(env)) return 'switched off';
  if (!o.configured) return 'not connected';
  if (!o.migrationsDone) return 'starting';
  return null;
}

// ─── all messages of a contact ────────────────────────────────────────────────────────────────

/**
 * Where a contact's reading stands.
 * `through`: every message up to and including this id is stored.
 * `cursor` / `newest`: an unfinished read: where it goes on, and the highest id it has seen.
 */
export interface ReadState { through: bigint | null; cursor: string | null; newest: bigint | null }

const max = (a: bigint | null, b: bigint | null) => (a === null ? b : b === null || a > b ? a : b);

/**
 * The state after one page. respond.io does not document the order of the list, so it is read off the
 * page: only when it runs newest first does reaching a message we already hold mean the older ones are
 * here too. In any other order the list is read to its end.
 *
 * `through` moves ONLY when the read is complete. A read cut short (time, an error, a restart) goes on
 * from its cursor, so no message in the middle is ever skipped.
 */
export function afterPage(state: ReadState, ids: bigint[], next: string | null): ReadState & { done: boolean } {
  const newest = ids.reduce<bigint | null>((m, id) => max(m, id), state.newest);
  const newestFirst = ids.length > 1 && ids.every((id, i) => i === 0 || ids[i - 1] > id);
  const reachedKnown = state.through !== null && newestFirst && ids.some((id) => id <= state.through!);
  const ended = !next || !ids.length || next === state.cursor;
  if (ended || reachedKnown) return { through: max(state.through, newest), cursor: null, newest: null, done: true };
  return { through: state.through, cursor: next, newest, done: false };
}

/** `pagination.next` is a whole address; only its cursor is wanted. */
export function cursorOf(next: unknown): string | null {
  const m = /[?&]cursorId=([^&]+)/.exec(typeof next === 'string' ? next : '');
  return m ? decodeURIComponent(m[1]) : null;
}

// ─── who is it ────────────────────────────────────────────────────────────────────────────────

export const EXTERNAL_ID_PREFIX = 'respondio:contact:';
export const externalIdOfContact = (id: number) => `${EXTERNAL_ID_PREFIX}${id}`;

export type Match = { customerId: string; by: 'phone' | 'email' | 'created' } | { none: 'nobody' | 'several' };

/**
 * The customer this contact is: by the same phone and e-mail keys as the Zoho and Meta intakes.
 * Several customers with that number, or a phone and an e-mail of two different ones, is for a person
 * to decide (Conversations): not joined, and never made into yet another customer.
 */
export function matchContact(c: Pick<ContactRow, 'id' | 'phone' | 'email'>, idx: CustomerIndex): Match {
  const made = idx.byExternal.get(externalIdOfContact(c.id));
  if (made) return { customerId: made, by: 'created' };
  const byPhone = new Set(phoneKeysOf([c.phone]).flatMap((k) => [...(idx.byPhone.get(k) ?? [])]));
  const key = emailKey(c.email);
  const byEmail = new Set(key ? idx.byEmail.get(key) ?? [] : []);
  if (byPhone.size > 1 || byEmail.size > 1) return { none: 'several' };
  const [p] = [...byPhone];
  const [e] = [...byEmail];
  if (p && e && p !== e) return { none: 'several' };
  if (p) return { customerId: p, by: 'phone' };
  if (e) return { customerId: e, by: 'email' };
  return { none: 'nobody' };
}

/** An address that no person reads: a report or a notification, whatever its lifecycle says. */
const AUTOMATIC = /^(no-?_?reply|do-?_?not-?_?reply|mailer-daemon|postmaster|notifications?|bounces?)\b/i;
/** Such an address, and no phone that would reach a person. Also the Inbox's rule for e-mail (inbox-respondio.rules.ts). */
export const isAutomaticAddress = (c: Pick<ContactRow, 'email' | 'phone'>): boolean => !!c.email && AUTOMATIC.test(c.email.trim()) && !phoneKeysOf([c.phone]).length;

export interface NotCustomers { phones: Set<string>; emails: Set<string> }

/** Why a contact nobody matches does not become a new customer; null when it does. */
export function whyNotALead(c: ContactRow, others: NotCustomers): string | null {
  if (c.blocked) return 'blocked in respond.io';
  if (!isCustomerStage(c.lifecycle)) return 'not a customer stage in respond.io';
  if (!reachable(c)) return 'no phone or e-mail';
  // reachable, but not by a number that can be told apart from another person's
  if (!phoneKeysOf([c.phone]).length && !emailKey(c.email)) return 'no usable phone or e-mail';
  if (isAutomaticAddress(c)) return 'an automatic address';
  if (phoneKeysOf([c.phone]).some((k) => others.phones.has(k)) || others.emails.has(emailKey(c.email) ?? '')) return 'an agency or a colleague';
  return null;
}

/** What the stored messages say about a contact. */
export interface ConversationFacts { firstInAt: Date | null; lastInAt: Date | null; firstAnswerAt: Date | null; channelName: string | null; channelSource: string | null }

/** In respond.io's first stage, with an e-mail address and no phone: the channel decides (isUnsortedMail). */
export const mayBeMail = (c: Pick<ContactRow, 'lifecycle' | 'phone'>): boolean => stageKey(c.lifecycle) === FIRST_STAGE && !phoneKeysOf([c.phone]).length;

/**
 * Mail nobody has sorted: every sender to the mailboxes starts in "New Lead", so suppliers and
 * newsletters would become customers. It stays messages until somebody moves the stage on in
 * respond.io, or a phone number is known. A chat with an address (the website's) is a person asking.
 */
export const isUnsortedMail = (c: Pick<ContactRow, 'lifecycle' | 'phone'>, f: Pick<ConversationFacts, 'channelName' | 'channelSource'> | undefined): boolean =>
  mayBeMail(c) && ['email', null].includes(kindOfChannel(f?.channelSource, f?.channelName));

const YEAR_MS = 365 * 86_400_000;

/**
 * The customer a respond.io lead becomes. It arrived when the customer first WROTE, not when it was
 * read. Its seller is the person respond.io has assigned, when that is one of our sellers.
 *
 * `createdAt` is that moment too, unlike a Zoho or Meta record's: the dashboards, the weekly figures and
 * the manager's report count new leads by it, and the first runs would show a thousand new leads on one
 * day. When the record was really added is `importedAt` (addedAtOf in online-queue.rules.ts).
 *
 * The 1-hour target (and with it every reminder) is only for a conversation that began after leads
 * were first made from respond.io (`since`): the first runs bring years of people, and nobody may be
 * rung about them. Later the usual rule holds too (intakeTarget: not older than a day). Somebody
 * silent for over a year is kept as history, the rule the Zoho import follows.
 *
 * `source` is the channel and never "respond.io": that text is shown on pages which do not know the
 * RESPONDIO_HIDDEN switch. Where it came from is `dataSource`.
 */
export function customerFromContact(c: ContactRow, f: ConversationFacts, o: { now: Date; since: Date | null; sellerId: string | null }) {
  const known = f.firstInAt ?? (c.remote_created_at ? new Date(c.remote_created_at) : null);
  const wrote = known && known.getTime() > o.now.getTime() ? o.now : known; // their clock may be ahead of ours
  const last = f.lastInAt ?? wrote;
  const history = !!last && o.now.getTime() - last.getTime() > YEAR_MS;
  // nobody who has not written is waiting for an answer
  const rings = !history && !!f.firstInAt && !!o.since && f.firstInAt.getTime() >= o.since.getTime();
  const project = projectOfChannel(f.channelName);
  return {
    name: contactName(c, c.id),
    firstName: c.first_name, lastName: c.last_name,
    phone: c.phone, email: emailKey(c.email),
    leadType: 'online', onlineChannel: channelOfSource(f.channelSource, f.channelName), source: sourceText(f.channelSource, f.channelName),
    interestedProjects: project ? [project] : [],
    status: 'active', primaryType: lifecycleToPrimaryType(c.lifecycle) ?? 'lead', ownerIds: o.sellerId ? [o.sellerId] : [], ownerName: null,
    dataSource: RESPONDIO_SOURCE, externalRecordId: externalIdOfContact(c.id), importedAt: o.now,
    originalCreatedAt: wrote, createdAt: wrote ?? o.now,
    responseDueAt: rings ? intakeTarget(wrote, o.now) : null,
    firstContactedAt: f.firstAnswerAt,
    dataScope: history ? 'legacy' : 'operational', reportEligible: !history,
  };
}

// ─── the order of work ────────────────────────────────────────────────────────────────────────

/** How long one run works before it hands over to the next (every 15 minutes). */
export const RUN_MS = 6 * 60_000;
/** "Sync now" is a person waiting at a button. */
export const MANUAL_RUN_MS = 45_000;
/** A run that never said it finished (the server was replaced) stops blocking the next after this. */
export const RUN_DEAD_MS = 12 * 60_000;

/** The messages of this contact were refused before any was read: deleted or merged in respond.io. It is asked again, last in line. */
export const REFUSED = BigInt(-1);
/** A contact may become a customer only once its messages are here: before that, when they wrote is not known. */
export const messagesRead = (through: bigint | null) => through !== null && through !== REFUSED;

/** What a run did, kept on its row. */
export interface RunDetail {
  trigger: 'cron' | 'manual';
  /** Whether this run made new leads. Written when it starts: the first such run is when the 1-hour targets begin (CREATING_SINCE_SQL). */
  creates: boolean;
  contacts: number; changed: number; read: number; messages: number; joined: number; created: number; several: number; answered: number;
  /** Customers made here earlier that got the seller respond.io assigned since. */
  given: number;
  /** Contacts whose messages have never been read to the end. */
  unread: number;
  /** Contacts whose messages respond.io refused (deleted or merged there). */
  failed: number;
  /** Stages in respond.io that Agency Care does not know, with how many contacts each has: those stay messages only. */
  unknownStages: { name: string; contacts: number }[];
}
export const emptyDetail = (trigger: RunDetail['trigger'], creates = false): RunDetail => ({
  trigger, creates, contacts: 0, changed: 0, read: 0, messages: 0, joined: 0, created: 0, several: 0, answered: 0, given: 0, unread: 0, failed: 0, unknownStages: [],
});
