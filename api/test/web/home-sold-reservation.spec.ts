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
const answer = (over: Partial<{ sold: number; mango: number; deals: number; amount: number; res: number; resAmount: number; rows: { sellerId: string; sales: number; holdings?: number }[] }> = {}) => ({
  headline: {
    sales: { ...stat(over.sold ?? 7), deals: 5, amount: over.amount ?? 21_500_000, avgPrice: null, mangoUnits: over.mango ?? 4, dealUnits: over.deals ?? 3, noAgency: 1 },
    reservations: { value: over.res ?? 12, figure: 'reservations' as const, amount: over.resAmount ?? 40_000_000 },
  },
  sellers: { rows: (over.rows ?? [{ sellerId: 'e1', sales: 3, holdings: 2 }, { sellerId: 'e2', sales: 0, holdings: 1 }, { sellerId: 'e3', sales: 1 }]) },
}) as unknown as Parameters<typeof homeSalesFrom>[0];

describe('Home page: Sold and Reservation (owner, 2026-12-28)', () => {
  it('takes the units sold, the Mango / deal board split and the value from the Management Dashboard', () => {
    const s = homeSalesFrom(answer());
    expect(s).toMatchObject({ sold: 7, mango: 4, deals: 3, amount: 21_500_000, reservations: 12, reservationAmount: 40_000_000 });
    expect(s.mango + s.deals).toBe(s.sold);
  });

  it('gives each salesperson the units sold on their scorecard, none for one who sold none', () => {
    const s = homeSalesFrom(answer());
    expect(s.bySeller).toEqual({ e1: 3, e2: 0, e3: 1 });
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
    expect(page).toMatch(/colSpan=\{SELLER_COLUMNS\.length \+ \(showSold \? 5 : 3\)\}/);
  });

  // owner, 2026-12-30: "Please add ... holding. And also fix the data it is not correct because today we
  // sold units" - today's units were on the deal board's Holding / Reservation stage, which Sold never
  // counts. Asked, "Holding only".
  it('gives each salesperson the deals they have on Holding now, from the same scorecard, none when it names none', () => {
    const s = homeSalesFrom(answer());
    expect(s.holdingBySeller).toEqual({ e1: 2, e2: 1, e3: 0 });
    // a holding is not a sale: the two numbers are read apart
    expect(s.bySeller.e2).toBe(0);
    expect(s.holdingBySeller.e2).toBe(1);
  });

  it('has a Holding column beside Sold that opens the salesperson\'s own deals on the Holding side', () => {
    expect(page).toMatch(/<span>Holding<\/span>/);
    expect(page).toMatch(/const holdingOf = \(id: string\) => sales\.data\?\.holdingBySeller\[id\] \?\? 0;/);
    expect(page).toMatch(/figure: 'holdings', key: null, title: `Holding · \$\{s\.name\}`, narrow: \{ sellerId: s\.id \}/);
    // Sold comes first, then Holding, then Status
    const head = page.slice(page.indexOf('<span>Sold</span>'), page.indexOf('<TableCell align="center">Status</TableCell>'));
    expect(head).toContain('<span>Holding</span>');
  });

  it('NEGATIVE: Holding is never added into Sold, and a salesperson with nothing on Holding opens nothing', () => {
    expect(page).not.toMatch(/soldOf\(s\.id\) \+ holdingOf/);
    expect(page).toMatch(/onClick=\{holdingOf\(s\.id\) > 0 \?/);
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
