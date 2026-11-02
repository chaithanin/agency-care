import {
  agencyRateChanges, agreementExpired, bangkokToday, canSetAgencyRate, canSetDefaultRates, effectiveAgencyRate,
  parseAgencyType, parseRate, readAgencyRateInput,
} from './agency-rate.rules';
import { CommissionSettingsService } from './commission-settings.service';
import { AgencyService } from '../agency/agency.service';

const D = { companyDefaultPct: 8, freelanceDefaultPct: 3 };
const TODAY = '2026-09-24';

describe('the rate a new deal starts from (owner, 2026-09-24)', () => {
  it('Company with no contract rate → 8%; Freelance → 3%', () => {
    expect(effectiveAgencyRate({ agencyType: 'company' }, D, TODAY)).toMatchObject({ ratePct: 8, source: 'default' });
    expect(effectiveAgencyRate({ agencyType: 'freelance' }, D, TODAY)).toMatchObject({ ratePct: 3, source: 'default' });
  });

  it('a negotiated contract rate (e.g. 10%) wins while the agreement is in force', () => {
    const r = effectiveAgencyRate({ agencyType: 'company', commissionRatePct: 10, agreementExpiry: '2026-12-31' }, D, TODAY);
    expect(r).toMatchObject({ ratePct: 10, source: 'contract' });
  });

  it('agreement expired and not renewed → back to the default for its type; the contract rate is kept on file', () => {
    const r = effectiveAgencyRate({ agencyType: 'company', commissionRatePct: 10, agreementExpiry: '2026-09-23' }, D, TODAY);
    expect(r).toMatchObject({ ratePct: 8, source: 'expired_default', contractRatePct: 10 });
    expect(r.explanation).toContain('Agreement expired');
  });

  it('the expiry day itself still counts (Bangkok date)', () => {
    expect(agreementExpired('2026-09-24', TODAY)).toBe(false);
    expect(agreementExpired(null, TODAY)).toBe(false);
    expect(bangkokToday(new Date('2026-09-23T17:30:00Z'))).toBe('2026-09-24'); // 00:30 in Bangkok
  });

  it('no type yet → no rate (existing agencies start here; nobody guesses)', () => {
    expect(effectiveAgencyRate({}, D, TODAY)).toMatchObject({ ratePct: null, source: 'no_type' });
  });

  it('a changed company default is followed by every agency without a contract rate', () => {
    expect(effectiveAgencyRate({ agencyType: 'company' }, { companyDefaultPct: 9, freelanceDefaultPct: 3 }, TODAY).ratePct).toBe(9);
  });
});

describe('reading the form', () => {
  it('rates: blank → null; 0, negatives, over 100 and words are refused; two decimals kept', () => {
    expect(parseRate('')).toEqual({ value: null });
    expect(parseRate(null)).toEqual({ value: null });
    expect(parseRate('10')).toEqual({ value: 10 });
    expect(parseRate(7.555)).toEqual({ value: 7.56 });
    for (const bad of [0, -1, 101, 'ten']) expect(parseRate(bad).error).toBeTruthy();
  });

  it('types: company / freelance only', () => {
    expect(parseAgencyType('Company')).toEqual({ value: 'company' });
    expect(parseAgencyType('')).toEqual({ value: null });
    expect(parseAgencyType('broker').error).toBeTruthy();
  });

  it('a body that does not mention the fields is "not present" — nobody is refused for saving other fields', () => {
    expect(readAgencyRateInput({ name: 'A' })).toEqual({ present: false });
    expect(readAgencyRateInput({ agencyType: 'company', commissionRatePct: '' })).toEqual({ present: true, agencyType: 'company', commissionRatePct: null });
  });

  it('history: one row per field that really changed', () => {
    expect(agencyRateChanges({ agencyType: 'company', commissionRatePct: 10 }, { agencyType: 'company', commissionRatePct: 10 })).toEqual([]);
    expect(agencyRateChanges({ agencyType: null, commissionRatePct: null }, { agencyType: 'company', commissionRatePct: 10 })).toEqual([
      { field: 'agency_type', fromValue: null, toValue: 'company' },
      { field: 'commission_rate_pct', fromValue: null, toValue: '10' },
    ]);
  });

  it('who may change what', () => {
    for (const r of ['manager', 'admin', 'super_admin']) expect(canSetAgencyRate(r)).toBe(true);
    for (const r of ['sales', 'closer', 'staff', null]) expect(canSetAgencyRate(r)).toBe(false);
    expect(canSetDefaultRates('admin')).toBe(true);
    expect(canSetDefaultRates('super_admin')).toBe(true);
    expect(canSetDefaultRates('manager')).toBe(false);
  });
});

