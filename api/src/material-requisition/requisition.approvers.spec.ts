import { appliesTo, approversFor, AssignmentRow, checkAssignment, checkItemSettings, checkSetting, financeFor } from './requisition.approvers';
import { priceLine, repriceLine } from './requisition.pricing';

const row = (roleKey: AssignmentRow['roleKey'], userId: string, agencyId: string | null = null, projectId: string | null = null): AssignmentRow => ({ roleKey, userId, agencyId, projectId });
const ctx = { agencyId: 'A', projectId: 'P' };
const none = { assigned: [], all: [] };

describe('appliesTo', () => {
  it('a missing scope means all; a named scope must match', () => {
    expect(appliesTo(row('approver_l1', 'u'), ctx)).toBe(true);
    expect(appliesTo(row('approver_l1', 'u', 'A'), ctx)).toBe(true);
    expect(appliesTo(row('approver_l1', 'u', 'B'), ctx)).toBe(false);
    expect(appliesTo(row('approver_l1', 'u', null, 'P'), ctx)).toBe(true);
    expect(appliesTo(row('approver_l1', 'u', null, 'Q'), ctx)).toBe(false);
    expect(appliesTo(row('approver_l1', 'u', 'A', 'Q'), ctx)).toBe(false);
  });
  it('a project-scoped assignment never applies to a request that has no project', () => {
    expect(appliesTo(row('approver_l1', 'u', null, 'P'), { agencyId: 'A', projectId: null })).toBe(false);
  });
});

describe('level 1', () => {
  it('explicit assignments for this agency win over everything else', () => {
    const r = approversFor(1, [row('approver_l1', 'x', 'A')], ctx, { assigned: ['m1'], all: ['m1', 'm2'] });
    expect(r).toEqual({ userIds: ['x'], tier: 'explicit' });
  });
  it('an assignment for every agency counts as explicit too, and assignments for another agency do not', () => {
    expect(approversFor(1, [row('approver_l1', 'g')], ctx, none)).toEqual({ userIds: ['g'], tier: 'explicit' });
    expect(approversFor(1, [row('approver_l1', 'o', 'B')], ctx, { assigned: ['m1'], all: [] })).toEqual({ userIds: ['m1'], tier: 'agency-assigned' });
  });
  it('without explicit ones, the support managers assigned to the agency; without those, every support manager', () => {
    expect(approversFor(1, [], ctx, { assigned: ['m1', 'm1', 'm2'], all: ['m1', 'm2', 'm3'] })).toEqual({ userIds: ['m1', 'm2'], tier: 'agency-assigned' });
    expect(approversFor(1, [], ctx, { assigned: [], all: ['m3', 'm4'] })).toEqual({ userIds: ['m3', 'm4'], tier: 'any-support-manager' });
  });
  it('nobody at all is a visible answer, not a guess', () => {
    expect(approversFor(1, [], ctx, none)).toEqual({ userIds: [], tier: 'none' });
  });
  it('level-2 and finance assignments are not level-1 approvers', () => {
    expect(approversFor(1, [row('approver_l2', 'y'), row('finance', 'f')], ctx, none).tier).toBe('none');
  });
});

describe('level 2', () => {
  it('only explicit assignments; there is no cover', () => {
    expect(approversFor(2, [], ctx, { assigned: ['m1'], all: ['m1'] })).toEqual({ userIds: [], tier: 'none' });
    expect(approversFor(2, [row('approver_l2', 'k')], ctx, none)).toEqual({ userIds: ['k'], tier: 'explicit' });
  });
  it('one made for this project (or agency) beats one made for everybody', () => {
    const r = approversFor(2, [row('approver_l2', 'global'), row('approver_l2', 'proj', null, 'P'), row('approver_l2', 'ag', 'A'), row('approver_l2', 'other', null, 'Q')], ctx, none);
    expect(r).toEqual({ userIds: ['proj', 'ag'], tier: 'explicit' });
  });
  it('an assignment that was closed is simply not in the rows given', () => {
    expect(approversFor(2, [], ctx, none).tier).toBe('none');
  });
});

