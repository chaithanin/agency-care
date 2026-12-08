import * as ExcelJS from 'exceljs';
import { ago, as, chat, world } from './world';

/** Unified Inbox (owner, 2026-12-08): Pipeline and Activity History. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const mgr = as('u-mgr');
const bkkDay = (hours = 0) => new Date(Date.now() + (hours + 7) * 3600_000).toISOString().slice(0, 10);
const seed = () => world({
  customerLead: [{ id: 'c1', name: 'Ann Customer', phone: '081 234 5678', ownerIds: ['e-sal'] }, { id: 'c2', name: 'Bob Old', dataScope: 'legacy' }, { id: 'c3', name: 'Lost One', status: 'lost' }],
  inboxConversation: [chat('a', { customerLeadId: 'c1', lastText: 'Newest', lastAt: ago(1) }), chat('a2', { customerLeadId: 'c1', channel: 'facebook', accountId: '1', contactId: '2', lastText: 'Older', lastAt: ago(9) }), chat('n', { name: 'Nobody Yet' })],
});

describe('the boards', () => {
  it('the first person to look finds Sales ready, and two looking at once make one', async () => {
    const w = seed();
    const [a, b] = await Promise.all([w.board.pipelines(mgr), w.board.pipelines(as('u-ont'))]);
    expect(a).toEqual(b);
    expect(a.map((p) => [p.name, p.stages.map((s) => s.name)])).toEqual([['Sales', ['Received message', 'Sent project information', 'Sent price', 'Closed deal']]]);
  });

  it('a person is on a board once, with their newest chat; moving them changes no customer', async () => {
    const w = seed();
    await w.board.pipelines(mgr);
    const before = JSON.stringify(w.db.rows.customerLead);
    const { id } = await w.board.add(mgr, 'sales', { customerId: 'c1' });
    await expect(w.board.add(mgr, 'sales', { chatId: 'a2' })).rejects.toMatchObject({ status: 409, message: 'Ann Customer is already on this board' });
    await w.board.add(mgr, 'sales', { chatId: 'n', stageId: 'price' });
    await w.board.move(mgr, id, 'information');
    const { cards } = await w.board.cards(mgr, 'sales');
    expect(cards.map((c) => [c.name, c.stageId, c.chatId, c.lastText, c.seller]).sort()).toEqual([['Ann Customer', 'information', 'a', 'Newest', 'Sak Sales'], ['Nobody Yet', 'price', 'n', 'Hello', null]]);
    expect(JSON.stringify(w.db.rows.customerLead)).toBe(before);
    await expect(w.board.move(mgr, id, 'nothing')).rejects.toMatchObject({ status: 400 });
    await w.board.takeOff(mgr, id);
    expect((await w.board.cards(mgr, 'sales')).cards).toHaveLength(1);
  });

  it('a follow-up given here is the customer’s own', async () => {
    const w = seed();
    await w.board.pipelines(mgr);
    const day = bkkDay(48);
    await w.board.add(mgr, 'sales', { customerId: 'c1', followUpOn: day });
    await w.board.add(mgr, 'sales', { chatId: 'n', followUpOn: day });
    expect((await w.board.cards(mgr, 'sales')).cards.map((c) => c.followUpOn)).toEqual([day, day]);
    expect(w.db.rows.customerLead[0].nextFollowUpAt).toEqual(new Date(`${day}T18:00:00+07:00`));
    // refused before the card is made, not after
    await expect(w.board.add(mgr, 'sales', { customerId: 'c3', followUpOn: day })).rejects.toMatchObject({ status: 400 });
    expect(w.db.rows.inboxCard).toHaveLength(2);
  });

  it('templates: a stage with people in it cannot be removed, and the last template cannot be deleted', async () => {
    const w = seed();
    const [sales] = await w.board.pipelines(mgr);
    await w.board.add(mgr, 'sales', { customerId: 'c1', stageId: 'price' });
    await expect(w.board.save(mgr, 'sales', { name: 'Sales', stages: sales.stages.filter((s) => s.id !== 'price') })).rejects.toMatchObject({ message: 'Move the people out of "Sent price" before you remove it' });
    await w.board.save(mgr, 'sales', { name: 'Sales', stages: [...sales.stages.filter((s) => s.id !== 'closed').reverse(), { name: 'Won' }] });
    expect((await w.board.pipelines(mgr))[0].stages.map((s) => s.name)).toEqual(['Sent price', 'Sent project information', 'Received message', 'Won']);
    expect((await w.board.cards(mgr, 'sales')).cards[0].stageId).toBe('price');
    await expect(w.board.remove(mgr, 'sales')).rejects.toMatchObject({ status: 400 });
    await expect(w.board.create(mgr, { name: 'sales', stages: [{ name: 'One' }] })).rejects.toMatchObject({ status: 409 });
    const other = await w.board.create(mgr, { name: 'Events', stages: [{ name: 'Invited' }] });
    await w.board.remove(mgr, 'sales');
    expect((await w.board.pipelines(mgr)).map((p) => p.id)).toEqual([other.id]);
    expect(w.db.rows.inboxCard).toHaveLength(0);
    expect(w.db.rows.customerLead).toHaveLength(3);
  });

  it('who can be added: customers by name or phone, chats with no customer, and no old imported data', async () => {
    const w = seed();
    const names = async (s: unknown) => (await w.board.people(mgr, s)).map((p) => p.name);
    expect(await names('ann')).toEqual(['Ann Customer']);
    expect(await names('081 234 5678')).toEqual(['Ann Customer']);
    expect(await names('bob')).toEqual([]);
    expect(await names('nobody')).toEqual(['Nobody Yet']);
    expect(await names('a')).toEqual([]);
    expect(await names(undefined)).toEqual([]);
  });

  it('a card whose customer was deleted is left out', async () => {
    const w = seed();
    await w.board.pipelines(mgr);
    await w.board.add(mgr, 'sales', { customerId: 'c3' });
    w.db.rows.customerLead.pop();
    expect((await w.board.cards(mgr, 'sales')).cards).toEqual([]);
  });
});

describe('Activity History', () => {
  it('chats, boards and the tasks made here, each with its old and new value, and nothing else', async () => {
    const w = seed();
    await w.audit.log('u-mgr', 'update', 'deal', 'd1', { name: 'Not ours' });
    await w.audit.log('u-mgr', 'create', 'task', 't-other', { after: { title: 'Not ours either' } });
    await w.board.pipelines(mgr);
    const { id } = await w.board.add(mgr, 'sales', { customerId: 'c1' });
    await w.board.move(mgr, id, 'price');
    await w.inbox.note(mgr, 'n', 'Call him');
    await w.inbox.makeTask(mgr, 'n', { title: 'Call Nobody' } as any);
    await w.settle();
    const h = await w.history.list(mgr, {});
    expect(h.items.map((i) => `${i.staff} | ${i.activity} | ${i.record} | ${i.details}`).sort()).toEqual([
      'Mali Manager | Changed | Pipeline: Ann Customer | Stage on Sales: Received message → Sent price',
      'Mali Manager | Created | Message: Nobody Yet | Note: Call him',
      'Mali Manager | Created | Pipeline: Ann Customer | Template: Sales · Stage: Received message',
      'Mali Manager | Created | Task: Call Nobody | ',
    ]);
    expect((await w.history.list(mgr, { search: 'SENT PRICE' })).total).toBe(1);
    expect((await w.history.list(mgr, { from: bkkDay(24) })).total).toBe(0);
    expect(await w.history.list(mgr, { page: '2', size: '10' })).toMatchObject({ total: 4, page: 2, size: 10, items: [] });
    expect((await w.history.list(mgr, { size: '9999' })).size).toBe(25);
  });

  it('a WhatsApp reply is logged with the number only: the history names the person, or shows the number', async () => {
    const w = world({ customerLead: [{ id: 'c9', name: 'Ann Customer' }], inboxConversation: [chat('k', { channel: 'whatsapp', contactId: '661', customerLeadId: 'c9' })] });
    await w.audit.log('u-mgr', 'create', 'wa_message', 'w1', { waId: '661', length: 5 });
    await w.audit.log('u-mgr', 'create', 'wa_message', 'w2', { waId: '662', length: 5 });
    await w.settle();
    const { items } = await w.history.list(mgr, {});
    expect(items.map((i) => `${i.record} | ${i.details}`).sort()).toEqual(['Message: +662 | WhatsApp message sent', 'Message: Ann Customer | WhatsApp message sent']);
    expect((await w.history.list(mgr, { search: 'ann cust' })).total).toBe(1);
  });

  it('the Excel file has the same rows', async () => {
    const w = seed();
    await w.inbox.change(mgr, 'n', { labels: ['VIP'] });
    await w.settle();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await w.history.excel(mgr, {})) as never);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).getCell(1).value).toBe('Date & time');
    expect([2, 3, 4, 5].map((c) => ws.getRow(2).getCell(c).value)).toEqual(['Mali Manager', 'Changed', 'Conversation: Nobody Yet', 'Labels: none → VIP']);
  });
});
