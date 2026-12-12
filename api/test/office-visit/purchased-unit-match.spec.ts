import {
  MangoSaleForUnit, PurchasedUnitView, anchorIsEmpty, anchorOf, anchorPrefilter, customerFirst, customerNameKey,
  isAnchorCustomer, mangoKeyOf, mangoNotOnADeal, mangoPurchaseStatusOf, mangoRefOfUnitNo, mangoSaleVisible, mangoUnitNo,
  mangoUnitOf, mangoUnitView, mangoWordWhere, parseMangoKey, phoneKey, purchasedUnitWrite, roomSplit, storedMangoUnitView,
} from '../../src/office-visit/old-customer.rules';

/**
 * "A. Customer's Purchased Unit" did not find the customer's unit (2026-12-10).
 *
 * It searched deals only, only those the person recording the visit is on, and with an empty search
 * only the deals filed under the visit's lead. These hold the rules that replace that: the visit's
 * customer is recognised by lead, phone or exact name - never by part of a name - and a sale that
 * exists only in Mango is offered, labelled as Mango's, and saved as the visit's Unit, not as a deal.
 */

const sale = (o: Partial<MangoSaleForUnit> = {}): MangoSaleForUnit => ({
  maincode: 'MG1', docno: 'BK6512001', bookNumber: 'BK6512001', contractNumber: null,
  projectName: 'LOVE IT WONGAMAT', unitCode: 'LIW-B320', room: '320', building: 'B', roomType: '1 Bedroom',
  customerName: 'MR. GLEB ZHURAVLEV', saleName: 'Ploy',
  bookDate: new Date('2026-03-01'), contractDate: null, transferDate: null, cancelled: false,
  ...o,
});

describe('recognising the visit\'s customer', () => {
  it('a name: titles, nicknames, punctuation and word order do not matter', () => {
    const key = customerNameKey('Mr. Gleb Zhuravlev');
    expect(key).toBe('gleb zhuravlev');
    for (const same of ['ZHURAVLEV GLEB', 'MR. GLEB ZHURAVLEV', 'Khun Gleb  Zhuravlev', 'K.Gleb Zhuravlev', 'Gleb Zhuravlev (Gleb)', 'gleb, zhuravlev']) {
      expect(customerNameKey(same)).toBe(key);
    }
  });

  it('Thai titles are taken off, and Thai vowels stay with their letters', () => {
    expect(customerNameKey('นางสาวสมหญิง ใจดี')).toBe(customerNameKey('สมหญิง ใจดี'));
    expect(customerNameKey('คุณสมชาย รักไทย')).toBe(customerNameKey('รักไทย สมชาย'));
    expect(customerNameKey('สมชาย')).not.toBe('');
  });

  it('NEGATIVE - nothing to compare: empty, too short, or what a form fills in for nobody', () => {
    for (const none of ['', '  ', null, undefined, 'Mr. Li', 'Walk-in customer', 'Customer']) expect(customerNameKey(none)).toBe('');
  });

  it('a phone: digits only, +66 read as 0, too short is nothing', () => {
    expect(phoneKey('081-234-5678')).toBe('0812345678');
    expect(phoneKey('+66 81 234 5678')).toBe('0812345678');
    expect(phoneKey('0066812345678')).toBe('0812345678');
    expect(phoneKey('+7 916 123 45 67')).toBe('79161234567');
    expect(phoneKey('1234')).toBe('');
    expect(phoneKey(null)).toBe('');
  });

  const anchor = anchorOf([{ name: 'Mr. Gleb Zhuravlev', phones: ['081-234-5678'] }], ['L9']);

  it('the same lead, or the same phone, is the customer', () => {
    expect(isAnchorCustomer({ leadId: 'L9' }, anchor, false)).toBe(true);
    expect(isAnchorCustomer({ leadId: 'L2', phones: ['+66 81 234 5678'] }, anchor, false)).toBe(true);
  });

  it('the exact name is the customer - where a name may count, and unless the phones differ', () => {
    expect(isAnchorCustomer({ name: 'ZHURAVLEV GLEB' }, anchor, true)).toBe(true);
    // a deal filed under ANOTHER lead belongs to that lead's customer: its name does not count
    expect(isAnchorCustomer({ leadId: 'L2', name: 'Gleb Zhuravlev' }, anchor, false)).toBe(false);
    // two people with one name and two numbers are two customers
    expect(isAnchorCustomer({ name: 'Gleb Zhuravlev', phones: ['0899999999'] }, anchor, true)).toBe(false);
  });

  it('NEGATIVE - part of a name is not the customer: typing "Gleb" lists nobody\'s units', () => {
    expect(isAnchorCustomer({ name: 'Gleb' }, anchor, true)).toBe(false);
    expect(isAnchorCustomer({ name: 'Gleb Zhuravlev Jr' }, anchor, true)).toBe(false);
    const typedOnlyFirst = anchorOf([{ name: 'Gleb' }]);
    expect(isAnchorCustomer({ name: 'Gleb Zhuravlev' }, typedOnlyFirst, true)).toBe(false);
  });

  it('an empty form is no customer at all', () => {
    expect(anchorIsEmpty(anchorOf([{ name: '', phones: [''] }]))).toBe(true);
    expect(anchorIsEmpty(anchor)).toBe(false);
  });

  it('the database is asked loosely - the longest word, the last four digits - and the match is made after', () => {
    expect(anchorPrefilter(anchor)).toEqual({ nameWords: ['zhuravlev'], phoneTails: ['5678'] });
  });
});

