import {
  MATERIAL_STAGES, MATERIAL_STAGE_LABEL, MAX_ITEMS, MAX_QTY, MaterialAction,
  actionRefusal, allowedActions, canFulfil, canSeeMaterialRequest, canTouchMaterialFiles, cleanFields, cleanItems,
  ASKING_STAGES, SPENDING_MOVES, approvedAtOf, proofWhere, STOCK_PROMISE_LOCK, freeStockLines, promiseBreach, isMaterialManager, isMaterialStage, itemsSummary, materialRequestNo, promisedByItem, proofRefusal,
  reservationMessage, seesAllMaterialRequests, shortageMessage, shortages, storedItems, withTrail,
} from '../../src/material-request/material-request.rules';
import { createdBy } from '../../src/common/created-by';
import { ownsAdRequest } from '../../src/advertising/advertising-access';
import { inventoryCan } from '../../src/inventory/inventory.permissions';

/**
 * Marketing Material Requests - the rules (2026-11-18).
 *
 * The owner's three answers are each pinned here: one approval by a manager; stock deducted on
 * delivery by whoever may move stock; and a request seen by its writer, by management and by the
 * people who will hand it over.
 */

const ANNA = { userId: 'u-anna', role: 'sales', position: 'sales', name: 'Anna' };          // wrote the request
const BOB = { userId: 'u-bob', role: 'sales', position: 'sales', name: 'Bob' };             // somebody else
const MGR = { userId: 'u-mgr', role: 'manager', position: null, name: 'Manager' };
const SUPPORT = { userId: 'u-sup', role: 'sales', position: 'agency_support', name: 'Sup' }; // a POSITION, not a role
const req = (stage: string, createdById: string | null = 'u-anna') => ({ stage, createdById });

describe('who created a record', () => {
  it('needs both ids present and equal', () => {
    expect(createdBy('u1', { createdById: 'u1' })).toBe(true);
    expect(createdBy('u1', { createdById: 'u2' })).toBe(false);
    expect(createdBy(null, { createdById: null })).toBe(false);
    expect(createdBy('', { createdById: '' })).toBe(false);
    expect(createdBy('u1', null)).toBe(false);
  });

  it('is the one function advertising asks too', () => {
    for (const [u, r] of [['u1', { createdById: 'u1' }], ['u1', { createdById: 'u2' }], [null, { createdById: null }]] as const) {
      expect(ownsAdRequest(u, r)).toBe(createdBy(u, r));
    }
  });
});

describe('the stages', () => {
  it('are these six, each with a label', () => {
    expect(MATERIAL_STAGES).toEqual(['draft', 'pending', 'approved', 'rejected', 'delivered', 'cancelled']);
    for (const s of MATERIAL_STAGES) expect(MATERIAL_STAGE_LABEL[s]).toBeTruthy();
    expect(isMaterialStage('approved')).toBe(true);
    expect(isMaterialStage('running')).toBe(false);
    expect(isMaterialStage(undefined)).toBe(false);
  });
});

describe('who is who', () => {
  it('management is decided from the permanent role', () => {
    for (const role of ['manager', 'super_admin', 'admin']) expect(isMaterialManager({ userId: 'u', role })).toBe(true);
    for (const role of ['sales', 'closer', 'marketing', 'staff', 'agency_user', undefined]) expect(isMaterialManager({ userId: 'u', role })).toBe(false);
  });

  it('who may hand stock out is the inventory\'s own rule, not a second list', () => {
    for (const a of [ANNA, BOB, MGR, SUPPORT, { userId: 'u', role: 'admin', position: 'sales' }, { userId: 'u', role: 'staff', position: 'agency_support_manager' }]) {
      expect(canFulfil(a)).toBe(inventoryCan.postTransaction({ userId: a.userId, role: a.role ?? undefined, position: a.position }));
    }
    expect(canFulfil(SUPPORT)).toBe(true);   // the position, with an ordinary role
    expect(canFulfil(ANNA)).toBe(false);
  });

  it('management and the people who hand stock out see every request; everybody else their own', () => {
    expect(seesAllMaterialRequests(MGR)).toBe(true);
    expect(seesAllMaterialRequests(SUPPORT)).toBe(true);
    expect(seesAllMaterialRequests(ANNA)).toBe(false);
    expect(canSeeMaterialRequest(ANNA, req('draft'))).toBe(true);
    expect(canSeeMaterialRequest(BOB, req('draft'))).toBe(false);
    expect(canSeeMaterialRequest(SUPPORT, req('approved'))).toBe(true);
    expect(canSeeMaterialRequest(BOB, null)).toBe(false);
  });

  it('whoever may see a request may work with its files', () => {
    expect(canTouchMaterialFiles).toBe(canSeeMaterialRequest);
  });
});

