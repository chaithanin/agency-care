import {
  afterMessage, channelWhere, cleanLabels, cleanPipeline, clip, draftPrompt, fileKind, fileNameOf, followUpInstant, hasFile, historyDetails, isLineBotCommand, isMetaFileUrl,
  likeText, lineTextOf, phonePart, replyState, servedMime, stagesOf, waFileKind, waitingOn,
} from '../../src/inbox/inbox.rules';

/** Unified Inbox (owner, 2026-12-08): the rules with no database. */
const at = (bkk: string) => new Date(`${bkk}+07:00`);
const open = { status: 'open', lastAt: at('2026-12-08T10:00'), lastInAt: at('2026-12-08T10:00'), resolvedAt: null, deletedAt: null, blockedAt: null };

describe('what a new message does to its chat', () => {
  it('the newest message is the one the list shows', () => {
    expect(afterMessage(open, { direction: 'out', text: 'Yes, it is free', sentAt: at('2026-12-08T10:05') })).toEqual({ lastAt: at('2026-12-08T10:05'), lastText: 'Yes, it is free', lastDirection: 'out' });
    // an old message that arrives late changes nothing
    expect(afterMessage(open, { direction: 'in', text: 'Older', sentAt: at('2026-12-07T09:00') })).toEqual({});
  });

  it('a resolved or deleted chat comes back only for something said after that', () => {
    const closed = { ...open, status: 'resolved', resolvedAt: at('2026-12-08T11:00'), deletedAt: at('2026-12-08T12:00') };
    expect(afterMessage(closed, { direction: 'in', text: 'Late', sentAt: at('2026-12-08T10:30') })).not.toHaveProperty('status');
    expect(afterMessage(closed, { direction: 'in', text: 'Again', sentAt: at('2026-12-08T13:00') })).toMatchObject({ status: 'open', resolvedAt: null, deletedAt: null });
  });

  it('a blocked contact stays out, and their message is still kept as the last one', () => {
    const blocked = { ...open, status: 'resolved', resolvedAt: at('2026-12-08T11:00'), blockedAt: at('2026-12-08T11:00') };
    const out = afterMessage(blocked, { direction: 'in', text: 'Hello?', sentAt: at('2026-12-08T13:00') });
    expect(out).toMatchObject({ lastText: 'Hello?' });
    expect(out).not.toHaveProperty('status');
  });

  it('whose turn it is', () => {
    expect(waitingOn({ status: 'open', lastDirection: 'in' })).toBe('us');
    expect(waitingOn({ status: 'open', lastDirection: 'out' })).toBe('customer');
    expect(waitingOn({ status: 'resolved', lastDirection: 'in' })).toBeNull();
  });

  it('one line of text, never half an emoji', () => {
    expect(clip(' two\n lines ')).toBe('two lines');
    expect(clip('   ')).toBeNull();
    expect(clip(`${'a'.repeat(8)}😀😀`, 10)).toBe(`${'a'.repeat(8)}…`);
  });
});

describe('whether a reply can go out', () => {
  const on = { connected: true, repliesOn: true };
  const now = at('2026-12-08T10:00');
  const c = (x: object) => ({ channel: 'whatsapp', blockedAt: null, lastInAt: at('2026-12-07T10:01'), ...x });

  it('WhatsApp, Facebook and Instagram: 24 hours from their last message. LINE: always', () => {
    expect(replyState(c({}), on, now)).toEqual({ can: true, why: null, until: at('2026-12-08T10:01') });
    expect(replyState(c({ lastInAt: at('2026-12-07T10:00') }), on, now)).toMatchObject({ can: false, why: 'window' });
    expect(replyState(c({ channel: 'facebook', lastInAt: null }), on, now)).toMatchObject({ can: false, why: 'window' });
    expect(replyState(c({ channel: 'line', lastInAt: at('2026-01-01T10:00') }), on, now)).toEqual({ can: true, why: null, until: null });
  });

  it('the reason that has to be solved first is the one shown', () => {
    expect(replyState(c({ blockedAt: now }), { connected: false, repliesOn: false }, now).why).toBe('blocked');
    expect(replyState(c({}), { connected: false, repliesOn: false }, now).why).toBe('not_connected');
    expect(replyState(c({}), { connected: true, repliesOn: false }, now).why).toBe('off');
  });
});