describe('searching a unit', () => {
  it('a building letter and a room are split, so "B320" finds building B, room 320', () => {
    expect(roomSplit('b320')).toEqual({ building: 'b', room: '320' });
    expect(roomSplit('A-1203')).toEqual({ building: 'A', room: '1203' });
    expect(roomSplit('1203')).toBeNull();
    expect(roomSplit('harmonia')).toBeNull();
    expect(roomSplit('bk6512001x')).toBeNull();
  });

  it('a Mango word matches the buyer, project, room, building or a number, and the split room', () => {
    const w = JSON.stringify(mangoWordWhere({ word: 'b320' }));
    for (const f of ['customerName', 'projectName', 'room', 'unitCode', 'building', 'bookNumber', 'contractNumber', 'docno']) expect(w).toContain(`"${f}"`);
    expect(w).toContain('{"AND":[{"building":{"contains":"b","mode":"insensitive"}},{"room":{"contains":"320","mode":"insensitive"}}]}');
  });
});

describe('a sale only Mango has', () => {
  it('booked is reserved; a contract or a transfer is a purchase; cancelled is none', () => {
    expect(mangoPurchaseStatusOf(sale())).toBe('reserved');
    expect(mangoPurchaseStatusOf(sale({ contractDate: new Date() }))).toBe('purchased');
    expect(mangoPurchaseStatusOf(sale({ transferDate: new Date() }))).toBe('purchased');
    expect(mangoPurchaseStatusOf(sale({ cancelled: true, contractDate: new Date() }))).toBeNull();
  });

  it('the room reads the way the team writes it', () => {
    expect(mangoUnitOf(sale())).toBe('B320');
    expect(mangoUnitOf(sale({ building: 'อาคาร A', room: '909' }))).toBe('อาคาร A 909');
    expect(mangoUnitOf(sale({ building: null }))).toBe('320');
    expect(mangoUnitOf(sale({ room: null }))).toBe('LIW-B320');
    expect(mangoUnitOf(sale({ room: null, unitCode: null }))).toBeNull();
  });

  it('it is labelled as Mango\'s, with Mango\'s numbers, and keyed so the save can find it', () => {
    const v = mangoUnitView(sale({ contractNumber: 'CT-77' }));
    expect(v).toMatchObject({
      bookingId: 'mango:MG1:BK6512001', bookingNo: 'CT-77', source: 'mango', leadId: null, customerPhone: null,
      customerName: 'MR. GLEB ZHURAVLEV', projectName: 'LOVE IT WONGAMAT', unit: 'B320', propertyType: '1 Bedroom',
      purchaseStatus: 'reserved', purchaseStatusLabel: 'Reserved', dealDeleted: false,
    });
    expect(v.label).toBe('LOVE IT WONGAMAT · Unit B320 · 1 Bedroom · Mango');
    expect(mangoUnitView(sale()).bookingNo).toBe('BK6512001');
  });

  it('the key goes there and back; anything else is not a Mango key', () => {
    expect(parseMangoKey(mangoKeyOf({ maincode: 'MG2', docno: 'A:1' }))).toEqual({ maincode: 'MG2', docno: 'A:1' });
    for (const no of ['d1', '', null, 'mango:', 'mango:MG1', 'mango::x', 'mango:MG1:']) expect(parseMangoKey(no)).toBeNull();
  });

  it('a sale that is the same as a deal in the list is shown once, as the deal', () => {
    const rows = [sale({ contractNumber: 'BK-0042' }), sale({ docno: 'BK2', bookNumber: 'BK2', room: '321', customerName: 'Ms Other' })];
    const deals = [{ bookingId: 'd1', bookingNo: 'BK-0042', projectName: 'Harmonia', unit: 'A-1203', customerName: 'Mr Old' }];
    expect(mangoNotOnADeal(rows, deals).map((r) => r.docno)).toEqual(['BK2']);
    // and by project + unit when the numbers differ
    const byUnit = [{ bookingId: 'd2', bookingNo: 'X-1', projectName: 'Love It Wongamat', unit: 'B320', customerName: null }];
    expect(mangoNotOnADeal([sale()], byUnit)).toEqual([]);
    expect(mangoNotOnADeal([sale()], [])).toHaveLength(1);
  });

  it('who sees it: management all, anybody else their own sales and the visit\'s customer\'s', () => {
    const anchor = anchorOf([{ name: 'Gleb Zhuravlev' }]);
    const none = anchorOf([]);
    expect(mangoSaleVisible(sale(), none, { everyDeal: true, userId: 'm1', sellerId: null })).toBe(true);
    expect(mangoSaleVisible(sale(), none, { everyDeal: false, userId: 'u2', sellerId: 'u2' })).toBe(true);
    expect(mangoSaleVisible(sale(), anchor, { everyDeal: false, userId: 's1', sellerId: 'u2' })).toBe(true);
    // NEGATIVE - somebody else's sale to somebody else
    expect(mangoSaleVisible(sale(), none, { everyDeal: false, userId: 's1', sellerId: 'u2' })).toBe(false);
    expect(mangoSaleVisible(sale(), anchorOf([{ name: 'Gleb' }]), { everyDeal: false, userId: 's1', sellerId: null })).toBe(false);
  });
});

