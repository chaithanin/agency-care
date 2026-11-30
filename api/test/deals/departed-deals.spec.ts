import * as fs from 'fs';
import * as path from 'path';
import {
  BOARD_HIDDEN_LABEL, DEPARTED_DEAL_ROLES, DealRow, EmployeeRow, NOT_SHOWABLE_ADVICE,
  canShowOnBoard, departedUserIds, groupByFormerSeller, hiddenReason, openStageKeys,
  planReassign, planShowOnBoard,
} from '../../src/deals/departed-deals.rules';

/**
 * Deals left behind by a seller who has gone.
 *
 * They are invisible rather than finished: the Team page lists active staff, so a deal whose seller
 * was made inactive lands in no row, counts in no tile and reminds nobody — on the day this was
 * written, 25 open deals between two people.
 */
const TODAY = new Date('2026-10-20T00:00:00Z');

const EMPLOYEES: EmployeeRow[] = [
  { id: 'e-kat', userId: 'u-kat', name: 'Kat', isActive: false },
  { id: 'e-joy', userId: 'u-joy', name: 'Joy', isActive: false },
  { id: 'e-ghost', userId: null, name: 'Never had an account', isActive: false },
  { id: 'e-anna', userId: 'u-anna', name: 'Anna', isActive: true },
];

const deal = (over: Partial<DealRow>): DealRow => ({
  id: 'd1', saleId: 'u-kat', bookingNo: null, dealName: null, customerName: null,
  status: 'open', value: 0, nextFollowUpAt: null, updatedAt: null, ...over,
});

describe('who counts as having left', () => {
  it('is somebody inactive who still has an account a deal can point at', () => {
    expect(departedUserIds(EMPLOYEES).sort()).toEqual(['u-joy', 'u-kat']);
  });

  it('leaves out an inactive person with no account — no deal can name them', () => {
    expect(departedUserIds(EMPLOYEES)).not.toContain(null);
    expect(departedUserIds(EMPLOYEES)).toHaveLength(2);
  });

  it('never includes somebody who is still here', () => {
    expect(departedUserIds(EMPLOYEES)).not.toContain('u-anna');
  });
});

describe('which deals are offered', () => {
  it('open means a stage that is neither won nor lost, read from the stage table', () => {
    const stages = [
      { key: 'open', isWon: false, isLost: false },
      { key: 'completed', isWon: true, isLost: false },
      { key: 'cancelled', isWon: false, isLost: true },
      { key: 'missed', isWon: false, isLost: false },
    ];
    expect(openStageKeys(stages)).toEqual(['open', 'missed']);
  });

  it('a closed deal is history and is not on the list', () => {
    // moving it would move somebody else's finished sale into a new column
    const stages = [{ key: 'completed', isWon: true, isLost: false }];
    expect(openStageKeys(stages)).toEqual([]);
  });
});

describe('one row per person who left', () => {
  const deals = [
    deal({ id: 'a', saleId: 'u-kat', value: 3_000_000, nextFollowUpAt: '2026-10-01' }),
    deal({ id: 'b', saleId: 'u-kat', value: 2_350_000, nextFollowUpAt: '2026-10-25' }),
    deal({ id: 'c', saleId: 'u-joy', value: 6_000_000, nextFollowUpAt: null }),
    deal({ id: 'd', saleId: 'u-anna', value: 9_000_000 }),
    deal({ id: 'e', saleId: null, value: 1_000 }),
  ];
  const rows = groupByFormerSeller(deals, EMPLOYEES, TODAY);

  it('counts only the deals of people who have gone', () => {
    expect(rows.map((r) => r.name)).toEqual(['Joy', 'Kat']);
  });

  it('is heaviest first, by money — the order in which leaving them costs something', () => {
    expect(rows[0].value).toBe(6_000_000);
    expect(rows[1].value).toBe(5_350_000);
  });

  it('says how many are already past their follow-up date', () => {
    // the same basis the Team tile prints; a date still ahead is not late
    expect(rows.find((r) => r.name === 'Kat')!.overdue).toBe(1);
    expect(rows.find((r) => r.name === 'Joy')!.overdue).toBe(0);
  });

  it('carries the employee id, so the row can be opened', () => {
    expect(rows.find((r) => r.name === 'Kat')!.employeeId).toBe('e-kat');
  });
});

