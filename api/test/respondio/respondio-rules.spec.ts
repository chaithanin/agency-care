import { readFileSync } from 'fs';
import { join } from 'path';
import { LIFECYCLE_MAP, MESSAGE_ONLY_STAGES, isCustomerStage, isUnknownStage, lifecycleToPrimaryType, stageKey } from '../../src/respondio/respondio.constants';
import { INTERESTED_PROJECTS, channelOfSource, projectOfChannel, sourceText } from '../../src/respondio/respondio-channel.rules';
import { ContactRow, contactName, messageSentAt, readContact, readMessage } from '../../src/respondio/respondio-record.rules';
import {
  REFUSED, ReadState, afterPage, createsLeads, cursorOf, customerFromContact, isUnsortedMail, matchContact, messagesRead, syncOff, whyNotALead,
} from '../../src/respondio/respondio-sync.rules';
import { readEvent, signingKeys, webhookSigned } from '../../src/respondio/respondio-webhook.rules';
import { buildIndex } from '../../src/integrations/zoho/zoho-import.rules';
import { createHmac } from 'crypto';

/** respond.io → Agency Care (2026-12-08): "messages record as a messages record but leads as leads record". */
const contact = (o: Record<string, unknown> = {}): ContactRow => readContact({ id: 5, firstName: 'Anna', phone: '+66812345678', lifecycle: 'New Lead', ...o })!;
const nobodyElse = { phones: new Set<string>(), emails: new Set<string>() };
const HOUR = 3600_000;
const DAY = 24 * HOUR;

describe('the stages of the workspace', () => {
  it('six are a customer, and how far along', () => {
    expect(Object.keys(LIFECYCLE_MAP)).toEqual(['New Lead', 'Following Up', 'Qualified', 'Appointment', 'Booking / Deposit', 'Sold']);
    expect(lifecycleToPrimaryType('New Lead')).toBe('lead');
    expect(lifecycleToPrimaryType('Appointment')).toBe('prospect');
    expect(lifecycleToPrimaryType('Sold')).toBe('customer');
  });

  it('case, emoji, spaces and signs do not make another stage', () => {
    for (const s of ['new lead', ' NEW  LEAD ', '\u{1F195} New Lead', '1️⃣ New Lead', 'New-Lead']) expect(isCustomerStage(s)).toBe(true);
    for (const s of ['Booking/Deposit', 'booking deposit', 'Booking / Deposit \u{1F4B0}']) expect(isCustomerStage(s)).toBe(true);
    expect(stageKey('')).toBe('');
  });

  it('every other stage is messages only, Rent and the lost ones too', () => {
    expect(MESSAGE_ONLY_STAGES).toEqual(expect.arrayContaining(['Rent', 'Agent', 'Business Contact', 'Contac For Sell Condo', 'Automated email (report)', 'Not Qualify']));
    for (const s of MESSAGE_ONLY_STAGES) { expect(isCustomerStage(s)).toBe(false); expect(isUnknownStage(s)).toBe(false); }
  });

  it('a stage nobody told us about is not guessed at: messages only, and named', () => {
    for (const s of ['Hot Lead', 'Cold Lead', 'VIP', 'Not a New Lead']) { expect(isCustomerStage(s)).toBe(false); expect(isUnknownStage(s)).toBe(true); }
    for (const s of [null, undefined, '', ' ']) { expect(isCustomerStage(s)).toBe(false); expect(isUnknownStage(s)).toBe(false); }
  });
});