describe('what people type', () => {
  it('a follow-up is for the end of the working day, and never for a day that has passed', () => {
    const now = at('2026-12-08T10:00');
    expect(followUpInstant('2026-12-08', now)).toEqual(at('2026-12-08T18:00'));
    expect(followUpInstant('2026-12-08', at('2026-12-08T20:00'))).toEqual(at('2026-12-08T23:59'));
    expect(followUpInstant('2026-12-07', now)).toEqual({ error: 'The follow-up day has already passed' });
    for (const bad of ['', '2026-13-01', '8/12/2026', null, 5]) expect(followUpInstant(bad, now)).toHaveProperty('error');
    // 00:30 in Bangkok is still yesterday in London
    expect(followUpInstant('2026-12-08', at('2026-12-08T00:30'))).toEqual(at('2026-12-08T18:00'));
  });

  it('labels: trimmed, once each whatever the capitals, at most 10 of 30 characters', () => {
    expect(cleanLabels([' VIP ', 'vip', 'Sea  view', ''])).toEqual(['VIP', 'Sea view']);
    expect(cleanLabels(['x'.repeat(31)])).toHaveProperty('error');
    expect(cleanLabels(Array.from({ length: 11 }, (_, i) => `l${i}`))).toHaveProperty('error');
    expect(cleanLabels('VIP')).toHaveProperty('error');
    expect(cleanLabels([{ a: 1 }])).toHaveProperty('error');
  });

  it('a phone as people write it finds the WhatsApp id', () => {
    expect(phonePart('081 234 5678')).toBe('812345678');
    expect(phonePart('+66 81-234-5678')).toBe('66812345678');
    expect(phonePart('12')).toBeNull();
    expect(phonePart('unit 320')).toBeNull();
    expect(likeText('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('a channel filter is one of ours, or nothing', () => {
    expect(channelWhere('line')).toEqual({ channel: 'line' });
    expect(channelWhere('whatsapp:123')).toEqual({ channel: 'whatsapp', accountId: '123' });
    for (const bad of ['email', '', undefined, { channel: 'line' }]) expect(channelWhere(bad)).toBeNull();
  });

  it('a board keeps the ids of its stages when they are renamed or moved', () => {
    let n = 0;
    const id = () => `new${++n}`;
    expect(cleanPipeline({ name: ' Sales  2 ', stages: [{ id: 'b', name: 'Second' }, { id: 'a', name: 'First, renamed' }, { name: 'Third' }] }, id))
      .toEqual({ name: 'Sales 2', stages: [{ id: 'b', name: 'Second' }, { id: 'a', name: 'First, renamed' }, { id: 'new1', name: 'Third' }] });
    expect(cleanPipeline({ name: 'x', stages: [{ name: 'One' }, { name: 'one' }] }, id)).toEqual({ error: 'Two stages are called "one"' });
    expect(cleanPipeline({ name: 'x', stages: [] }, id)).toHaveProperty('error');
    expect(cleanPipeline({ name: '', stages: [{ name: 'One' }] }, id)).toHaveProperty('error');
    expect(cleanPipeline({ name: 'x', stages: Array.from({ length: 13 }, (_, i) => ({ name: `s${i}` })) }, id)).toHaveProperty('error');
    expect(stagesOf([{ id: 'a', name: 'A', colour: 'red' }, null, { id: 1 }])).toEqual([{ id: 'a', name: 'A' }]);
  });
});

describe('LINE', () => {
  it('what is typed to the bot is not conversation', () => {
    for (const t of ['help', ' Status ', 'ผูก', 'AG-12AB']) expect(isLineBotCommand(t)).toBe(true);
    for (const t of ['help me please', 'AG-1 is full', 'hello']) expect(isLineBotCommand(t)).toBe(false);
  });
  it('every kind of message says something', () => {
    expect(lineTextOf({ type: 'text', text: 'Hi' })).toBe('Hi');
    expect(lineTextOf({ type: 'file', fileName: 'plan.pdf' })).toBe('[file] plan.pdf');
    expect(lineTextOf({ type: 'location', title: 'Kata', address: 'Phuket' })).toBe('[location] Kata, Phuket');
    expect(lineTextOf({ type: 'sticker' })).toBe('[sticker]');
  });
});

describe('files from strangers', () => {
  it('only plain pictures, sound, video and PDF are ever shown; the rest is a download', () => {
    expect(servedMime('image/jpeg')).toBe('image/jpeg');
    expect(servedMime('audio/ogg; codecs=opus')).toBe('audio/ogg');
    for (const bad of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', '', null]) expect(servedMime(bad)).toBe('application/octet-stream');
  });
  it('a link is fetched only from Meta', () => {
    expect(isMetaFileUrl('https://scontent.xx.fbcdn.net/v/1.jpg')).toBe(true);
    expect(isMetaFileUrl('https://lookaside.fbsbx.com/ig/1')).toBe(true);
    for (const bad of ['http://scontent.fbcdn.net/1', 'https://evilfbcdn.net/1', 'https://fbcdn.net.evil.example/1', 'https://169.254.169.254/', 'file:///etc/passwd', null]) expect(isMetaFileUrl(bad)).toBe(false);
  });
  it('a name cannot leave its folder or its header', () => {
    expect(fileNameOf('document', { document: { filename: '../../a"b\r\nc.pdf' } }, null, at('2026-12-08T10:00'))).toBe('.._.._a_b__c.pdf');
    expect(fileNameOf('image', {}, 'image/jpeg', at('2026-12-08T10:05'))).toBe('image-20261208-1005.jpg');
  });
  it('what WhatsApp takes from us, and how the page shows what comes in', () => {
    expect([waFileKind('image/png'), waFileKind('application/pdf'), waFileKind('audio/ogg;codecs=opus'), waFileKind('text/html'), waFileKind('video/mp4')]).toEqual(['image', 'document', 'audio', null, null]);
    expect([fileKind('sticker'), fileKind('voice'), fileKind('video'), fileKind('document', 'image/png'), fileKind('document', 'image/svg+xml')]).toEqual(['image', 'audio', 'video', 'image', 'file']);
    expect(hasFile('line', 'sticker')).toBe(false);
    expect(hasFile('whatsapp', 'sticker')).toBe(true);
    expect(hasFile('whatsapp', 'text')).toBe(false);
  });
});

describe('the AI draft and the history', () => {
  it('the model sees the last 30 lines and never our notes', () => {
    const messages = [...Array.from({ length: 40 }, (_, i) => ({ direction: i % 2 ? 'out' : 'in', text: `line ${i}` })), { direction: 'note', text: 'He is difficult' }];
    const p = draftPrompt({ name: 'Ann', seller: null, interest: 'Test Residence', messages });
    expect(p).not.toContain('difficult');
    expect(p).not.toContain('line 9\n');
    expect(p).toContain('CUSTOMER: line 10\nUS: line 11');
    expect(p).toContain('Interested in: Test Residence');
  });
  it('a change is shown with its old and its new value', () => {
    expect(historyDetails({ changes: ['assigned to', 'labels'], before: { 'assigned to': null, labels: [] }, after: { 'assigned to': 'Mali', labels: ['VIP', 'Sea'] } }))
      .toBe('Assigned to: none → Mali · Labels: none → VIP, Sea');
    expect(historyDetails({ changes: ['note'], after: { note: 'Call him' } })).toBe('Note: Call him');
    expect(historyDetails(null)).toBe('');
  });
});
