import {
  assetDamageInput, assetInput, disposeInput, itemDetailsInput, materialsCan, materialsFileRefusal, moneyOf, dayOf,
  nextAssetTag, qrTarget, supplierInput, tagStem, writeOffInput,
} from '../../src/inventory/materials-inventory.rules';

/**
 * Materials inventory (#34): who may do what, and what a request body may say.
 * The roles are the module's own: the POSM item master's (admin, closer and those above them) for
 * the catalogue fields, suppliers and item photos; the Inventory page's postTransaction (managers and
 * the Agency Support positions) for assets and damage.
 */
const A = (role: string, position?: string) => ({ userId: 'u', role, position });

describe('materialsCan', () => {
  it.each([
    ['super_admin', undefined, true, true],
    ['admin', undefined, true, true],
    ['manager', undefined, true, true],
    ['closer', undefined, true, false],
    ['sales', undefined, false, false],
    ['staff', undefined, false, false],
    ['marketing', undefined, false, false],
    ['staff', 'agency_support', false, true],
  ])('%s (%s): catalogue %s, assets %s', (role, position, editCatalogue, keepAssets) => {
    const can = materialsCan(A(role, position));
    expect(can.editCatalogue).toBe(editCatalogue);
    expect(can.keepAssets).toBe(keepAssets);
    expect(can.seeCosts).toBe(editCatalogue || keepAssets);
  });
});

describe('materialsFileRefusal', () => {
  it('everybody reads the photos', () => {
    for (const k of ['posm_item', 'inventory_asset', 'inventory_damage'] as const) expect(materialsFileRefusal(k, 'read', A('sales'))).toBeNull();
  });
  it('item photos follow the item master; asset and damage photos follow stock keeping', () => {
    expect(materialsFileRefusal('posm_item', 'write', A('closer'))).toBeNull();
    expect(materialsFileRefusal('posm_item', 'write', A('staff', 'agency_support'))).toMatch(/media list/);
    expect(materialsFileRefusal('inventory_asset', 'write', A('closer'))).toMatch(/Agency Support/);
    expect(materialsFileRefusal('inventory_damage', 'write', A('staff', 'agency_support'))).toBeNull();
    expect(materialsFileRefusal('inventory_asset', 'write', A('manager'))).toBeNull();
    expect(materialsFileRefusal('inventory_asset', 'write', A('sales'))).not.toBeNull();
  });
});

describe('item details', () => {
  it('reads kind, project, supplier and cost; blank clears', () => {
    expect(itemDetailsInput({ itemKind: 'asset', projectId: 'p1', supplierId: '', unitCost: '1,250.555' }))
      .toEqual({ ok: true, value: { itemKind: 'asset', projectId: 'p1', supplierId: null, unitCost: 1250.56 } });
    expect(itemDetailsInput({ unitCost: null })).toEqual({ ok: true, value: { unitCost: null } });
  });
  it('refuses a wrong kind, a negative cost and an empty change', () => {
    expect(itemDetailsInput({ itemKind: 'gift' }).ok).toBe(false);
    expect(itemDetailsInput({ unitCost: -1 }).ok).toBe(false);
    expect(itemDetailsInput({ unitCost: 'abc' }).ok).toBe(false);
    expect(itemDetailsInput({}).ok).toBe(false);
    expect(itemDetailsInput({ name: 'x' }).ok).toBe(false); // the name is POSM's, not this module's
  });
  it('money and days', () => {
    expect(moneyOf('THB 99.999', 'x')).toEqual({ ok: true, value: 100 });
    expect(moneyOf(1e13, 'x').ok).toBe(false);
    expect(dayOf('2026-02-30', 'x').ok).toBe(false);
    expect(dayOf('2026-12-15', 'x')).toEqual({ ok: true, value: new Date('2026-12-15T00:00:00.000Z') });
    expect(dayOf('15/12/2026', 'x').ok).toBe(false);
  });
});

describe('suppliers', () => {
  it('a new supplier needs a name; an edit may change one field', () => {
    expect(supplierInput({ code: 'S1' }, false).ok).toBe(false);
    expect(supplierInput({ name: '  Print Co  ', email: 'a@b.co' }, false)).toEqual({ ok: true, value: { name: 'Print Co', email: 'a@b.co' } });
    expect(supplierInput({ phone: '02' }, true)).toEqual({ ok: true, value: { phone: '02' } });
    expect(supplierInput({}, true).ok).toBe(false);
  });
  it('refuses a bad email and a non-boolean active flag', () => {
    expect(supplierInput({ name: 'X', email: 'nope' }, false).ok).toBe(false);
    expect(supplierInput({ isActive: 'yes' }, true).ok).toBe(false);
  });
});

