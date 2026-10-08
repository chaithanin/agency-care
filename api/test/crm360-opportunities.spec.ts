import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { openDeals, openStageKeys } from '../src/crm360/opportunities';
import { sumMoney } from '../src/common/money';

/**
 * "Opportunities" on CRM 360 had no definition behind it (2026-10-08).
 *
 * It is now the COUNT of the deals `pipelineValue` already totals — stages that are neither won nor
 * lost. That was the only answer that leaves the panel self-consistent: a count beside a total that
 * describes a different set is worse than no count, because the reader cannot tell which figure to
 * distrust.
 *
 * The important assertion here is the LAST one. A test that compared two filter expressions would
 * go green forever while someone edits one of them, so instead this pins that the service holds the
 * open deals in ONE variable and takes the count and the sum from it.
 */

const SRC = readFileSync(join(__dirname, '..', 'src', 'crm360', 'crm360.service.ts'), 'utf8');

describe('which deals are open', () => {
  const stages = [
    { key: 'new', isWon: false, isLost: false },
    { key: 'negotiation', isWon: false, isLost: false },
    { key: 'won', isWon: true, isLost: false },
    { key: 'lost', isWon: false, isLost: true },
  ];

  it('excludes won and lost, keeps the rest', () => {
    expect([...openStageKeys(stages)].sort()).toEqual(['negotiation', 'new']);
  });

  it('a deal in a stage nobody configured is NOT counted', () => {
    // A status with no DealStage row cannot be proven open, and guessing it open would inflate both
    // the count and the pipeline total.
    const open = openStageKeys(stages);
    expect(openDeals([{ status: 'some_retired_status' }], open)).toEqual([]);
  });

  it('no stages at all means no opportunities, not all of them', () => {
    expect(openDeals([{ status: 'new' }, { status: 'won' }], openStageKeys([]))).toEqual([]);
  });

  it('an empty deal list is 0 opportunities', () => {
    expect(openDeals([], openStageKeys(stages))).toHaveLength(0);
  });
});

describe('the count and the value describe the same deals', () => {
  const stages = [
    { key: 'new', isWon: false, isLost: false },
    { key: 'won', isWon: true, isLost: false },
    { key: 'lost', isWon: false, isLost: true },
  ];
  const deals = [
    { status: 'new', sellingPrice: 5_000_000, discount: 200_000 },
    { status: 'new', sellingPrice: 3_000_000, discount: null },
    { status: 'won', sellingPrice: 9_000_000, discount: 0 },
    { status: 'lost', sellingPrice: 1_000_000, discount: 0 },
  ];

  const value = (d: (typeof deals)[number]) => (d.sellingPrice ?? 0) - (d.discount ?? 0);

  it('2 open deals totalling 7.8M — the won and lost ones are in neither figure', () => {
    const open = openDeals(deals, openStageKeys(stages));
    expect(open).toHaveLength(2);
    expect(sumMoney(open.map(value))).toBe(7_800_000);
  });

  it('every deal behind the total is one of the deals behind the count', () => {
    const open = openDeals(deals, openStageKeys(stages));
    // the property that matters: the count is the length of the array that produced the sum
    expect(open.length).toBe(open.map(value).length);
    expect(open.every((d) => openStageKeys(stages).has(d.status))).toBe(true);
  });
});

describe('the service cannot filter them apart', () => {
  it('holds the open deals in one variable', () => {
    expect(SRC).toContain('const openDealRows = openDeals(bookings, openKeys);');
  });

  it('takes the count and the sum from that same variable', () => {
    // The sum went through `splitValues` when rentals arrived (A2, 2026-10-08) — a pipeline figure
    // is a SALES figure — but it is still derived from this one array, which is the property this
    // suite exists to protect.
    expect(SRC).toContain('const opportunities = openDealRows.length;');
    expect(SRC).toContain('const openSplit = splitValues(openDealRows);');
    expect(SRC).toContain('const pipelineValue = openSplit.salesValue;');
  });

  it('no second open-status filter was left behind', () => {
    // the shape the old code used — if it reappears, the two figures can drift again
    expect(SRC).not.toMatch(/openKeys\.has\(b\.status\)/);
  });

  it('reports the pair together in both response blocks', () => {
    // `pipelineValue` is returned under kpis AND roomStatus; the count goes with it in both, so a
    // reader never sees the total on a card without the set it describes.
    expect((SRC.match(/^\s*opportunities,$/gm) ?? []).length).toBe(2);
    expect((SRC.match(/^\s*pipelineValue,$/gm) ?? []).length).toBe(2);
  });
});

describe('the panel shows the count with the total', () => {
  const WEB = readFileSync(
    join(__dirname, '..', '..', 'web', 'src', 'pages', 'Crm360FlowPage.tsx'), 'utf8',
  );

  it('reads opportunities from the same block as the pipeline figure', () => {
    expect(WEB).toContain("data?.roomStatus.opportunities ?? 0");
    expect(WEB).toContain("data?.roomStatus.pipelineValue ?? 0");
  });

  it('renders it on the Potential value card and says what it counts', () => {
    expect(WEB).toContain('opportunities.toLocaleString()');
    expect(WEB).toContain('deals still open');
  });

  it('singular when there is exactly one', () => {
    expect(WEB).toContain("opportunities === 1 ? 'opportunity' : 'opportunities'");
  });
});