describe('finance', () => {
  it('lists who may record a payment for this request, once each', () => {
    expect(financeFor([row('finance', 'f1'), row('finance', 'f1'), row('finance', 'f2', 'B'), row('approver_l2', 'x')], ctx)).toEqual(['f1']);
  });
});

describe('checkAssignment', () => {
  it('accepts the three roles, with optional scopes', () => {
    expect(checkAssignment({ roleKey: 'approver_l2', userId: ' u1 ', projectId: 'P' })).toEqual({ ok: true, value: { roleKey: 'approver_l2', userId: 'u1', agencyId: null, projectId: 'P' } });
    expect(checkAssignment({ roleKey: 'finance', userId: 'u', agencyId: '' }).ok).toBe(true);
  });
  it.each([[{}], [{ roleKey: 'admin', userId: 'u' }], [{ roleKey: 'finance' }], [{ roleKey: 'finance', userId: 'u', agencyId: 5 }], [null], ['x']])('refuses %p', (b) => expect(checkAssignment(b).ok).toBe(false));
});

describe('settings', () => {
  it('accepts a VAT percent and a true/false, and nothing else', () => {
    expect(checkSetting('vat_rate_default', '7.00')).toEqual({ ok: true, value: '7.00' });
    expect(checkSetting('vat_rate_default', 10)).toEqual({ ok: true, value: '10' });
    expect(checkSetting('require_payment_before_issue', false)).toEqual({ ok: true, value: 'false' });
    for (const [k, v] of [['vat_rate_default', '101'], ['vat_rate_default', '-1'], ['vat_rate_default', '7.005'], ['vat_rate_default', ''], ['require_payment_before_issue', 'yes'], ['nope', '1']]) expect(checkSetting(k, v).ok).toBe(false);
  });
});

describe('checkItemSettings', () => {
  it('reads only what is given and leaves the rest alone', () => {
    expect(checkItemSettings({ agencyVisible: true, unitPrice: '1070.00', pricingType: 'PAID', maxPerRequest: 20, lowStockThreshold: null })).toEqual({
      ok: true, value: { agencyVisible: true, unitPrice: '1070.00', pricingType: 'PAID', maxPerRequest: 20, lowStockThreshold: null },
    });
    expect(checkItemSettings({})).toEqual({ ok: true, value: {} });
  });
  it.each([[{ agencyVisible: 'yes' }], [{ pricingType: 'GIFT' }], [{ unitPrice: '12.345' }], [{ unitPrice: -1 }], [{ unitPrice: true }], [{ maxPerRequest: 0 }], [{ maxPerRequest: 1.5 }], [{ lowStockThreshold: -1 }]])('refuses %p', (b) => expect(checkItemSettings(b).ok).toBe(false));
});

describe('repriceLine', () => {
  it('re-prices a lowered quantity from the frozen unit price, exactly as priceLine would have at that quantity', () => {
    const item = { pricingType: 'PAID' as const, unitPrice: 10000, includesVat: true, vatApplicable: true };
    const sent = priceLine(item, 3, 700); // unit 93.46, 3 → 280.38, VAT 19.63
    expect(sent).toEqual({ unitExVat: 9346, lineExVat: 28038, lineVat: 1963 });
    expect(repriceLine(sent.unitExVat, true, 2, 700)).toEqual({ lineExVat: 18692, lineVat: 1308 }); // 186.92, VAT 13.0844 → 13.08
    expect(repriceLine(sent.unitExVat, true, 3, 700)).toEqual({ lineExVat: sent.lineExVat, lineVat: sent.lineVat });
    expect(repriceLine(9346, false, 2, 700)).toEqual({ lineExVat: 18692, lineVat: 0 });
    expect(repriceLine(9346, true, 0, 700)).toEqual({ lineExVat: 0, lineVat: 0 });
    expect(() => repriceLine(9346, true, -1, 700)).toThrow(RangeError);
  });
});