describe('assets', () => {
  it('a new asset needs its item; the tag may be left empty', () => {
    expect(assetInput({}, false).ok).toBe(false);
    expect(assetInput({ itemId: 'i1', tag: '' }, false)).toEqual({ ok: true, value: { itemId: 'i1' } });
    expect(assetInput({ itemId: 'i1', tag: 'STAND-001', room: 'Sales gallery', status: 'in_use', condition: 'new', purchaseCost: '5000', purchasedAt: '2026-12-01' }, false))
      .toEqual({ ok: true, value: { itemId: 'i1', tag: 'STAND-001', room: 'Sales gallery', status: 'in_use', condition: 'new', purchaseCost: 5000, purchasedAt: new Date('2026-12-01T00:00:00Z') } });
  });
  it('an edit cannot change the item, remove the tag, or dispose', () => {
    expect(assetInput({ itemId: 'i2' }, true).ok).toBe(false);
    expect(assetInput({ tag: '' }, true).ok).toBe(false);
    expect(assetInput({ status: 'disposed' }, true)).toEqual({ ok: false, error: expect.stringMatching(/Dispose/) });
  });
  it('a tag is safe on a label, in a QR code and in a link', () => {
    expect(assetInput({ itemId: 'i1', tag: 'A B' }, false).ok).toBe(false);
    expect(assetInput({ itemId: 'i1', tag: '<x>' }, false).ok).toBe(false);
    expect(assetInput({ itemId: 'i1', tag: 'x'.repeat(41) }, false).ok).toBe(false);
  });
});

describe('damage', () => {
  it('a write-off needs a location, a whole quantity and what happened', () => {
    expect(writeOffInput({ locationId: 'l1', qty: '3', reason: 'Rain' })).toEqual({ ok: true, value: { locationId: 'l1', qty: 3, reason: 'Rain' } });
    expect(writeOffInput({ locationId: 'l1', qty: 0, reason: 'x' }).ok).toBe(false);
    expect(writeOffInput({ locationId: 'l1', qty: 1.5, reason: 'x' }).ok).toBe(false);
    expect(writeOffInput({ qty: 1, reason: 'x' }).ok).toBe(false);
    expect(writeOffInput({ locationId: 'l1', qty: 1, reason: '  ' }).ok).toBe(false);
  });
  it('asset damage is damaged or broken, and may send it for repair', () => {
    expect(assetDamageInput({ reason: 'Dropped' })).toEqual({ ok: true, value: { condition: 'damaged', reason: 'Dropped' } });
    expect(assetDamageInput({ reason: 'Dropped', condition: 'broken', sendForRepair: true }))
      .toEqual({ ok: true, value: { condition: 'broken', reason: 'Dropped', status: 'under_repair' } });
    expect(assetDamageInput({ reason: 'x', condition: 'good' }).ok).toBe(false);
    expect(disposeInput({}).ok).toBe(false);
    expect(disposeInput({ reason: 'Beyond repair' })).toEqual({ ok: true, value: { reason: 'Beyond repair' } });
  });
});

describe('tags and QR codes', () => {
  it('numbers from the item code, after the highest in use, case aside', () => {
    expect(tagStem('stand a/1')).toBe('STAND-A-1');
    expect(tagStem('***')).toBe('ASSET');
    expect(nextAssetTag('STAND', [])).toBe('STAND-001');
    expect(nextAssetTag('stand', ['STAND-001', 'stand-007', 'OTHER-099'])).toBe('STAND-008');
    expect(nextAssetTag('ST.1', ['ST.1-001', 'ST.1-002'])).toBe('ST.1-003');
  });
  it('a QR code opens the Inventory page on the item or the asset, and carries no access of its own', () => {
    expect(qrTarget('https://app.example/', 'item', 'LF A&B')).toBe('https://app.example/inventory?item=LF%20A%26B');
    expect(qrTarget('https://app.example', 'asset', 'STAND-001')).toBe('https://app.example/inventory?asset=STAND-001');
  });
});
