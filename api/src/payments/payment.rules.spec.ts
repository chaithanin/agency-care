import {
  addMonths,
  buildSchedule,
  netPaid,
  paymentError,
  reminderDueToday,
  reminderPlan,
  reversalError,
  scheduleStatus,
  summarise,
} from './payment.rules';

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const TODAY = D('2026-09-18'); // the date on the Payment sheet

describe('what a row has been paid', () => {
  it('is the sum of its transactions, with reversals taken back out', () => {
    expect(netPaid([{ kind: 'payment', amount: 300000 }])).toBe(300000);
    expect(
      netPaid([
        { kind: 'payment', amount: 300000 },
        { kind: 'payment', amount: 200000 },
        { kind: 'reversal', amount: 100000 },
      ]),
    ).toBe(400000);
  });

  it('treats a reversal as negative however it was stored', () => {
    expect(netPaid([{ kind: 'payment', amount: 500 }, { kind: 'reversal', amount: -200 }])).toBe(300);
  });
});

describe('row status is computed, never stored', () => {
  it('due 500,000 and paid 300,000 is Partial with 200,000 left', () => {
    const row = {
      amount: 500000,
      dueDate: D('2026-09-30'),
      transactions: [{ kind: 'payment', amount: 300000 }],
    };
    expect(scheduleStatus(row, TODAY)).toBe('partial');
    expect(summarise([row], TODAY).outstanding).toBe(200000);
  });

  it('paid in full is Paid', () => {
    expect(
      scheduleStatus({ amount: 50000, dueDate: D('2026-09-18'), transactions: [{ kind: 'payment', amount: 50000 }] }, TODAY),
    ).toBe('paid');
  });

  it('unpaid and past its due date is Overdue, even when part of it was paid', () => {
    expect(scheduleStatus({ amount: 100000, dueDate: D('2026-09-01') }, TODAY)).toBe('overdue');
    expect(
      scheduleStatus({ amount: 100000, dueDate: D('2026-09-01'), transactions: [{ kind: 'payment', amount: 10000 }] }, TODAY),
    ).toBe('overdue');
  });

  it('separates Pending, Upcoming and Future by how far off the due date is', () => {
    expect(scheduleStatus({ amount: 1, dueDate: D('2026-09-22') }, TODAY)).toBe('pending');
    expect(scheduleStatus({ amount: 1, dueDate: D('2026-10-30') }, TODAY)).toBe('upcoming');
    expect(scheduleStatus({ amount: 1, dueDate: D('2027-06-30') }, TODAY)).toBe('future');
  });

  it('is Refunded once everything paid has been reversed, not Pending again', () => {
    const row = {
      amount: 50000,
      dueDate: D('2026-09-10'),
      transactions: [
        { kind: 'payment', amount: 50000 },
        { kind: 'reversal', amount: 50000 },
      ],
    };
    expect(scheduleStatus(row, TODAY)).toBe('refunded');
  });

  it('is Cancelled whatever the amounts say', () => {
    expect(scheduleStatus({ amount: 100, dueDate: D('2026-01-01'), cancelledAt: D('2026-02-01') }, TODAY)).toBe('cancelled');
  });
});

describe('the summary tiles', () => {
  const rows = [
    { amount: 50000, dueDate: D('2026-09-18'), transactions: [{ kind: 'payment', amount: 50000 }] },
    { amount: 100000, dueDate: D('2026-09-20'), transactions: [{ kind: 'payment', amount: 100000 }] },
    { amount: 500000, dueDate: D('2026-09-30'), transactions: [{ kind: 'payment', amount: 300000 }] },
    { amount: 100000, dueDate: D('2026-10-30') },
    { amount: 100000, dueDate: D('2026-11-30') },
    { amount: 2650000, dueDate: D('2027-06-30') },
  ];

  it('add up to the contract, what is paid, and what is left', () => {
    const s = summarise(rows, TODAY);
    expect(s.total).toBe(3500000);
    expect(s.paid).toBe(450000);
    expect(s.outstanding).toBe(3050000);
    expect(s.overdue).toBe(0);
  });

  it('count only the unpaid part of an overdue row as overdue', () => {
    const s = summarise([{ amount: 500000, dueDate: D('2026-09-01'), transactions: [{ kind: 'payment', amount: 300000 }] }], TODAY);
    expect(s.overdue).toBe(200000);
  });

  it('drop a cancelled row out of the total — nobody owes it', () => {
    const s = summarise([...rows, { amount: 999999, dueDate: D('2026-12-01'), cancelledAt: D('2026-09-01') }], TODAY);
    expect(s.total).toBe(3500000);
  });
});