describe('saving a Mango sale as the visit\'s unit', () => {
  it('is readable text in the Unit, with Mango\'s key at the end, read back exactly', () => {
    const text = mangoUnitNo(sale());
    expect(text).toBe('LOVE IT WONGAMAT B320 [Mango MG1/BK6512001]');
    expect(mangoRefOfUnitNo(text)).toEqual({ maincode: 'MG1', docno: 'BK6512001' });
    expect(mangoUnitNo(sale({ projectName: null, room: null, unitCode: null }))).toBe('Unit not recorded [Mango MG1/BK6512001]');
    for (const typed of ['B320', '', null, '[Mango]', 'Mango B320']) expect(mangoRefOfUnitNo(typed)).toBeNull();
  });

  it('a sale that has left Mango is still shown as stored, marked as gone', () => {
    const v = storedMangoUnitView('LOVE IT WONGAMAT B320 [Mango MG1/BK6512001]', { maincode: 'MG1', docno: 'BK6512001' });
    expect(v).toMatchObject({ bookingId: 'mango:MG1:BK6512001', unit: 'LOVE IT WONGAMAT B320', dealDeleted: true, source: 'mango', label: 'LOVE IT WONGAMAT B320 · Mango' });
  });

  const STORED = 'LOVE IT WONGAMAT B320 [Mango MG1/BK6512001]';

  it('a new Mango choice: never a deal id - the caller checks the sale and writes its Unit', () => {
    expect(purchasedUnitWrite({ sent: 'mango:MG1:BK1', sentProvided: true, oldCustomer: true }))
      .toEqual({ bookingId: null, mango: { maincode: 'MG1', docno: 'BK1' } });
  });

  it('the one already stored is not re-judged', () => {
    expect(purchasedUnitWrite({ sent: 'mango:MG1:BK6512001', sentProvided: true, storedUnitNo: STORED, oldCustomer: true }))
      .toEqual({ bookingId: null });
  });

  it('NEGATIVE - a Mango key on any other visit is refused, not written anywhere', () => {
    expect(purchasedUnitWrite({ sent: 'mango:MG1:BK1', sentProvided: true, oldCustomer: false }).error).toMatch(/old customer/);
  });

  it('a deal, no unit, or leaving the old-customer report takes the Mango unit away', () => {
    expect(purchasedUnitWrite({ sent: 'd1', sentProvided: true, storedUnitNo: STORED, oldCustomer: true })).toEqual({ unitNo: null });
    expect(purchasedUnitWrite({ sent: null, sentProvided: true, storedUnitNo: STORED, oldCustomer: true })).toEqual({ unitNo: null });
    expect(purchasedUnitWrite({ sent: undefined, sentProvided: false, storedUnitNo: STORED, oldCustomer: false })).toEqual({ unitNo: null });
  });

  it('CONTROL - an edit that does not touch the unit, a typed Unit, and a deal visit are left as they are', () => {
    expect(purchasedUnitWrite({ sent: undefined, sentProvided: false, storedUnitNo: STORED, oldCustomer: true })).toEqual({});
    expect(purchasedUnitWrite({ sent: null, sentProvided: true, storedUnitNo: STORED, unitNoSent: true, oldCustomer: true })).toEqual({});
    expect(purchasedUnitWrite({ sent: 'd1', sentProvided: true, storedUnitNo: 'B320', oldCustomer: true })).toEqual({});
  });
});

describe('the list', () => {
  const v = (id: string, customer: boolean): PurchasedUnitView => ({
    bookingId: id, bookingNo: id, leadId: customer ? 'L9' : 'L1', customerName: null, customerPhone: null, projectName: null,
    interestedProjects: [], unit: null, building: null, floor: null, propertyType: null, purchaseStatus: 'purchased',
    purchaseStatusLabel: 'Purchased', label: id, dealDeleted: false, source: 'deal',
  });

  it('the visit\'s customer\'s units first, each once, and the cap never cuts them before others', () => {
    const list = [v('a', false), v('b', true), v('c', false), v('b', true), v('d', true)];
    const mine = (x: PurchasedUnitView) => x.leadId === 'L9';
    expect(customerFirst(list, mine, 10).map((x) => x.bookingId)).toEqual(['b', 'd', 'a', 'c']);
    expect(customerFirst(list, mine, 2).map((x) => x.bookingId)).toEqual(['b', 'd']);
  });
});
