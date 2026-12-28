import { readFileSync } from 'fs';
import { join } from 'path';
import { homeSalesFilters, homeSalesFrom, isNotForThisAccount } from '../../../web/src/utils/homeSales';

/**
 * Sold units and reservations on the Home page (owner, 2026-12-28: "show here the category of sold
 * units meaning all our units we made reservations sold"). Chosen: a Sold tile for the dates at the
 * top, a Reservation tile that is live, and a Sold column in Seller Performance - all with the
 * Management Dashboard's numbers, never a second count.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const page = readFileSync(join(WEB, 'pages', 'DashboardPage.tsx'), 'utf8');

const stat = (value: number) => ({ value, figure: 'sales' as const });
const answer = (over: Partial<{ sold: number; mango: number; deals: number; amount: number; res: number; resAmount: number; rows: { sellerId: string; sales: number }[] }> = {}) => ({
  headline: {
    sales: { ...stat(over.sold ?? 7), deals: 5, amount: over.amount ?? 21_500_000, avgPrice: null, mangoUnits: over.mango ?? 4, dealUnits: over.deals ?? 3, noAgency: 1 },
    reservations: { value: over.res ?? 12, figure: 'reservations' as const, amount: over.resAmount ?? 40_000_000 },
  },
  sellers: { rows: (over.rows ?? [{ sellerId: 'e1', sales: 3 }, { sellerId: 'e2', sales: 0 }]) },
}) as unknown as Parameters<typeof homeSalesFrom>[0];

describe('Home page: Sold and Reservation (owner, 2026-12-28)', () => {
  it('takes the units sold, the Mango / deal board split and the value from the Management Dashboard', () => {
    const s = homeSalesFrom(answer());
    expect(s).toMatchObject({ sold: 7, mango: 4, deals: 3, amount: 21_500_000, reservations: 12, reservationAmount: 40_000_000 });
    expect(s.mango + s.deals).toBe(s.sold);
  });

  it('gives each salesperson the units sold on their scorecard, none for one who sold none', () => {
    const s = homeSalesFrom(answer());
    expect(s.bySeller).toEqual({ e1: 3, e2: 0 });
    expect(s.bySeller.someoneElse ?? 0).toBe(0);
  });

  it('reads the Home page filters as the dashboard does: the same dates, team and salesperson', () => {
    expect(homeSalesFilters({ from: '2026-12-28', to: '2026-12-28' })).toEqual({ from: '2026-12-28', to: '2026-12-28' });
    expect(homeSalesFilters({ from: '2026-12-01', to: '2026-12-28', team: 't1', seller: 'e1' }))
      .toEqual({ from: '2026-12-01', to: '2026-12-28', teamId: 't1', sellerId: 'e1' });
  });

  it('leaves the tiles out for an account that may not open the Management Dashboard, and shows other errors', () => {
    expect(isNotForThisAccount({ response: { status: 403 } })).toBe(true);
    expect(isNotForThisAccount({ response: { status: 401 } })).toBe(true);
    expect(isNotForThisAccount({ response: { status: 500 } })).toBe(false);
    expect(isNotForThisAccount(new Error('Network Error'))).toBe(false);
    expect(page).toMatch(/hidden: isNotForThisAccount\(e\)/);
    expect(page).toMatch(/const showSold = !sales\.hidden/);
  });

  it('reads the numbers from GET /intelligence/overview and counts nothing of its own', () => {
    expect(page).toMatch(/getOverview\(salesBase, ac\.signal\)/);
    expect(page).not.toMatch(/\/dashboard\/(sold|sales|reservations)/);
  });

  it('has the two tiles: Reservation live, Sold for the dates, each opening its records', () => {
    expect(page).toMatch(/>Reservation<\/Typography>/);
    expect(page).toMatch(/deals in the Reservation stage now/);
    expect(page).toMatch(/>Sold<\/Typography>/);
    expect(page).toMatch(/units sold in these dates/);
    expect(page).toMatch(/figure: 'reservations', key: null/);
    expect(page).toMatch(/figure: 'sales', key: null, title: 'Units sold'/);
    expect(page).toMatch(/<RecordsDialog drill=\{salesDrill\} base=\{salesBase\}/);
  });

  it('has a Sold column in Seller Performance that opens the salesperson\'s own units', () => {
    expect(page).toMatch(/<span>Sold<\/span>/);
    expect(page).toMatch(/narrow: \{ sellerId: s\.id \}/);
    expect(page).toMatch(/colSpan=\{SELLER_COLUMNS\.length \+ \(showSold \? 4 : 3\)\}/);
  });

  it('keeps the records box a step of the history, so Back from a unit comes back to it', () => {
    expect(page).toMatch(/usePageState<Drill \| null>\('dashboard\.salesDrill', null, \{ step: true \}\)/);
  });
});

describe('Dashboard: the page never scrolls sideways (owner, 2026-12-28, "fix the sideways scroll")', () => {
  // the layout line itself, not the comment above it (which quotes the old value)
  const grid = page.slice(page.indexOf('Seller table + attendance'), page.indexOf('Seller Performance</Typography>'))
    .split('\n').find((l) => l.includes('gridTemplateColumns')) ?? '';

  it('puts Who\'s Working Today under the table below 1760px, and side by side only with minmax columns', () => {
    expect(page).toMatch(/const SIDE_BY_SIDE = '@media \(min-width: 1760px\)';/);
    expect(grid).toMatch(/gridTemplateColumns: 'minmax\(0, 1fr\)', \[SIDE_BY_SIDE\]: \{ gridTemplateColumns: 'minmax\(0, 2fr\) minmax\(0, 1fr\)' \}/);
  });

  it('never uses a bare fr column there, which lets the table push the page wider', () => {
    expect(grid).not.toMatch(/'\d?fr \d?fr'/);
    expect(grid).not.toMatch(/lg: /);
  });
});
