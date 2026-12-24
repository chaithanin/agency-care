import { readFileSync } from 'fs';
import { join } from 'path';
import { foldAgencySales, SaleEventRow } from '../../src/integrations/booking/booking-events.rules';

/**
 * The agency requests of 2026-11-26 (owner's screenshots):
 *  - Agency Performance: "search by project, see per project how many units they sold, when we
 *    click we can see the units they sold for us" and "show the name of the seller".
 *  - The agency page: "connect it to booking system ... how many quotation we have with them and
 *    how many units they sold for us".
 *  - Agency tags: "add tags from here ... then search by the tag of the agency".
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', ...p);
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const schema = readFileSync(repo('prisma', 'schema.prisma'), 'utf8');
const service = readFileSync(repo('src', 'agency', 'agency.service.ts'), 'utf8').replace(/\r\n/g, '\n');
const controller = readFileSync(repo('src', 'agency', 'agency.controller.ts'), 'utf8').replace(/\r\n/g, '\n');
const bookingCtl = readFileSync(repo('src', 'integrations', 'booking', 'booking-webhook.controller.ts'), 'utf8').replace(/\r\n/g, '\n');

const code = service.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
function method(name: string): string {
  const start = code.indexOf(`async ${name}(`);
  expect(start).toBeGreaterThan(-1);
  return code.slice(start, code.indexOf('\n  }\n', start));
}

describe('Agency Performance — project, sold units, sellers', () => {
  const perf = method('performance');
  const deals = method('performanceDeals');

  it('CONTROL — both methods were extracted', () => {
    expect(perf).toContain('FROM bookings b');
    expect(deals).toContain('FROM bookings b');
    expect(deals.length).toBeGreaterThan(400);
  });

  it('every table and mapped column the new SQL names exists in the schema', () => {
    for (const t of ['bookings', 'projects', 'venio_deals']) expect(schema).toContain(`@@map("${t}")`);
    for (const col of ['project_id', 'project_name', 'unit_count', 'selling_price', 'room_type', 'customer_name',
      'booking_no', 'deal_name', 'sale_id', 'closer_id']) {
      expect(perf + deals).toContain(col);
      expect(schema).toContain(`@map("${col}")`);
    }
  });

  it('CONTROL — the column check is not vacuous', () => {
    expect(schema).not.toContain('@map("project_title")');
  });

  it('the project filter applies to the table, the counts and the sold units alike', () => {
    // If only the table were filtered, "sold" could exceed "introduced" for a project.
    expect(code).toMatch(/function performanceProjectSql[\s\S]{0,300}COALESCE\(p\.name, b\.project_name\) = \$\{proj\}/);
    // Four since 2026-12-03: the "not sold" filter's query for won deals no year column can hold
    // carries the same project (agency-performance-not-sold.spec.ts).
    expect((perf.match(/\$\{projectSql\}/g) ?? []).length).toBe(4);
    expect((perf.match(/LEFT JOIN projects p ON p\.id = b\.project_id/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(deals).toContain('${projectSql}');
  });

  it('sold = deals in a WON stage, in the years shown, never dated in the future', () => {
    expect(perf).toMatch(/dealStage\.findMany\(\{ where: \{ isWon: true \}/);
    expect(perf).toMatch(/b\.status IN \(\$\{Prisma\.join\(wonKeys\)\}\)/);
    expect(perf).toMatch(/IN \(\$\{Prisma\.join\(shown\)\}\)[\s\S]{0,120}<= \$\{today\}::date/);
  });

  it('sellers come from the active agency assignments', () => {
    expect(perf).toMatch(/agencyAssignment\.findMany\(\{\s*where: \{ isActive: true \}/);
  });

  it('the sold grand total is summed on the server from the full aggregate', () => {
    // Under `?sold=none` (2026-12-03) every row listed sold nothing, so the total is zero there;
    // otherwise it is still the sum of the full aggregate.
    expect(perf).toMatch(/soldTotal: soldFilter === 'none'\s*\? \{ deals: 0, units: 0 \}\s*: won\.reduce/);
  });

  it('the drill-down uses the row\'s own date rule, and the "no agency" row is reachable', () => {
    expect(deals).toMatch(/COALESCE\(b\.booking_date, vd\.expected_close_date\)::date <= \$\{today\}::date/);
    expect(deals).toMatch(/Prisma\.sql`AND b\.agency_id IS NULL`/);
    // `q` added 2026-11-30 (the search box): the drill-down takes the row's search as well.
    // `sellerRole` joined it on 2026-12-15 (agency-performance-seller-role.spec.ts)
    expect(controller).toMatch(/performanceDeals\(agencyId \|\| null, years, project, q, sellerId, sellerRole\)/);
  });

  it('both routes are declared above `:id`, or Nest would read "performance" as an agency id', () => {
    // the decorator line itself — the comments above the static routes also mention `@Get(':id')`
    const id = controller.search(/\n  @Get\(':id'\)\n/);
    expect(id).toBeGreaterThan(-1);
    expect(controller.indexOf("@Get('performance')")).toBeLessThan(id);
    expect(controller.indexOf("@Get('performance/deals')")).toBeGreaterThan(-1);
    expect(controller.indexOf("@Get('performance/deals')")).toBeLessThan(id);
  });

  it('the page has the project picker, Seller and Sold columns, and a row click that opens the deals', () => {
    const page = web('pages', 'AgencyPerformancePage.tsx');
    expect(page).toMatch(/if \(proj\) params\.project = proj;/);
    expect(page).toContain('<TableCell>Seller</TableCell>');
    expect(page).toContain('<TableCell align="right">Sold units</TableCell>');
    expect(page).toMatch(/onClick=\{\(\) => setOpened\(a\)\}/);
    expect(page).toContain("'/agencies/performance/deals'");
    // no counting in the browser: the grand total comes from the server
    expect(page).toContain('data.soldTotal?.units');
  });
});

describe('units an agency sold, from Booking events', () => {
  const ev = (id: string, room: string, from: string, to: string, day: number): SaleEventRow => ({
    id, project: 'Olympus', roomCode: room, fromStatus: from, toStatus: to,
    occurredAt: new Date(Date.UTC(2026, 10, day)), quota: null, price: '3500000.00', saleName: 'Ann', bookingRef: null,
  });

  it('a sold room counts once', () => {
    const u = foldAgencySales([ev('a', 'A1', 'Hold', 'Booked', 1)], 'Booked');
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ project: 'Olympus', roomCode: 'A1', price: 3500000 });
  });

  it('a sale reversed later does not count', () => {
    expect(foldAgencySales([ev('a', 'A1', 'Hold', 'Booked', 1), ev('b', 'A1', 'Booked', 'Available', 2)], 'Booked')).toHaveLength(0);
  });

  it('order of arrival does not matter — the latest event wins', () => {
    const u = foldAgencySales([ev('c', 'A1', 'Available', 'Booked', 3), ev('b', 'A1', 'Booked', 'Available', 2), ev('a', 'A1', 'Hold', 'Booked', 1)], 'Booked');
    expect(u.map((x) => x.eventId)).toEqual(['c']);
  });

  it('events that do not touch the sold status are ignored, and rooms are counted apart', () => {
    const u = foldAgencySales([ev('a', 'A1', 'Hold', 'Booked', 1), ev('b', 'A1', 'Hold', 'Available', 2), ev('c', 'B2', 'Hold', 'Booked', 4)], 'Booked');
    expect(u.map((x) => x.roomCode)).toEqual(['B2', 'A1']);
  });

  it('the route asks for the agency and keeps the quotation roles; quotations filter by agency', () => {
    expect(bookingCtl).toMatch(/@Roles\('admin', 'closer', 'manager'\)\n  @Get\('agency-sales'\)/);
    expect(bookingCtl).toMatch(/if \(!agencyId\) throw new BadRequestException/);
    expect(bookingCtl).toMatch(/rows: res\.rows\.filter\(\(r\) => r\.agencyId === agencyId\)/);
  });

  it('the agency page shows a Booking tab to the same roles the server answers', () => {
    const page = web('pages', 'AgencyDetailPage.tsx');
    expect(page).toMatch(/BOOKING_TAB_ROLES = \['manager', 'super_admin', 'admin', 'closer'\]/);
    expect(page).toMatch(/can\(user, BOOKING_TAB_ROLES\) && <Tab value="Booking"/);
    expect(page).toContain("{tab === 'Booking' && <AgencyBookingTab agencyId={String(id)} />}");
    const tab = web('components', 'agency', 'AgencyBookingTab.tsx');
    expect(tab).toContain("'/integrations/booking/agency-sales'");
    expect(tab).toMatch(/<BookingQuotationsPanel agencyId=\{agencyId\}/);
    expect(web('components', 'BookingQuotationsPanel.tsx')).toMatch(/agencyId \? \{ from, to, agencyId \} : \{ from, to \}/);
  });
});

describe('agency tags', () => {
  const editor = web('components', 'agency', 'AgencyTagsEditor.tsx');

  it('saves through the ordinary agency update, into the existing tags text', () => {
    expect(editor).toMatch(/api\.patch\(`\/agencies\/\$\{agencyId\}`, \{ tags: next \}\)/);
    // the DTO accepts it — whitelist + forbidNonWhitelisted would refuse an unknown field
    expect(readFileSync(repo('src', 'agency', 'dto', 'agency.dto.ts'), 'utf8')).toMatch(/tags\?: string/);
  });

  it('a comma typed inside a tag cannot split it in two', () => {
    expect(editor).toMatch(/replace\(\/,\/g, ' '\)/);
  });

  it('editable from the quick-view and the agency page; shown and filterable in the list', () => {
    expect(web('components', 'AgencyCard.tsx')).toContain('<AgencyTagsEditor agencyId={data.id}');
    expect(web('pages', 'AgencyDetailPage.tsx')).toContain('<AgencyTagsEditor');
    const list = web('pages', 'AgenciesPage.tsx');
    expect(list).toContain("import { splitTags");
    expect(list).toMatch(/setFilterTags\(/);
  });

  it('the Deals board link from an agency filters the board to it', () => {
    const deals = web('pages', 'DealsPage.tsx');
    // ?agencyId= / ?q= / ?project= are read by usePageState (2026-12-24) and stay in the address, so
    // Back and a reload keep them; ?open= is still taken out once the deal is open.
    expect(deals).toContain("usePageState('deals.agencyId', '', { url: 'agencyId' })");
    expect(deals).toContain("usePageState('deals.q', '', { url: 'q' })");
    expect(deals).toContain("usePageState('deals.project', '', { url: 'project' })");
    expect(deals).toMatch(/n\.delete\('open'\);/);
  });
});
