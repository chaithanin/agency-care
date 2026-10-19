import {
  AgencyDoc, AgencyExpense, AgencyTask,
  documentProgress, expenseTotals, openComplaints, ratingText, taskBuckets,
} from '../../../web/src/utils/agencyProfile';

const doc = (over: Partial<AgencyDoc>): AgencyDoc => ({
  key: 'k', label: 'L', requirement: 'always', status: 'missing', ...over,
});

describe('agency documents', () => {
  it('counts an upload as waiting, not as done', () => {
    // an upload is a claim; only a verification is a check
    const p = documentProgress([
      doc({ key: 'a', status: 'verified' }),
      doc({ key: 'b', status: 'uploaded' }),
      doc({ key: 'c', status: 'under_review' }),
      doc({ key: 'd', status: 'missing' }),
      doc({ key: 'e', status: 'rejected' }),
    ]);
    expect(p).toMatchObject({ total: 5, verified: 1, waiting: 2, missing: 1, rejected: 1 });
  });

  it('counts anything not verified as still outstanding, including a rejected one', () => {
    const p = documentProgress([
      doc({ key: 'a', status: 'verified' }),
      doc({ key: 'b', status: 'uploaded' }),
      doc({ key: 'c', status: 'rejected' }),
    ]);
    expect(p.outstanding.map((d) => d.key)).toEqual(['b', 'c']);
  });

  it('never holds up an agency over an optional document', () => {
    const p = documentProgress([
      doc({ key: 'card', requirement: 'optional', status: 'missing' }),
      doc({ key: 'dbd', requirement: 'always', status: 'verified' }),
    ]);
    expect(p.outstanding).toEqual([]);
  });

  it('treats an owner-personal document as required', () => {
    const p = documentProgress([doc({ key: 'auth', requirement: 'owner_personal', status: 'missing' })]);
    expect(p.outstanding.map((d) => d.key)).toEqual(['auth']);
  });

  it('keeps the catalogue order so the list does not reshuffle', () => {
    const p = documentProgress([
      doc({ key: 'one', status: 'missing' }),
      doc({ key: 'two', status: 'rejected' }),
      doc({ key: 'three', status: 'uploaded' }),
    ]);
    expect(p.outstanding.map((d) => d.key)).toEqual(['one', 'two', 'three']);
  });
});

describe('agency tasks', () => {
  const t = (over: Partial<AgencyTask>): AgencyTask => ({ id: 'x', title: 'T', status: 'pending', ...over });

  it('a task due today is open, not overdue', () => {
    // comparing instants instead of days is how the last day of a range goes missing
    const b = taskBuckets([t({ id: 'today', dueDate: '2026-10-19' })], '2026-10-19');
    expect(b.open.map((x) => x.id)).toEqual(['today']);
    expect(b.overdue).toEqual([]);
  });

  it('a task due yesterday is overdue', () => {
    const b = taskBuckets([t({ id: 'late', dueDate: '2026-10-18' })], '2026-10-19');
    expect(b.overdue.map((x) => x.id)).toEqual(['late']);
  });

  it('reads a full timestamp as its day', () => {
    const b = taskBuckets([t({ id: 'ts', dueDate: '2026-10-19T23:59:00.000Z' })], '2026-10-19');
    expect(b.open.map((x) => x.id)).toEqual(['ts']);
  });

  it('honours the server saying a task is overdue even with no deadline', () => {
    const b = taskBuckets([t({ id: 'flagged', status: 'overdue', dueDate: null })], '2026-10-19');
    expect(b.overdue.map((x) => x.id)).toEqual(['flagged']);
  });

  it('never calls a finished or cancelled task overdue', () => {
    const b = taskBuckets([
      t({ id: 'done', status: 'done', dueDate: '2020-01-01' }),
      t({ id: 'gone', status: 'cancelled', dueDate: '2020-01-01' }),
    ], '2026-10-19');
    expect(b.overdue).toEqual([]);
    expect(b.done.map((x) => x.id)).toEqual(['done']);
    expect(b.cancelled.map((x) => x.id)).toEqual(['gone']);
  });

  it('counts waiting and submitted as still open', () => {
    const b = taskBuckets([
      t({ id: 'w', status: 'waiting', dueDate: '2026-12-01' }),
      t({ id: 's', status: 'submitted', dueDate: '2026-12-02' }),
    ], '2026-10-19');
    expect(b.open.map((x) => x.id)).toEqual(['w', 's']);
  });

  it('puts the soonest deadline first and undated tasks last', () => {
    const b = taskBuckets([
      t({ id: 'none', dueDate: null }),
      t({ id: 'dec', dueDate: '2026-12-01' }),
      t({ id: 'nov', dueDate: '2026-11-01' }),
    ], '2026-10-19');
    expect(b.open.map((x) => x.id)).toEqual(['nov', 'dec', 'none']);
  });
});