describe('a deal the board would not show as a card', () => {
  const active = new Set(['open', 'missed']);

  it('says imported history is imported history', () => {
    expect(BOARD_HIDDEN_LABEL[hiddenReason({ dataScope: 'legacy', status: 'open' }, active)])
      .toMatch(/Imported history/);
  });

  it('names a switched-off stage, which the board shows as an orphan rather than a card', () => {
    expect(hiddenReason({ dataScope: null, status: 'negotiation' }, active)).toBe('stage-off');
  });

  it('falls back to the start date, which is the only reason left', () => {
    expect(hiddenReason({ dataScope: null, status: 'open' }, active)).toBe('before-start-date');
  });

  it('legacy wins over a switched-off stage, so the label names the first thing to fix', () => {
    expect(hiddenReason({ dataScope: 'legacy', status: 'negotiation' }, active)).toBe('legacy');
  });

  it('every reason has wording — a bare flag teaches nobody what to do', () => {
    for (const r of ['legacy', 'stage-off', 'before-start-date'] as const) {
      expect(BOARD_HIDDEN_LABEL[r].length).toBeGreaterThan(20);
    }
  });
});

describe('putting a hidden deal back on the board', () => {
  const showable = new Set(['legacy-1', 'legacy-2']);

  it('settles both of the reasons that are about the deal itself', () => {
    // the button first shipped fixing `legacy` only — and four of the first five deals it was
    // used on were ALSO older than the floor, so they were "shown" and stayed invisible
    expect(canShowOnBoard('legacy')).toBe(true);
    expect(canShowOnBoard('before-start-date')).toBe(true);
    expect(planShowOnBoard({ dealIds: ['legacy-1'] }, showable)).toEqual({ ok: true, dealIds: ['legacy-1'] });
  });

  it('leaves the one reason that is not about the deal', () => {
    // a switched-off stage is a decision about the stage; re-enabling it from here would be
    // a bulk button changing something nobody asked it to
    expect(canShowOnBoard('stage-off')).toBe(false);
    const r = planShowOnBoard({ dealIds: ['stage-off-deal'] }, showable);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/read the reason/);
  });

  it('gives advice for that one instead of a control that would do the wrong thing', () => {
    expect(NOT_SHOWABLE_ADVICE['stage-off']).toMatch(/stage/i);
  });

  it('a deal a person put back in play is in play whatever its date', () => {
    // the start-date floor is a default about a whole era of imported history, not a judgement
    // about one deal — so one deal can be lifted out of it without moving the date for all of them
    const deals = fs.readFileSync(
      path.join(__dirname, '..', '..', 'src', 'deals', 'deals.service.ts'), 'utf8');
    const fn = deals.slice(deals.indexOf('async startDateWhere()'));
    expect(fn.slice(0, fn.indexOf('\n  //'))).toMatch(/\{ activatedAt: \{ not: null \} \}/);
  });

  it('refuses an empty selection and rubbish in the body', () => {
    expect(planShowOnBoard({ dealIds: [] }, showable).ok).toBe(false);
    expect(planShowOnBoard({ dealIds: 'legacy-1' } as never, showable).ok).toBe(false);
  });

  it('does not act on the same deal twice', () => {
    const r = planShowOnBoard({ dealIds: ['legacy-1', 'legacy-1'] }, showable);
    expect((r as { dealIds: string[] }).dealIds).toEqual(['legacy-1']);
  });
});

describe('what activating a deal really changes', () => {
  const SRC = path.join(__dirname, '..', '..', 'src');
  const service = fs.readFileSync(path.join(SRC, 'deals', 'departed-deals.service.ts'), 'utf8');
  const legacy = fs.readFileSync(path.join(SRC, 'legacy', 'legacy.service.ts'), 'utf8');
  const page = fs.readFileSync(
    path.join(SRC, '..', '..', 'web', 'src', 'pages', 'HiddenDealsPage.tsx'), 'utf8');

  it('is the one place that activates old data - the legacy module copy was removed (2026-11-30)', () => {
    // This used to check both wrote the same shape, so there were not two rules for one thing. The
    // legacy route (POST /legacy/customers/:id/activate) had no screen and was removed with the
    // other uncalled routes, which leaves this service as the only writer.
    for (const field of ['dataScope', 'activatedAt', 'activatedByUserId', 'reportEligible']) {
      expect(service).toContain(field);
      expect(legacy).not.toContain(field);
    }
    expect(service).toContain("dataScope: 'operational'");
  });

  it('the screen says the flag reaches reports, not only the board', () => {
    // `dataScope` is what every report, dashboard, CRM 360 and commission query filters on;
    // `reportEligible` is written but nothing reads it, so it guards nothing by itself
    expect(page).toMatch(/counting in reports/);
    expect(page).toMatch(/same flag/);
  });

  it('records what it changed, per deal', () => {
    expect(service).toContain("'legacy_activate_deal'");
    expect(service).toMatch(/before: \{ dataScope: d\.dataScope \}/);
  });

  it('reads the list again as it writes, so the reason cannot be stale', () => {
    const body = service.slice(service.indexOf('async showOnBoard('));
    expect(body.indexOf('hiddenFromBoard')).toBeLessThan(body.indexOf('planShowOnBoard'));
  });
});