describe('what may be done to a request, and by whom', () => {
  const can = (a: MaterialAction, actor: typeof ANNA | typeof MGR, r: ReturnType<typeof req>) => actionRefusal(a, actor, r) === null;

  it('its writer changes and submits it while it is a draft, or after it was rejected', () => {
    for (const stage of ['draft', 'rejected']) {
      expect(can('edit', ANNA, req(stage))).toBe(true);
      expect(can('submit', ANNA, req(stage))).toBe(true);
    }
    for (const stage of ['pending', 'approved', 'delivered', 'cancelled']) {
      expect(can('edit', ANNA, req(stage))).toBe(false);
      expect(can('submit', ANNA, req(stage))).toBe(false);
      // management is held to the same stages: an approved request is not quietly rewritten
      expect(can('edit', MGR, req(stage))).toBe(false);
    }
  });

  it('somebody else\'s draft is not theirs to change; a manager may', () => {
    expect(actionRefusal('edit', BOB, req('draft'))).toBe('This request is not yours');
    expect(actionRefusal('submit', BOB, req('draft'))).toBe('This request is not yours');
    expect(can('edit', MGR, req('draft'))).toBe(true);
  });

  it('ONE approval, by a manager, of a request that is waiting', () => {
    expect(can('approve', MGR, req('pending'))).toBe(true);
    expect(can('reject', MGR, req('pending'))).toBe(true);
    for (const stage of ['draft', 'approved', 'rejected', 'delivered', 'cancelled']) {
      expect(can('approve', MGR, req(stage))).toBe(false);
      expect(can('reject', MGR, req(stage))).toBe(false);
    }
    expect(actionRefusal('approve', ANNA, req('pending'))).toBe('Only a manager can approve a request');
    expect(actionRefusal('reject', SUPPORT, req('pending'))).toBe('Only a manager can reject a request');
  });

  it('delivery: whoever may move stock, and only once it is approved', () => {
    expect(can('deliver', SUPPORT, req('approved'))).toBe(true);
    expect(can('deliver', MGR, req('approved'))).toBe(true);
    expect(actionRefusal('deliver', ANNA, req('approved'))).toBe('Your role cannot hand out stock');
    for (const stage of ['draft', 'pending', 'rejected', 'delivered', 'cancelled']) {
      expect(actionRefusal('deliver', MGR, req(stage))).toBe('Only an approved request can be delivered');
    }
  });

  it('cancelling: the writer until it is approved, a manager until it is delivered, nobody after', () => {
    for (const stage of ['draft', 'pending', 'rejected']) expect(can('cancel', ANNA, req(stage))).toBe(true);
    expect(actionRefusal('cancel', ANNA, req('approved'))).toBe('Only a manager can cancel an approved request');
    expect(can('cancel', MGR, req('approved'))).toBe(true);
    expect(actionRefusal('cancel', MGR, req('delivered'))).toMatch(/delivered request cannot be cancelled/);
    expect(actionRefusal('cancel', MGR, req('cancelled'))).toBe('This request is already cancelled');
    expect(actionRefusal('cancel', BOB, req('draft'))).toBe('This request is not yours');
  });

  it('the buttons a page shows are exactly the actions that would not be refused', () => {
    expect(allowedActions(ANNA, req('draft'))).toEqual({ edit: true, submit: true, approve: false, reject: false, deliver: false, cancel: true });
    expect(allowedActions(MGR, req('pending'))).toEqual({ edit: false, submit: false, approve: true, reject: true, deliver: false, cancel: true });
    expect(allowedActions(SUPPORT, req('approved'))).toEqual({ edit: false, submit: false, approve: false, reject: false, deliver: true, cancel: false });
    expect(allowedActions(MGR, req('delivered'))).toEqual({ edit: false, submit: false, approve: false, reject: false, deliver: false, cancel: false });
    for (const actor of [ANNA, BOB, MGR, SUPPORT]) {
      for (const stage of MATERIAL_STAGES) {
        const shown = allowedActions(actor, req(stage));
        for (const a of Object.keys(shown) as MaterialAction[]) expect(shown[a]).toBe(actionRefusal(a, actor, req(stage)) === null);
      }
    }
  });
});