describe('the channels of the workspace', () => {
  it.each([
    ['facebook', 'facebook'], ['instagram', 'instagram'], ['line', 'line_official'], ['tiktok', 'tiktok'], ['tiktok_business_messaging', 'tiktok'],
    ['whatsapp_cloud', 'whatsapp'], ['whatsapp', 'whatsapp'], ['telegram', 'telegram'],
    ['webchat', 'Website chat'], ['website_chat', 'Website chat'], ['Website Chat', 'Website chat'],
    ['outlook', 'Email'], ['other_email', 'Email'], ['gmail', 'Email'], ['microsoft365', 'Email'], ['Microsoft 365', 'Email'],
    ['wechat', 'WeChat'], ['WeChat Official Account', 'WeChat'], ['weixin', 'WeChat'], ['online', 'other'], ['custom_channel', 'other'], ['', 'other'], [null, 'other'],
  ])('%s is %s', (source, channel) => expect(channelOfSource(source)).toBe(channel));

  it('a custom channel is known by its name, and only then', () => {
    expect(channelOfSource('custom_channel', 'TikTok Business messaging')).toBe('tiktok');
    expect(channelOfSource('facebook', 'Our website page')).toBe('facebook');
  });

  it('the source text says the kind when the name does not, and never "respond.io"', () => {
    expect(sourceText('facebook', 'Facebook Messenger (The Cloud)')).toBe('Facebook Messenger (The Cloud)');
    expect(sourceText('outlook', 'Sales box')).toBe('Email: Sales box');
    expect(sourceText('whatsapp_cloud', null)).toBe('WhatsApp');
    expect(sourceText(null, null)).toBeNull();
  });

  it('the channel names the project only as a whole, and only one', () => {
    expect(projectOfChannel('Facebook Messenger (Harmonia City Garden)')).toBe('Harmonia City Garden');
    expect(projectOfChannel('Instagram (HARMONIA)')).toBe('Harmonia');
    expect(projectOfChannel('Love It - Instagram')).toBe('Love It');
    expect(projectOfChannel('Marina Golden Bay Facebook Page')).toBe('Marina Golden Bay');
    for (const n of ['Facebook Messenger (Harmonia City Garden Pattaya)', 'Facebook (Olympus City Garden / The Cloud)', 'Facebook Messenger (Global Top Group)', 'LINE OA', '', null]) {
      expect(projectOfChannel(n)).toBeNull();
    }
  });

  it('the projects are the ones the picker offers: any other text would not show in the form', () => {
    const web = readFileSync(join(__dirname, '../../../web/src/api/projects.ts'), 'utf8');
    const list = /PROJECTS = \[([\s\S]*?)\] as const/.exec(web)![1];
    expect(INTERESTED_PROJECTS).toEqual([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  });
});

describe('reading what respond.io sends', () => {
  it('the message list has no time: it is in the id; a time that is sent wins; another id is never a date', () => {
    expect(messageSentAt({}, '1765170000000001')).toEqual(new Date(1765170000_000));
    expect(messageSentAt({ timestamp: 1765170001 }, '1765170000000001')).toEqual(new Date(1765170001_000));
    expect(messageSentAt({}, '42')).toBeNull();
  });

  it('chat and e-mail texts, the last status, no id no row', () => {
    expect(readMessage({ messageId: 1765170000000001, traffic: 'incoming', message: { type: 'text', text: 'hi' }, status: [{ value: 'sent' }, { value: 'read' }] }, 5))
      .toMatchObject({ id: '1765170000000001', contact_id: 5, text: 'hi', status: 'read', type: 'text' });
    expect(readMessage({ messageId: 2, message: { type: 'email', subject: 'Price', message: 'Dear' } }, 5)).toMatchObject({ subject: 'Price', text: 'Dear' });
    expect(readMessage({ message: { text: 'x' } }, 5)).toBeNull();
  });

  it('an event that leaves fields out keeps them; one that empties them empties them', () => {
    const before = contact({ tags: ['vip'], assignee: { id: 3, firstName: 'Kaew' } });
    expect(readContact({ id: 5, firstName: 'Anna P' }, before)).toMatchObject({ first_name: 'Anna P', phone: '+66812345678', lifecycle: 'New Lead', tags: ['vip'], assignee_id: 3 });
    expect(readContact({ id: 5, lifecycle: { name: 'Sold' }, assignee: null }, before)).toMatchObject({ lifecycle: 'Sold', assignee_id: null });
    expect(contactName({ first_name: null, phone: null, email: null }, 5)).toBe('Contact 5');
  });
});

describe('all messages of a contact, from where the last read stopped', () => {
  const none: ReadState = { through: null, cursor: null, newest: null };
  it('first read: page by page to the end; "through" moves only then', () => {
    const one = afterPage(none, [30n, 29n], '29');
    expect(one).toEqual({ through: null, cursor: '29', newest: 30n, done: false });
    expect(afterPage(one, [28n, 27n], null)).toEqual({ through: 30n, cursor: null, newest: null, done: true });
  });
  it('later: newest first, so a message we hold ends it', () => {
    expect(afterPage({ ...none, through: 30n }, [32n, 31n, 30n], '30')).toMatchObject({ through: 32n, done: true });
  });
  it('any other order proves nothing, so the list is read to its end', () => {
    expect(afterPage({ ...none, through: 30n }, [1n, 2n, 3n], '3')).toMatchObject({ through: 30n, cursor: '3', done: false });
    expect(afterPage({ ...none, through: 30n }, [30n], '30').done).toBe(false);
  });
  it('a cursor that does not move, or an empty page, ends the read instead of looping', () => {
    expect(afterPage({ through: null, cursor: '29', newest: 30n }, [29n, 28n], '29').done).toBe(true);
    expect(afterPage(none, [], 'x').done).toBe(true);
  });
  it('the cursor comes out of the address respond.io gives', () => {
    expect(cursorOf('https://api.respond.io/v2/contact/id:1/message/list?cursorId=123&limit=50')).toBe('123');
    expect(cursorOf(null)).toBeNull();
  });
  it('refused is not read', () => {
    expect([null, REFUSED, 0n, 5n].map(messagesRead)).toEqual([false, false, true, true]);
  });
});

describe('who is it', () => {
  const idx = buildIndex([
    { id: 'a', phone: '081-234-5678', mobile: null, email: 'anna@x.com', externalRecordId: null },
    { id: 'b', phone: null, mobile: null, email: 'ben@x.com', externalRecordId: null },
    { id: 'c1', phone: '0899999999', mobile: null, email: null, externalRecordId: null },
    { id: 'c2', phone: '+66899999999', mobile: null, email: null, externalRecordId: null },
    { id: 'm', phone: null, mobile: null, email: null, externalRecordId: 'respondio:contact:77' },
  ] as never);
  it('the customer with that phone, however it is written, else that e-mail', () => {
    expect(matchContact(contact(), idx)).toEqual({ customerId: 'a', by: 'phone' });
    expect(matchContact(contact({ phone: null, email: 'BEN@x.com' }), idx)).toEqual({ customerId: 'b', by: 'email' });
  });
  it('several, or a phone and an e-mail of two people, is for a person to decide', () => {
    expect(matchContact(contact({ phone: '0899999999' }), idx)).toEqual({ none: 'several' });
    expect(matchContact(contact({ email: 'ben@x.com' }), idx)).toEqual({ none: 'several' });
  });
  it('one this sync made is found again by its own id, whatever its number is now', () => {
    expect(matchContact(contact({ id: 77, phone: '0899999999' }), idx)).toEqual({ customerId: 'm', by: 'created' });
  });
  it('nobody', () => expect(matchContact(contact({ phone: '0811111111' }), idx)).toEqual({ none: 'nobody' }));
});

describe('which contact may become a new lead', () => {
  it('one we can reach, in a customer stage', () => {
    expect(whyNotALead(contact(), nobodyElse)).toBeNull();
    expect(whyNotALead(contact({ phone: null, email: 'a@x.com', lifecycle: 'Sold' }), nobodyElse)).toBeNull();
  });
  it.each([
    ['Rent', { lifecycle: 'Rent' }], ['an unknown stage', { lifecycle: 'Hot Lead' }], ['no stage', { lifecycle: null }],
    ['a name only', { phone: null }], ['an extension, not a number', { phone: '123' }], ['blocked there', { isBlocked: true }],
    ['a mailbox no person reads', { phone: null, email: 'no-reply@bank.com' }],
  ])('not %s', (_what, o) => expect(whyNotALead(contact(o), nobodyElse)).toEqual(expect.any(String)));
  it('not an agency or a colleague', () => {
    expect(whyNotALead(contact(), { phones: new Set(buildIndex([{ id: 'x', phone: '0812345678' }] as never).byPhone.keys()), emails: new Set() })).toBe('an agency or a colleague');
    expect(whyNotALead(contact({ phone: null, email: 'us@co.com' }), { phones: new Set(), emails: new Set(['us@co.com']) })).toBe('an agency or a colleague');
  });
  it('not mail that nobody has sorted: every sender starts in New Lead', () => {
    const mail = { phone: null, email: 'sales@supplier.com' };
    const on = (channelSource: string | null, channelName: string | null = null) => ({ channelSource, channelName });
    expect(isUnsortedMail(contact(mail), on('outlook'))).toBe(true);
    expect(isUnsortedMail(contact(mail), on('other_email'))).toBe(true);
    expect(isUnsortedMail(contact(mail), on(null, 'Gmail (info)'))).toBe(true);
    expect(isUnsortedMail(contact(mail), undefined)).toBe(true); // an address, and no message that says more
    expect(isUnsortedMail(contact(mail), on('website_chat'))).toBe(false);
    expect(isUnsortedMail(contact({ ...mail, lifecycle: 'Following Up' }), on('outlook'))).toBe(false);
    expect(isUnsortedMail(contact({ email: 'a@x.com' }), on('outlook'))).toBe(false); // has a phone
  });
});

describe('the customer it becomes', () => {
  const now = new Date('2026-12-08T05:00:00Z'); // 12:00 in Bangkok
  const since = new Date(now.getTime() - 3 * HOUR);
  const facts = (firstIn: Date | null, o = {}) => ({ firstInAt: firstIn, lastInAt: firstIn, firstAnswerAt: null, channelName: 'Instagram (The Cloud)', channelSource: 'instagram', ...o });
  const make = (firstIn: Date | null, o: { since?: Date | null; sellerId?: string | null } = {}, c = {}) =>
    customerFromContact(contact(c), facts(firstIn), { now, since, sellerId: null, ...o });

  it('is recognised by where it came from and by the contact', () => {
    expect(make(now)).toMatchObject({ dataSource: 'respondio', externalRecordId: 'respondio:contact:5', leadType: 'online', onlineChannel: 'instagram', source: 'Instagram (The Cloud)', interestedProjects: ['The Cloud'] });
  });
  it('arrived when the customer first wrote', () => {
    const wrote = new Date(now.getTime() - 200 * DAY);
    expect(make(wrote)).toMatchObject({ originalCreatedAt: wrote, dataScope: 'operational' });
  });
  it('is a new lead of the day they wrote, not of the day it was read: the reports count by createdAt', () => {
    const wrote = new Date(now.getTime() - 200 * DAY);
    expect(make(wrote)).toMatchObject({ createdAt: wrote, importedAt: now });
    // no message: the day respond.io has for the contact; nothing known: today
    expect(make(null, {}, { created_at: wrote.getTime() / 1000 })).toMatchObject({ createdAt: wrote, originalCreatedAt: wrote });
    expect(make(null)).toMatchObject({ createdAt: now, originalCreatedAt: null, importedAt: now });
    // a message "from the future" is now
    expect(make(new Date(now.getTime() + HOUR))).toMatchObject({ createdAt: now, originalCreatedAt: now });
  });
  it('nobody is rung about a conversation from before leads were made here, however recent', () => {
    expect(make(new Date(since.getTime() - 60_000)).responseDueAt).toBeNull();
    expect(make(now, { since: null }).responseDueAt).toBeNull();
    expect(make(null).responseDueAt).toBeNull();
  });
  it('one that began after it has the 1-hour target, counted from the message', () => {
    expect(make(new Date(now.getTime() - 20 * 60_000)).responseDueAt).toEqual(new Date(now.getTime() + 40 * 60_000));
  });
  it('and not when it is read more than a day later', () => {
    expect(make(new Date(now.getTime() - 2 * DAY), { since: new Date(now.getTime() - 30 * DAY) }).responseDueAt).toBeNull();
  });
  it('silent for over a year is history, not a lead of today', () => {
    expect(make(new Date(now.getTime() - 400 * DAY), { since: new Date(0) })).toMatchObject({ dataScope: 'legacy', reportEligible: false, responseDueAt: null });
  });
  it('the seller respond.io assigned, or none; as far along as its stage', () => {
    expect(make(now, { sellerId: 'eK' }, { lifecycle: 'Qualified' })).toMatchObject({ ownerIds: ['eK'], primaryType: 'prospect' });
    expect(make(now).ownerIds).toEqual([]);
  });
});

describe('the switches', () => {
  const ready = { configured: true, migrationsDone: true };
  it('hidden means not even read; then the kill switch, the token and the start', () => {
    expect(syncOff(ready, {})).toBeNull();
    expect(syncOff(ready, { RESPONDIO_HIDDEN: 'true' })).toBe('hidden');
    expect(syncOff(ready, { RESPONDIO_SYNC_DISABLED: 'true' })).toBe('switched off');
    expect(syncOff({ ...ready, configured: false }, {})).toBe('not connected');
    expect(syncOff({ ...ready, migrationsDone: false }, {})).toBe('starting');
  });
  it('making leads is off unless it is said', () => {
    expect([{}, { RESPONDIO_CREATE_LEADS: '1' }, { RESPONDIO_CREATE_LEADS: 'true' }].map((e) => createsLeads(e))).toEqual([false, false, true]);
  });
});

describe('the webhook: only what respond.io signed', () => {
  const body = { event_type: 'message.received', contact: { id: 1 }, message: { messageId: 9 } };
  const raw = Buffer.from(JSON.stringify(body));
  const sign = (key: string, text: Buffer = raw) => createHmac('sha256', key).update(text).digest('base64');
  it('any of our keys, and nothing else', () => {
    const keys = signingKeys({ RESPONDIO_WEBHOOK_KEYS: ' one , two,' });
    expect(keys).toEqual(['one', 'two']);
    expect(webhookSigned(raw, body, sign('two'), keys)).toBe(true);
    expect(webhookSigned(raw, body, sign('three'), keys)).toBe(false);
    expect(webhookSigned(Buffer.from('{}'), {}, sign('two'), keys)).toBe(false);
    for (const h of [undefined, '', 'x']) expect(webhookSigned(raw, body, h, keys)).toBe(false);
  });
  it('without a key nothing is accepted, not even a signature made with an empty one', () => {
    expect(webhookSigned(raw, body, sign(''), signingKeys({}))).toBe(false);
  });
  it('who sent it is put where the message list has it; an event without a contact is nothing', () => {
    expect(readEvent({ ...body, sender: { source: 'user' } })?.message).toEqual({ messageId: 9, sender: { source: 'user' } });
    expect(readEvent({ event_type: 'contact.lifecycle.updated', contact: { id: 1 }, lifecycle: 'Sold' })?.contact.lifecycle).toBe('Sold');
    expect(readEvent({ event_type: 'x' })).toBeNull();
  });
});