describe('what a reassignment is allowed to be', () => {
  const movable = new Set(['a', 'b']);
  const active = new Set(['u-anna']);

  it('moves the chosen deals to the chosen person', () => {
    const r = planReassign({ dealIds: ['a', 'b'], toUserId: 'u-anna' }, movable, active);
    expect(r).toEqual({ ok: true, plan: { dealIds: ['a', 'b'], toUserId: 'u-anna' } });
  });

  it('refuses a deal that is not on this list', () => {
    // otherwise this endpoint would move any deal away from anybody, which is the deal dialog's job
    const r = planReassign({ dealIds: ['a', 'zzz'], toUserId: 'u-anna' }, movable, active);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/no longer on this list/);
  });

  it('refuses a person who has themselves left', () => {
    const r = planReassign({ dealIds: ['a'], toUserId: 'u-kat' }, movable, active);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/still here/);
  });

  it('refuses an empty selection, and says which half is missing', () => {
    expect((planReassign({ dealIds: [], toUserId: 'u-anna' }, movable, active) as { error: string }).error)
      .toMatch(/at least one deal/);
    expect((planReassign({ dealIds: ['a'], toUserId: '' }, movable, active) as { error: string }).error)
      .toMatch(/Choose the person/);
  });

  it('survives rubbish in the body rather than writing it', () => {
    const r = planReassign({ dealIds: 'a', toUserId: 42 } as never, movable, active);
    expect(r.ok).toBe(false);
  });

  it('does not move the same deal twice when it is named twice', () => {
    const r = planReassign({ dealIds: ['a', 'a', 'b'], toUserId: 'u-anna' }, movable, active);
    expect((r as { plan: { dealIds: string[] } }).plan.dealIds).toEqual(['a', 'b']);
  });
});

describe('the service', () => {
  const SRC = path.join(__dirname, '..', '..', 'src', 'deals');
  const service = fs.readFileSync(path.join(SRC, 'departed-deals.service.ts'), 'utf8');
  const deals = fs.readFileSync(path.join(SRC, 'deals.service.ts'), 'utf8');

  it('checks the permanent role, because RolesGuard lets a manager through every list', () => {
    expect(service).toMatch(/DEPARTED_DEAL_ROLES\.includes\(String\(user\?\.role/);
  });

  it('includes manager — the account the business runs on holds that role', () => {
    expect(DEPARTED_DEAL_ROLES).toContain('manager');
    expect(DEPARTED_DEAL_ROLES).toContain('admin');
    expect(DEPARTED_DEAL_ROLES).toContain('super_admin');
  });

  it('leaves deleted deals alone', () => {
    expect(service).toContain('deletedAt: null');
  });

  it('moves the follow-up reminder with the deal', () => {
    // the reminder is a task owned by the SELLER's employee; without this it stays with the
    // person who left and the new owner is never told
    expect(service).toMatch(/syncFollowUpTask\(user, \{ \.\.\.d, saleId: toUserId \}\)/);
    expect(deals).toMatch(/\n  async syncFollowUpTask\(/); // public, for exactly that call
  });

  it('writes an audit entry per deal saying why it moved', () => {
    expect(service).toMatch(/'assign', 'deal'/);
    expect(service).toContain("reason: 'seller had left'");
  });

  it('asks the board its own question instead of re-stating the board filter', () => {
    // the three filters live in deals.service; copying them here would drift the first time one
    // changes, and the copy would be wrong silently
    const fn = service.slice(service.indexOf('private async onBoardIds'));
    expect(fn).toContain("dataScope: { not: 'legacy' }");
    expect(fn).toContain('isActive: true');
    expect(fn).toMatch(/this\.deals\.startDateWhere\(\)/);
    expect(deals).toMatch(/\n  async startDateWhere\(/); // public, for exactly that call
  });

  it('re-reads what is movable at the moment of the write, not what the page was shown', () => {
    const body = service.slice(service.indexOf('async reassign('));
    expect(body.indexOf('openDealsOfDeparted')).toBeGreaterThan(-1);
    expect(body.indexOf('openDealsOfDeparted')).toBeLessThan(body.indexOf('planReassign'));
  });
});
