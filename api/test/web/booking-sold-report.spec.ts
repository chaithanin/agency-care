import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * #37 - the sales report on Booking's Sold tab, as the page draws it. The figures and their keys are
 * held by test/deals/sold-report.spec.ts; this holds that the page shows them to management only,
 * that every figure opens the rooms it counts, and that it says which source it is.
 */
const WEB = join(__dirname, '..', '..', '..', 'web', 'src');
const read = (...p: string[]) => readFileSync(join(WEB, ...p), 'utf8');
const REPORT = read('components', 'booking', 'SoldReport.tsx');
const SOLD_TAB = read('pages', 'ClosedDealsPage.tsx');

describe('who sees it', () => {
  it('the Sold tab draws it for management only; a seller on the tab sees their own deals and no report', () => {
    expect(SOLD_TAB).toContain("import SoldReport from '../components/booking/SoldReport';");
    expect(SOLD_TAB).toContain('const management = useIsManagement();');
    expect(SOLD_TAB).toContain('{management && <SoldReport />}');
  });

  it('reads the management-only route, with the period chosen', () => {
    expect(REPORT).toContain("api.get<SoldReportData>('/deals/sold-report', { params: { from: range.from, to: range.to } })");
    expect(REPORT).toContain("presetRange('this_year')");
  });
});

describe('every figure opens the rooms it counts', () => {
  it('each breakdown filters the rooms on the key the server gave its bucket', () => {
    for (const [dim, key] of [
      ['months', 'r.month'], ['projects', 'r.project'], ['sellers', 'r.sellerKey'], ['agencies', 'r.agencyKey'],
      ['nationalities', 'r.nationalityKey'], ['payments', 'r.payment'], ['stages', 'r.stage'],
    ]) {
      expect(REPORT).toMatch(new RegExp(`${dim}: \\{ title: '[^']+', keyOf: \\(r\\) => ${key.replace('.', '\\.')}`));
    }
    expect(REPORT).toContain('rooms: data.rooms.filter((r) => DIM[dim].keyOf(r) === b.key),');
  });

  it('the headline tiles, the bars, the rows and the payment figures all open a list', () => {
    expect(REPORT.match(/<BigTile /g)).toHaveLength(4);
    expect(REPORT.match(/onClick=\{t\.(units|withDeal) \? |onClick=\{noDeal > 0 \? /g)).toHaveLength(4);
    // the month bars and each breakdown's bars
    expect(REPORT).toContain("onClick={(_d, i) => openBucket('months', data.months[i])}");
    expect(REPORT).toContain('onClick={(_d, i) => onOpen(dim, top[i])}');
    // and, for the keyboard, every bucket as a row that opens the same list
    expect(REPORT).toContain("onRow={(m) => openBucket('months', m)}");
    expect(REPORT).toContain('onRow={(b) => onOpen(dim, b)}');
    expect(REPORT).toContain("<Fig key={b.key} label={b.label} value={b.units} onClick={() => openBucket('payments', b)} />");
    expect(REPORT).toContain("<Fig key={b.key} label={b.label} value={b.units} onClick={() => openBucket('stages', b)} />");
  });

  it('a room with a deal opens the deal; the list says the rest have none here', () => {
    expect(REPORT).toContain('onRow={(r) => { if (r.dealId) nav(`/deals?open=${r.dealId}`); }}');
    expect(REPORT).toContain('A room with a deal here opens the deal.');
  });
});

describe('it says what it is', () => {
  it('prints the server\'s basis - Mango, by book date - and when Mango was read', () => {
    expect(REPORT).toContain('{data.basis} Mango read {formatDateTime(data.mango.syncedAt)}.');
  });

  it('says so when Mango is not there, rather than drawing zeros', () => {
    expect(REPORT).toContain('Mango is not connected on this service, so there are no sales to report.');
    expect(REPORT).toContain('Mango is connected but its table is empty');
  });

  it('says so when part of it could not be read, or the room list stopped short', () => {
    expect(REPORT).toContain('Part of this report could not be read');
    expect(REPORT).toContain('The room lists stop at');
  });

  it('uses the app\'s own chart library and motion settings', () => {
    expect(REPORT).toMatch(/from 'recharts';/);
    expect(REPORT).toContain("import { CROSSHAIR, motionProps, usePrefersReducedMotion } from '../ui/chartMotion';");
  });
});