// ── the agency form's save path ─────────────────────────────────────────────────────

const user = (role: string) => ({ id: 'u1', name: 'Julian', role }) as never;

function agencyService(before: Record<string, unknown>) {
  const prisma: any = {
    agency: {
      findUnique: jest.fn().mockResolvedValue({ id: 'a1', ...before }),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'a1', ...before, ...data })),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    commissionRateChange: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const svc = new AgencyService(prisma, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  jest.spyOn(svc as any, 'assertCanEditAgency').mockResolvedValue(undefined);
  jest.spyOn(svc as any, 'get').mockResolvedValue({ id: 'a1', ...before });
  jest.spyOn(svc as any, 'notifyCtn').mockReturnValue(undefined);
  return { svc, prisma };
}

describe('saving an agency', () => {
  it('a manager sets Company + 10%: saved, and both changes go into the history', async () => {
    const { svc, prisma } = agencyService({ agencyType: null, commissionRatePct: null });
    await svc.update('a1', { agencyType: 'company', commissionRatePct: 10 } as never, 'u1', user('manager'));
    expect(prisma.agency.update.mock.calls[0][0].data).toMatchObject({ agencyType: 'company', commissionRatePct: 10 });
    expect(prisma.commissionRateChange.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(prisma.commissionRateChange.createMany.mock.calls[0][0].data[0]).toMatchObject({ scope: 'agency', agencyId: 'a1', changedByName: 'Julian' });
  });

  it('a salesperson changing the rate is refused', async () => {
    const { svc, prisma } = agencyService({ agencyType: 'company', commissionRatePct: null });
    await expect(svc.update('a1', { commissionRatePct: 10 } as never, 'u1', user('sales'))).rejects.toThrow(/manager or an administrator/);
    expect(prisma.agency.update).not.toHaveBeenCalled();
  });

  it('a salesperson saving the form with the rate unchanged is NOT refused', async () => {
    const { svc, prisma } = agencyService({ agencyType: 'company', commissionRatePct: 10 });
    await svc.update('a1', { name: 'New name', agencyType: 'company', commissionRatePct: 10 } as never, 'u1', user('sales'));
    expect(prisma.agency.update).toHaveBeenCalled();
    expect(prisma.commissionRateChange.createMany).not.toHaveBeenCalled();
  });

  it('a contract rate without a type is refused', async () => {
    const { svc } = agencyService({ agencyType: null, commissionRatePct: null });
    await expect(svc.update('a1', { commissionRatePct: 10 } as never, 'u1', user('admin'))).rejects.toThrow(/agency type/);
  });

  it('clearing the rate (back to the default) is a change and is logged', async () => {
    const { svc, prisma } = agencyService({ agencyType: 'company', commissionRatePct: 10 });
    await svc.update('a1', { commissionRatePct: null } as never, 'u1', user('admin'));
    expect(prisma.agency.update.mock.calls[0][0].data.commissionRatePct).toBeNull();
    expect(prisma.commissionRateChange.createMany.mock.calls[0][0].data[0]).toMatchObject({ field: 'commission_rate_pct', fromValue: '10', toValue: null });
  });
});

// ── the company defaults ──────────────────────────────────────────────────────────

describe('company defaults', () => {
  const prismaWith = (row: any) => ({
    commissionSetting: { findUnique: jest.fn().mockResolvedValue(row), upsert: jest.fn().mockReturnValue('upsert') },
    commissionRateChange: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockReturnValue('log') },
    $transaction: jest.fn().mockResolvedValue([]),
  });

  it('with no saved row the built-in 8% / 3% apply', async () => {
    const svc = new CommissionSettingsService(prismaWith(null) as never);
    expect(await svc.defaults()).toEqual({ companyDefaultPct: 8, freelanceDefaultPct: 3 });
  });

  it('only an administrator can change them — not a manager', async () => {
    const svc = new CommissionSettingsService(prismaWith(null) as never);
    await expect(svc.update(user('manager'), { companyDefaultPct: 9 })).rejects.toThrow(/administrator/);
  });

  it('an administrator changes Company to 9%: saved and logged; blank is refused', async () => {
    const prisma = prismaWith({ companyDefaultPct: 8, freelanceDefaultPct: 3 });
    const svc = new CommissionSettingsService(prisma as never);
    await svc.update(user('admin'), { companyDefaultPct: '9' });
    expect(prisma.commissionRateChange.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ scope: 'company_default', field: 'company_default_pct', fromValue: '8', toValue: '9' })],
    });
    await expect(svc.update(user('admin'), { freelanceDefaultPct: '' })).rejects.toThrow(/cannot be blank/);
  });
});