describe('agency expenses', () => {
  const e = (over: Partial<AgencyExpense>): AgencyExpense => ({ id: 'x', amount: 0, status: 'pending', ...over });

  it('only counts money someone approved as spent', () => {
    const t = expenseTotals([
      e({ amount: 100, status: 'approved' }),
      e({ amount: 50, status: 'paid' }),
      e({ amount: 999, status: 'pending' }),
      e({ amount: 777, status: 'rejected' }),
    ]);
    expect(t.approved).toBe(150);
    expect(t.pending).toBe(999);
    expect(t.total).toBe(1926);
    expect(t.count).toBe(4);
  });

  it('reads a Decimal that arrived as a string', () => {
    // Prisma Decimal serialises to a string, and "100.50" + "20" would be a string concat
    const t = expenseTotals([e({ amount: '100.50', status: 'approved' }), e({ amount: '20', status: 'approved' })]);
    expect(t.approved).toBeCloseTo(120.5);
  });

  it('refuses to add up two currencies into one total', () => {
    const t = expenseTotals([
      e({ amount: 100, status: 'approved', currency: 'THB' }),
      e({ amount: 100, status: 'approved', currency: 'USD' }),
    ]);
    expect(t.currency).toBe('mixed');
  });

  it('is zero, not NaN, with nothing claimed', () => {
    const t = expenseTotals([]);
    expect(t).toMatchObject({ count: 0, approved: 0, pending: 0, total: 0, currency: 'THB' });
  });

  it('survives a null amount instead of producing NaN', () => {
    const t = expenseTotals([e({ amount: null as unknown as number, status: 'approved' })]);
    expect(t.approved).toBe(0);
  });
});

describe('ratings on the agency page', () => {
  it('says so rather than printing 0 when nobody has rated', () => {
    // 0 reads as a bad score; no score is a different fact
    expect(ratingText(null, 0)).toBe('No ratings yet');
    expect(ratingText(undefined, 0)).toBe('No ratings yet');
    expect(ratingText(0, 0)).toBe('No ratings yet');
  });

  it('always prints the number of ratings behind the average', () => {
    expect(ratingText(5, 1)).toBe('5.00 · 1 rating');
    expect(ratingText(4.2, 30)).toBe('4.20 · 30 ratings');
    expect(ratingText(3.456, 9)).toBe('3.46 · 9 ratings');
  });

  it('trusts the count, not the average, for whether anyone has rated', () => {
    // a stale average with no ratings behind it must not be presented as a score
    expect(ratingText(4.5, 0)).toBe('No ratings yet');
  });
});

describe('open complaints', () => {
  it('a recorded finding does not close a complaint', () => {
    const rows = [
      { id: 'a', status: 'accepted', completedAt: null },
      { id: 'b', status: 'completed', completedAt: '2026-10-01' },
      { id: 'c', status: 'cancelled', completedAt: null },
      { id: 'd', status: 'pending', completedAt: null },
    ];
    expect(openComplaints(rows).map((r) => r.id)).toEqual(['a', 'd']);
  });

  it('treats a completion date as closed whatever the status says', () => {
    expect(openComplaints([{ id: 'a', status: 'in_progress', completedAt: '2026-10-02' }])).toEqual([]);
  });
});