describe('the items asked for', () => {
  const catalogue = [
    { id: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', isActive: true },
    { id: 'i2', code: 'BAG', name: 'Tote bag', unit: 'pcs', isActive: true },
    { id: 'old', code: 'OLD', name: 'Old flyer', unit: 'pcs', isActive: false },
  ];

  it('are stored with the name, code and unit copied from the media list', () => {
    expect(cleanItems([{ itemId: 'i1', qty: 100 }, { itemId: 'i2', qty: '20' }], catalogue)).toEqual({
      items: [
        { itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 100 },
        { itemId: 'i2', code: 'BAG', name: 'Tote bag', unit: 'pcs', qty: 20 },
      ],
      error: null,
    });
  });

  it('the same item twice is ONE line with the quantities added', () => {
    expect(cleanItems([{ itemId: 'i1', qty: 60 }, { itemId: 'i1', qty: 40 }], catalogue).items).toEqual([
      { itemId: 'i1', code: 'BRO-A', name: 'Brochure A', unit: 'pcs', qty: 100 },
    ]);
  });

  it('nothing, or not a list, is refused', () => {
    for (const raw of [[], undefined, null, 'i1', {}]) expect(cleanItems(raw, catalogue).error).toBe('Add at least one item');
  });

  it('an item that is not on the media list, or has left it, is refused by name', () => {
    expect(cleanItems([{ itemId: 'nope', qty: 1 }], catalogue).error).toBe('Choose every item from the list');
    expect(cleanItems([{ itemId: 'old', qty: 1 }], catalogue).error).toBe('Old flyer is no longer on the media list');
  });

  it('a quantity must be a whole number, 1 or more, and within reason', () => {
    for (const qty of [0, -5, 1.5, 'abc', '', null, undefined]) {
      expect(cleanItems([{ itemId: 'i1', qty }], catalogue).error).toBe('Quantity for Brochure A must be a whole number, 1 or more');
    }
    expect(cleanItems([{ itemId: 'i1', qty: MAX_QTY }], catalogue).error).toBeNull();
    expect(cleanItems([{ itemId: 'i1', qty: MAX_QTY + 1 }], catalogue).error).toMatch(/Quantity for Brochure A is more than 100,000/);
    // the limit is on the line after merging, not on each row that was typed
    expect(cleanItems([{ itemId: 'i1', qty: MAX_QTY }, { itemId: 'i1', qty: 1 }], catalogue).error).toMatch(/more than/);
  });

  it('a refusal returns no items at all - never a partly cleaned list', () => {
    expect(cleanItems([{ itemId: 'i1', qty: 5 }, { itemId: 'nope', qty: 1 }], catalogue).items).toEqual([]);
  });

  it('there is a limit on how many different items', () => {
    const big = Array.from({ length: MAX_ITEMS + 1 }, (_, n) => ({ id: `x${n}`, name: `Item ${n}`, isActive: true }));
    const lines = big.map((b) => ({ itemId: b.id, qty: 1 }));
    expect(cleanItems(lines, big).error).toBe(`No more than ${MAX_ITEMS} different items in one request`);
    expect(cleanItems(lines.slice(0, MAX_ITEMS), big).error).toBeNull();
  });

  it('what is stored is read back defensively', () => {
    expect(storedItems(null)).toEqual([]);
    expect(storedItems('x')).toEqual([]);
    expect(storedItems([{ itemId: 'i1', name: 'Brochure A', qty: 3 }, { itemId: 'i2', qty: 0 }, { qty: 4 }, null])).toEqual([
      { itemId: 'i1', code: null, name: 'Brochure A', unit: null, qty: 3 },
    ]);
  });

  it('the list shows them in a line, and says how many more', () => {
    const items = [
      { itemId: 'a', code: null, name: 'Brochure A', unit: null, qty: 100 },
      { itemId: 'b', code: null, name: 'Tote bag', unit: null, qty: 20 },
      { itemId: 'c', code: null, name: 'Pen', unit: null, qty: 50 },
    ];
    expect(itemsSummary([])).toBe('');
    expect(itemsSummary(items.slice(0, 1))).toBe('Brochure A x100');
    expect(itemsSummary(items.slice(0, 2))).toBe('Brochure A x100, Tote bag x20');
    expect(itemsSummary(items)).toBe('Brochure A x100, Tote bag x20 +1 more');
  });
});

describe('the other fields', () => {
  it('only what a client may set comes through - not the stage, the trail or the owner', () => {
    const { data } = cleanFields({ agencyId: ' ag1 ', purpose: ' Open house ', stage: 'approved', approvals: [], createdById: 'u-x', requestNo: 'MR-1', items: [] });
    expect(data).toEqual({ agencyId: 'ag1', purpose: 'Open house' });
  });

  it('only the fields that were sent are returned, so an edit leaves the rest alone', () => {
    expect(cleanFields({ note: 'x' }).data).toEqual({ note: 'x' });
    expect(cleanFields({}).data).toEqual({});
    expect(cleanFields(null).data).toEqual({});
  });

  it('empty text is null, and long text is cut', () => {
    expect(cleanFields({ purpose: '   ', deliverTo: '', note: null }).data).toEqual({ purpose: null, deliverTo: null, note: null });
    expect(cleanFields({ purpose: 'x'.repeat(500) }).data.purpose).toHaveLength(200);
  });

  it('an agency sent empty is refused rather than stored', () => {
    expect(cleanFields({ agencyId: '' }).error).toBe('Please choose an agency');
    expect(cleanFields({ agencyId: 42 }).error).toBe('Please choose an agency');
  });

  it('the needed-by date is a real day, stored as a day', () => {
    expect(cleanFields({ neededBy: '2026-11-30' }).data.neededBy?.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(cleanFields({ neededBy: '2026-11-30T17:00:00+07:00' }).data.neededBy?.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(cleanFields({ neededBy: '' }).data).toEqual({ neededBy: null });
    expect(cleanFields({ neededBy: null }).data).toEqual({ neededBy: null });
    // 30 February must not become 2 March
    expect(cleanFields({ neededBy: '2026-02-30' }).error).toBe('Needed-by date is not a real date');
    expect(cleanFields({ neededBy: 'soon' }).error).toBe('Needed-by date is not a real date');
  });
});

describe('the request number', () => {
  it('is MR, the business day, and the next number that day', () => {
    expect(materialRequestNo('2026-11-18', 0)).toBe('MR-20261118-01');
    expect(materialRequestNo('2026-11-18', 9)).toBe('MR-20261118-10');
    expect(materialRequestNo('2026-11-18', 120)).toBe('MR-20261118-121');
  });
});

describe('handing it over', () => {
  const items = [
    { itemId: 'i1', code: null, name: 'Brochure A', unit: 'pcs', qty: 100 },
    { itemId: 'i2', code: null, name: 'Tote bag', unit: 'pcs', qty: 20 },
    { itemId: 'i3', code: null, name: 'Pen', unit: 'pcs', qty: 50 },
  ];

  it('nothing is short when the location covers every line, exactly included', () => {
    expect(shortages(items, { i1: 100, i2: 500, i3: 50 })).toEqual([]);
  });

  it('EVERY short line is named, not the first', () => {
    expect(shortages(items, { i1: 20, i2: 20 })).toEqual([
      { itemId: 'i1', name: 'Brochure A', unit: 'pcs', needed: 100, onHand: 20 },
      { itemId: 'i3', name: 'Pen', unit: 'pcs', needed: 50, onHand: 0 },
    ]);
  });

  it('a balance that is missing or below zero counts as nothing on hand', () => {
    expect(shortages(items.slice(0, 1), { i1: -3 })).toEqual([{ itemId: 'i1', name: 'Brochure A', unit: 'pcs', needed: 100, onHand: 0 }]);
  });

  it('the refusal says where, and what each line needs against what is there', () => {
    expect(shortageMessage(shortages(items, { i1: 20, i2: 20 }), 'Main Warehouse'))
      .toBe('Not enough stock at Main Warehouse: Brochure A needs 100, 20 on hand; Pen needs 50, 0 on hand');
  });

  it('a delivery needs proof attached first - the Distribution log\'s rule, carried over', () => {
    expect(proofRefusal(0)).toMatch(/Attach the delivery proof/);
    expect(proofRefusal(1)).toBeNull();
    expect(proofRefusal(5)).toBeNull();
  });
});

describe('the trail', () => {
  const entry = { action: 'approve' as const, byId: 'u-mgr', byName: 'Manager', at: '2026-11-18T03:00:00.000Z', note: null };

  it('adds a line and never rewrites what is there', () => {
    const before = [{ ...entry, action: 'submit' as const, byId: 'u-anna' }];
    const after = withTrail(before, entry);
    expect(after).toEqual([before[0], entry]);
    expect(before).toHaveLength(1);
  });

  it('starts from nothing when there is nothing', () => {
    expect(withTrail(null, entry)).toEqual([entry]);
    expect(withTrail('x', entry)).toEqual([entry]);
  });
});

// ─── stock that is already promised (2026-11-18) ──────────────────────────────

describe('an approval promises stock', () => {
  /**
   * Stock was checked once, at delivery. Two requests for the last box could both be approved,
   * and the second agency was told yes and handed nothing. A reservation is "an approved request
   * not yet delivered", read back from the requests - nothing is stored for it.
   */
  const line = (itemId: string, name: string, qty: number) => ({ itemId, code: null, name, unit: 'pcs', qty });
  const items = [line('i1', 'Brochure A', 100), line('i2', 'Tote bag', 20)];

  it('what is promised is the sum over approved requests, item by item', () => {
    expect(promisedByItem([
      { items: [line('i1', 'Brochure A', 250), line('i2', 'Tote bag', 5)] },
      { items: [line('i1', 'Brochure A', 30)] },
    ])).toEqual({ i1: 280, i2: 5 });
    expect(promisedByItem([])).toEqual({});
    // a row whose items cannot be read promises nothing, rather than breaking every approval
    expect(promisedByItem([{ items: null }, { items: 'x' }])).toEqual({});
  });

  it('free is what is in stock less what is promised', () => {
    expect(freeStockLines(items, { i1: 300, i2: 50 }, { i1: 250 })).toEqual([
      { itemId: 'i1', name: 'Brochure A', unit: 'pcs', asked: 100, inStock: 300, promised: 250, free: 50, short: true },
      { itemId: 'i2', name: 'Tote bag', unit: 'pcs', asked: 20, inStock: 50, promised: 0, free: 50, short: false },
    ]);
  });

  it('exactly enough free is enough', () => {
    expect(freeStockLines(items.slice(0, 1), { i1: 350 }, { i1: 250 })[0]).toMatchObject({ free: 100, short: false });
    expect(freeStockLines(items.slice(0, 1), { i1: 349 }, { i1: 250 })[0]).toMatchObject({ free: 99, short: true });
  });

  it('more promised than there is leaves nothing free - never a negative number on the screen', () => {
    expect(freeStockLines(items.slice(0, 1), { i1: 40 }, { i1: 90 })[0]).toMatchObject({ inStock: 40, promised: 90, free: 0, short: true });
    expect(freeStockLines(items.slice(0, 1), {}, {})[0]).toMatchObject({ inStock: 0, promised: 0, free: 0, short: true });
  });

  it('the refusal names every short line with the numbers that make it short', () => {
    const lines = freeStockLines([...items, line('i3', 'Pen', 10)], { i1: 300, i2: 50, i3: 4 }, { i1: 250 });
    expect(reservationMessage(lines)).toBe(
      'Not enough free stock to approve: Brochure A - 100 asked, 50 free (300 in stock, 250 promised to other approved requests); Pen - 10 asked, 4 free (4 in stock)',
    );
  });

  it('a request is shown what is free only while it is still asking', () => {
    expect(ASKING_STAGES).toEqual(['draft', 'pending', 'rejected']);
  });
});

describe('a move that would break a promise', () => {
  it('fits within what is free', () => {
    expect(promiseBreach('Brochure A', 60, 310, [{ requestNo: 'MR-1', qty: 250 }])).toBeNull();
    expect(promiseBreach('Brochure A', 5, 5, [])).toBeNull();
  });

  it('one more than free is refused, naming the requests', () => {
    expect(promiseBreach('Brochure A', 61, 310, [{ requestNo: 'MR-1', qty: 200 }, { requestNo: 'MR-2', qty: 50 }]))
      .toBe('Only 60 Brochure A free - 250 promised to approved material requests (MR-1, MR-2). Deliver or cancel one of those first, or receive more stock.');
  });

  it('more promised than there is: nothing free, never a negative number', () => {
    expect(promiseBreach('Pen', 1, 3, [{ requestNo: 'MR-1', qty: 10 }])).toMatch(/^Only 0 Pen free - 10 promised/);
  });

  it('a long list is cut at five', () => {
    const many = Array.from({ length: 7 }, (_, n) => ({ requestNo: `MR-${n}`, qty: 1 }));
    expect(promiseBreach('Pen', 1, 7, many)).toContain('(MR-0, MR-1, MR-2, MR-3, MR-4 and 2 more)');
  });

  it('spending is an issue or a distribution - nothing else', () => {
    expect(SPENDING_MOVES).toEqual(['issue', 'distribution']);
  });

  it('the lock is transaction-scoped - a session lock through a pool leaks', () => {
    expect(STOCK_PROMISE_LOCK).toBe("SELECT pg_advisory_xact_lock(hashtext('material_request_approval'))");
  });
});

describe('when a request was approved', () => {
  it('the last approval in the trail', () => {
    expect(approvedAtOf([
      { action: 'submit', at: '2026-11-01T00:00:00Z' },
      { action: 'approve', at: '2026-11-02T00:00:00Z' },
      { action: 'reject', at: '2026-11-03T00:00:00Z' },
      { action: 'approve', at: '2026-11-04T00:00:00Z' },
      { action: 'deliver', at: '2026-11-05T00:00:00Z' },
    ])?.toISOString()).toBe('2026-11-04T00:00:00.000Z');
  });

  it('nothing when there is no approval, no trail, or a time that cannot be read', () => {
    expect(approvedAtOf([{ action: 'submit', at: '2026-11-01T00:00:00Z' }])).toBeNull();
    expect(approvedAtOf(null)).toBeNull();
    expect(approvedAtOf('x')).toBeNull();
    expect(approvedAtOf([{ action: 'approve', at: 'soon' }])).toBeNull();
  });

  it('proof is the files attached after it - or all of them when there is no approval to go by', () => {
    const at = new Date('2026-11-04T00:00:00Z');
    expect(proofWhere('r1', at)).toEqual({ entity: 'material_request', entityId: 'r1', createdAt: { gt: at } });
    expect(proofWhere('r1', null)).toEqual({ entity: 'material_request', entityId: 'r1' });
  });
});
