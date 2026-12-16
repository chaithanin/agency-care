import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AgencyPromotionService } from '../../src/agency-promotion/agency-promotion.service';
import { TermsTemplateDto } from '../../src/agency-promotion/dto';
import {
  isExternalReader, termsCondition, termsDay, termsReadUpsert, termsValidityError,
} from '../../src/agency-promotion/terms.rules';

/**
 * Standard Terms (owner's feedback of 15 Dec 2026, #17): valid-from / valid-to dates, a condition
 * mark from them, and who received each set - one record per person per set, kept when an agency
 * login or a member of staff opens it, without a second row for a second opening.
 */

const ADMIN = { id: 'u-adm', name: 'Ada', role: 'admin' };
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('the dates as the API reads them', () => {
  it('left out = leave alone; null or empty = clear; a day = that day', () => {
    expect(termsDay(undefined)).toBeUndefined();
    expect(termsDay(null)).toBeNull();
    expect(termsDay('')).toBeNull();
    expect(termsDay('2027-01-31')).toEqual(d('2027-01-31'));
    expect(termsDay('2027-01-31T15:00:00+07:00')).toEqual(d('2027-01-31'));
  });

  it('the valid-to may not come before the valid-from; either may be open', () => {
    expect(termsValidityError(d('2027-02-01'), d('2027-01-31'))).toBe('The valid-to date cannot be before the valid-from date');
    expect(termsValidityError(d('2027-01-31'), d('2027-01-31'))).toBeNull();
    expect(termsValidityError(null, d('2027-01-31'))).toBeNull();
    expect(termsValidityError(d('2027-01-31'), undefined)).toBeNull();
  });

  it('the DTO takes a day or an empty string, and refuses a non-date', () => {
    const errs = (body: object) => validateSync(plainToInstance(TermsTemplateDto, { name: 'Standard', body: 'Line one', ...body })).map((e) => e.property);
    expect(errs({ validFrom: '2027-01-01', validTo: '2027-12-31' })).toEqual([]);
    expect(errs({ validFrom: '', validTo: null })).toEqual([]);
    expect(errs({})).toEqual([]);
    expect(errs({ validTo: 'soon' })).toContain('validTo');
  });
});

describe('the condition mark', () => {
  const today = '2027-06-15';
  it.each([
    [{}, 'open'],
    [{ validFrom: d('2027-01-01') }, 'in_effect'],
    [{ validTo: d('2027-06-15') }, 'in_effect'],
    [{ validFrom: d('2027-06-15'), validTo: d('2027-06-15') }, 'in_effect'],
    [{ validFrom: d('2027-06-16') }, 'not_yet'],
    [{ validTo: d('2027-06-14') }, 'expired'],
    [{ validFrom: '2027-07-01', validTo: '2027-12-31' }, 'not_yet'],
  ])('%p on the 15th is %s', (t, want) => {
    expect(termsCondition(t as never, today)).toBe(want);
  });
});

describe('who received it', () => {
  it('an agency login is recorded as one; staff are not', () => {
    expect(isExternalReader('agency_user')).toBe(true);
    expect(isExternalReader('manager')).toBe(false);
    expect(isExternalReader('sales')).toBe(false);
    expect(isExternalReader(undefined)).toBe(false);
  });

  it('one row per person per set: the first opening creates it, later ones only count', () => {
    const now = new Date('2027-06-15T03:00:00Z');
    const q = termsReadUpsert('t1', { id: 'u1', name: 'Nok', role: 'agency_user' }, now);
    expect(q.where).toEqual({ termsTemplateId_userId: { termsTemplateId: 't1', userId: 'u1' } });
    expect(q.create).toEqual({
      termsTemplateId: 't1', userId: 'u1', userName: 'Nok', role: 'agency_user', external: true,
      firstReadAt: now, lastReadAt: now,
    });
    // the update never touches the first opening, the name or the role
    expect(q.update).toEqual({ lastReadAt: now, readCount: { increment: 1 } });
  });
});

