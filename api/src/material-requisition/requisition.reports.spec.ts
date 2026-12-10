import { checkRange, isReportKind, moneyCell, safeCell } from './requisition.reports';

describe('safeCell', () => {
  it.each(['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=1', '\r=1'])('puts a quote in front of %j so it is read as text', (v) => {
    expect(safeCell(v)).toBe(`'${v}`);
  });
  it('leaves ordinary text alone, Thai included', () => {
    expect(safeCell('Marina Golden Bay')).toBe('Marina Golden Bay');
    expect(safeCell('เอเจนซี่ ทดสอบ')).toBe('เอเจนซี่ ทดสอบ');
    expect(safeCell('a=b')).toBe('a=b');
  });
  it('drops control characters and cuts very long text', () => {
    expect(safeCell('a\u0000b\u0007c')).toBe('abc');
    expect(safeCell('x'.repeat(9000)).length).toBe(5000);
  });
  it('turns nothing into an empty cell', () => { expect(safeCell(null)).toBe(''); expect(safeCell(undefined)).toBe(''); });
  it('a control character in front cannot hide a formula', () => { expect(safeCell('\u0000=1+1')).toBe("'=1+1"); });
});

describe('moneyCell', () => {
  it('rounds to satang and keeps the sign', () => { expect(moneyCell('749.00')).toBe(749); expect(moneyCell('-12.505')).toBe(-12.5); expect(moneyCell('0.1')).toBe(0.1); });
  it('is empty for nothing or rubbish', () => { expect(moneyCell(null)).toBe(''); expect(moneyCell('abc')).toBe(''); });
});

describe('checkRange', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  it('defaults to the last 30 days ending today', () => { expect(checkRange(undefined, undefined, now)).toEqual({ ok: true, from: '2026-11-11', to: '2026-12-10' }); });
  it('takes both ends', () => { expect(checkRange('2026-01-01', '2026-01-31', now)).toEqual({ ok: true, from: '2026-01-01', to: '2026-01-31' }); });
  it('refuses not-a-day, reversed and too long', () => {
    expect(checkRange('2026-02-30', '2026-03-01', now).ok).toBe(false);
    expect(checkRange('10/12/2026', '2026-12-10', now).ok).toBe(false);
    expect(checkRange('2026-12-10', '2026-12-01', now).ok).toBe(false);
    expect(checkRange('2025-01-01', '2026-12-10', now).ok).toBe(false);
  });
  it('allows exactly a year', () => { expect(checkRange('2026-01-01', '2026-12-31', now).ok).toBe(true); });
});

describe('isReportKind', () => { it('knows the four', () => { expect(isReportKind('requests')).toBe(true); expect(isReportKind('everything')).toBe(false); }); });