describe('recording a payment — refused on the server', () => {
  const base = { dueAmount: 500000, paidToDate: 300000, today: TODAY };

  it('accepts the payment that settles the row', () => {
    expect(paymentError({ ...base, amount: 200000, paidAt: TODAY })).toBeNull();
  });

  it('refuses zero and negative amounts', () => {
    expect(paymentError({ ...base, amount: 0, paidAt: TODAY })).toMatch(/greater than zero/);
    expect(paymentError({ ...base, amount: -1, paidAt: TODAY })).toMatch(/greater than zero/);
  });

  it('refuses more than the amount due, and says what is left', () => {
    expect(paymentError({ ...base, amount: 200001, paidAt: TODAY })).toMatch(/200,000 THB is outstanding/);
  });

  it('allows the overpayment only when it is explicitly enabled', () => {
    expect(paymentError({ ...base, amount: 300000, paidAt: TODAY, allowOverpayment: true })).toBeNull();
  });

  it('refuses a payment dated in the future', () => {
    expect(paymentError({ ...base, amount: 100, paidAt: D('2026-09-19') })).toMatch(/cannot be in the future/);
    expect(paymentError({ ...base, amount: 100, paidAt: D('2026-09-18') })).toBeNull();
  });

  it('refuses a payment against a cancelled item', () => {
    expect(paymentError({ ...base, amount: 100, paidAt: TODAY, cancelled: true })).toMatch(/cancelled/);
  });
});

describe('reversing a payment', () => {
  it('needs a reason, and cannot be applied to another reversal', () => {
    expect(reversalError({ kind: 'payment', amount: 100 }, '')).toMatch(/reason/);
    expect(reversalError({ kind: 'reversal', amount: 100 }, 'wrong slip')).toMatch(/cannot itself be reversed/);
    expect(reversalError({ kind: 'payment', amount: 100 }, 'wrong slip')).toBeNull();
  });
});

describe('a master plan becomes the rows of one deal', () => {
  const items = [
    { seq: 1, label: 'Booking', kind: 'booking', amountType: 'fixed' as const, amount: 50000, dueBasis: 'anchor' as const, dueOffsetDays: 0 },
    { seq: 2, label: 'Contract', kind: 'contract', amountType: 'fixed' as const, amount: 100000, dueBasis: 'anchor' as const, dueOffsetDays: 2 },
    { seq: 3, label: 'Down Payment', kind: 'down_payment', amountType: 'percent' as const, percent: 10, dueBasis: 'anchor' as const, dueOffsetDays: 12 },
    { seq: 4, label: 'Installment', kind: 'installment', amountType: 'fixed' as const, amount: 100000, dueBasis: 'anchor' as const, dueOffsetMonths: 1, dueOffsetDays: 12, repeat: 2 },
    { seq: 5, label: 'Transfer', kind: 'transfer', amountType: 'remaining' as const, dueBasis: 'anchor' as const, dueOffsetMonths: 9, dueOffsetDays: 12 },
  ];

  it('expands repeats, resolves percentages, and gives the balance to the remainder line', () => {
    const rows = buildSchedule(items, { anchorDate: D('2026-09-18'), contractValue: 3500000 });
    expect(rows.map((r) => [r.label, r.amount])).toEqual([
      ['Booking', 50000],
      ['Contract', 100000],
      ['Down Payment', 350000],
      ['Installment #1', 100000],
      ['Installment #2', 100000],
      ['Transfer', 2800000],
    ]);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(3500000);
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('puts every due date on the anchor plus its offset, one month apart for repeats', () => {
    const rows = buildSchedule(items, { anchorDate: D('2026-09-18'), contractValue: 3500000 });
    expect(rows[0].dueDate).toEqual(D('2026-09-18'));
    expect(rows[1].dueDate).toEqual(D('2026-09-20'));
    expect(rows[3].dueDate).toEqual(D('2026-10-30'));
    expect(rows[4].dueDate).toEqual(D('2026-11-30'));
    expect(rows[5].dueDate).toEqual(D('2027-06-30'));
  });

  it('leaves due dates empty rather than inventing them when there is no anchor date', () => {
    const rows = buildSchedule(items, { anchorDate: null, contractValue: 1000000 });
    expect(rows.every((r) => r.dueDate === null)).toBe(true);
  });

  it('never rolls a month over: 31 January plus one month is the end of February', () => {
    expect(addMonths(D('2026-01-31'), 1)).toEqual(D('2026-02-28'));
  });
});

describe('reminders', () => {
  it('fall 7 days before, 3 days before, on the day, and one day late', () => {
    expect(reminderPlan(D('2026-09-30')).map((r) => [r.kind, r.remindOn.toISOString().slice(0, 10)])).toEqual([
      ['t7', '2026-09-23'],
      ['t3', '2026-09-27'],
      ['due', '2026-09-30'],
      ['overdue1', '2026-10-01'],
    ]);
  });

  it('are owed only on those four days', () => {
    const row = { amount: 100000, dueDate: D('2026-09-30') };
    expect(reminderDueToday(row, D('2026-09-23'))?.kind).toBe('t7');
    expect(reminderDueToday(row, D('2026-09-24'))).toBeNull();
  });

  it('stop once the row is paid or cancelled', () => {
    expect(
      reminderDueToday({ amount: 100000, dueDate: D('2026-09-30'), transactions: [{ kind: 'payment', amount: 100000 }] }, D('2026-09-23')),
    ).toBeNull();
    expect(reminderDueToday({ amount: 100000, dueDate: D('2026-09-30'), cancelledAt: D('2026-09-01') }, D('2026-09-23'))).toBeNull();
  });
});