function fakeDb(row: Record<string, unknown> | null = { id: 't1', name: 'Std', body: 'B', isDefault: false, isActive: true, validFrom: null, validTo: null }) {
  return {
    promotionTermsTemplate: {
      findUnique: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue(row ? [row] : []),
      update: jest.fn(async ({ data }: any) => ({ id: 't1', ...data })),
      create: jest.fn(async ({ data }: any) => ({ id: 't-new', ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    promotionTermsRead: {
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([{ termsTemplateId: 't1', _count: { _all: 3 } }]),
    },
  } as any;
}
const svc = (db: unknown) => new AgencyPromotionService(db as never);

describe('opening a set records the read', () => {
  const staff = { id: 'u-s', name: 'Som', role: 'sales', external: false };
  const agency = { id: 'u-a', name: 'Agent', role: 'agency_user', external: true };

  it('each opening is one upsert on the person-and-set pair - never a plain insert', async () => {
    const db = fakeDb();
    await svc(db).openTermsTemplate('t1', staff);
    await svc(db).openTermsTemplate('t1', staff);
    expect(db.promotionTermsRead.upsert).toHaveBeenCalledTimes(2);
    expect(db.promotionTermsRead.create).not.toHaveBeenCalled();
    expect(db.promotionTermsRead.upsert.mock.calls[0][0].where).toEqual({ termsTemplateId_userId: { termsTemplateId: 't1', userId: 'u-s' } });
  });

  it('two first openings at once: the loser of the race counts instead of failing', async () => {
    const db = fakeDb();
    db.promotionTermsRead.upsert.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    await svc(db).openTermsTemplate('t1', agency);
    expect(db.promotionTermsRead.update).toHaveBeenCalledWith({
      where: { termsTemplateId_userId: { termsTemplateId: 't1', userId: 'u-a' } },
      data: { lastReadAt: expect.any(Date), readCount: { increment: 1 } },
    });
  });

  it('a failure to record never stops the terms being read', async () => {
    const db = fakeDb();
    db.promotionTermsRead.upsert.mockRejectedValueOnce(new Error('table missing'));
    await expect(svc(db).openTermsTemplate('t1', staff)).resolves.toMatchObject({ id: 't1', body: 'B' });
  });

  it('an agency login cannot open an archived set; staff can', async () => {
    const archived = { id: 't1', name: 'Old', body: 'B', isDefault: false, isActive: false, validFrom: null, validTo: null };
    await expect(svc(fakeDb(archived)).openTermsTemplate('t1', agency)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(fakeDb(archived)).openTermsTemplate('t1', staff)).resolves.toMatchObject({ id: 't1' });
    await expect(svc(fakeDb(null)).openTermsTemplate('nope', staff)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('it comes back with its dates as days', async () => {
    const row = { id: 't1', name: 'S', body: 'B', isDefault: false, isActive: true, validFrom: d('2027-01-01'), validTo: d('2027-12-31') };
    const res = await svc(fakeDb(row)).openTermsTemplate('t1', staff);
    expect(res).toMatchObject({ validFrom: '2027-01-01', validTo: '2027-12-31' });
  });
});

describe('the list and the readers', () => {
  it('staff get how many received each set', async () => {
    const db = fakeDb();
    const rows = await svc(db).termsTemplates(true);
    expect(rows[0]).toMatchObject({ id: 't1', readCount: 3 });
    expect(db.promotionTermsTemplate.findMany.mock.calls[0][0].where).toEqual({});
  });

  it('an agency login gets the sets in use and nothing about who else opened them', async () => {
    const db = fakeDb();
    const rows = await svc(db).termsTemplates(true, { external: true });
    expect(db.promotionTermsTemplate.findMany.mock.calls[0][0].where).toEqual({ isActive: true });
    expect(db.promotionTermsRead.groupBy).not.toHaveBeenCalled();
    expect(rows[0]).not.toHaveProperty('readCount');
  });

  it('who received a set is for the people who manage the terms', async () => {
    const db = fakeDb();
    await expect(svc(db).termsReads('t1', { id: 'u-s', role: 'sales' })).rejects.toBeInstanceOf(ForbiddenException);
    await svc(db).termsReads('t1', ADMIN);
    const q = db.promotionTermsRead.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ termsTemplateId: 't1' });
    expect(q.orderBy).toEqual({ lastReadAt: 'desc' });
    expect(q.take).toBe(500);
  });
});

describe('saving the dates', () => {
  const base = { name: 'Std', body: 'Line 1' };

  it('a backwards pair is refused and nothing is written', async () => {
    const db = fakeDb();
    await expect(svc(db).saveTermsTemplate({ ...base, validFrom: '2027-02-01', validTo: '2027-01-01' } as never, ADMIN, 't1'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(db.promotionTermsTemplate.update).not.toHaveBeenCalled();
  });

  it('both sent: both written, empty clears', async () => {
    const db = fakeDb();
    await svc(db).saveTermsTemplate({ ...base, validFrom: '2027-01-01', validTo: '' } as never, ADMIN, 't1');
    const data = db.promotionTermsTemplate.update.mock.calls[0][0].data;
    expect(data.validFrom).toEqual(d('2027-01-01'));
    expect(data.validTo).toBeNull();
  });

  it('Default / Archive / Restore send no dates, and the stored ones are left alone', async () => {
    const db = fakeDb();
    await svc(db).saveTermsTemplate({ ...base, isDefault: true } as never, ADMIN, 't1');
    const data = db.promotionTermsTemplate.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('validFrom');
    expect(data).not.toHaveProperty('validTo');
    expect(db.promotionTermsTemplate.findUnique).not.toHaveBeenCalled();
  });

  it('one half sent is checked against the stored other half', async () => {
    const stored = { id: 't1', validFrom: d('2027-03-01'), validTo: null };
    const db = fakeDb(stored);
    await expect(svc(db).saveTermsTemplate({ ...base, validTo: '2027-02-01' } as never, ADMIN, 't1'))
      .rejects.toThrow('The valid-to date cannot be before the valid-from date');
  });

  it('only an Admin saves terms, as before', async () => {
    await expect(svc(fakeDb()).saveTermsTemplate({ ...base } as never, { id: 'u-c', role: 'closer' }, 't1'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});
