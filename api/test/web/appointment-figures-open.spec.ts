import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Dashboard → "Appointments — last N days": every figure opens the appointments it counted (owner,
 * 2026-12-29, a phone screenshot with Booked, Show-up, Postponed, Cancelled, No-show, the funnel and
 * the By source / By meeting type bars marked: "make this dashboard interactive: when we click it show
 * us the data information and report list of the figures we click on").
 */
const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8');
const dash = web('components/DashboardAppointments.tsx');
const box = web('components/AppointmentFigureRecords.tsx');
const client = web('api/galleryAppointments.ts');
const detail = web('components/GalleryAppointmentDetail.tsx');
const report = web('components/AppointmentVisitReport.tsx');

/** The period block, from its heading to the end of its Paper. */
const period = dash.slice(dash.indexOf('{/* ── Period ── */}'), dash.indexOf('<AppointmentFigureRecords'));

describe('Dashboard appointments: every figure opens its appointments', () => {
  it('the five figures, the four funnel steps, the bars and the salespeople each open a figure', () => {
    for (const key of ["figure: 'booked'", "figure: 'arrived'", "figure: 'postponed'", "figure: 'cancelled'", "figure: 'noShow'",
      "'live'", "'deal'", "'sold'", "figure: 'source:agency'", "figure: 'source:online'", "figure: 'source:call'",
      'figure: `mode:${m.key}`', 'figure: `sale:${s.saleId}`']) {
      expect(period).toContain(key);
    }
    // no figure of the block is left as a plain number
    expect(period).not.toMatch(/<Figure label="Booked" value=\{stats\.booked\} \/>/);
    expect(period).not.toMatch(/<RateFigure label="[^"]+" r=\{stats\.\w+\}( good)? \/>/);
  });

  it('a rate opens the ones it counted and can switch to all it was counted over', () => {
    expect(period).toContain("over: { figure: 'due'");
    expect(period).toMatch(/over: \{ figure: 'booked', counted: `\$\{stats\.postponeRate\.count\} postponed`/);
    expect(box).toContain('pick.showOver && pick.over ? pick.over.figure : pick.figure');
  });

  it('a 0 stays a plain figure, so nothing looks pressable that opens nothing', () => {
    expect(dash).toContain('onClick={r.of > 0 ? onClick : undefined}');
    expect(dash).toContain('if (!onClick || !value) return row;');
    expect(period).toMatch(/\{n \? \(\s*<ButtonBase/);
  });

  it('the open list is a step of the history, read in an effect, and its rows open the appointment', () => {
    expect(dash).toContain("usePageState<FigurePick | null>('dashAppointments.figure', null, { step: true })");
    expect(box).toMatch(/useEffect\(\(\) => \{\s*if \(!pick \|\| !figure\) return;/);
    expect(dash).toContain('onOpen={openAppointment}');
    expect(dash).toContain('isGalleryAppointment(a) ? setOpenId(a.id) : nav(oldAppointmentLink(a.id))');
    // the appointment's box is drawn after the list, so it shows over it
    expect(dash.indexOf('<AppointmentFigureRecords')).toBeLessThan(dash.indexOf('<GalleryAppointmentDetail'));
  });

  it('it reads the figure from the server, over the period the figure was read for', () => {
    expect(client).toContain("'/gallery-appointments/stats/records', { params: { figure, from, to } }");
    expect(dash).toContain('setFigure({ ...p, from: stats.from, to: stats.to })');
  });

  it('on a phone each appointment is a card with every value named; salespeople carry their photo', () => {
    expect(box).toContain("useMediaQuery(theme.breakpoints.down('sm'))");
    for (const label of ['Source', 'Meeting', 'Salesperson', 'No.']) expect(box).toContain(`>${label}</Typography>`);
    expect(box.match(/<StaffName name=\{a\.sale\?\.name\} userId=\{a\.sale\?\.id\}/g)).toHaveLength(2);
    expect(period).toContain('<StaffName name={s.name} userId={s.saleId}');
  });

  // owner, 2026-12-30: "when we click it need to show us the data information and if report have how
  // report also clear and smart view"
  it('each listed appointment says what happened: its report, why it was cancelled, when it was first booked', () => {
    expect(box).toContain('function WhatHappened');
    for (const label of ["'Talked about'", "'Result'", "'Next plan'", "'Why cancelled'", "'Postponed'"]) expect(box).toContain(label);
    expect(box.match(/<WhatHappened a=\{a\} lines=\{\d\}( wide)? \/>/g)).toHaveLength(2); // the phone card and the table
    // on a computer it is a full-width line under the appointment's row, not a squeezed column
    expect(box).toMatch(/<TableCell colSpan=\{8\}[^>]*>\s*<Box[^>]*>\s*<WhatHappened a=\{a\} lines=\{2\} wide \/>/);
    // the words only when the API gave them: someone not on the visit is told so
    expect(box).toContain('if (r?.mayRead)');
    expect(client).toContain('report: FigureReport | null');
  });

  it('the list counts its reports done and waiting, and a press shows just those', () => {
    expect(box).toContain('Visit reports');
    expect(box).toMatch(/onClick=\{\(\) => setOnly\(only === k \? 'all' : k\)\}/);
    expect(box).toContain("setOnly('all');"); // every list starts unfiltered
  });

  it("the appointment's box shows its visit report in full, read from the visit itself", () => {
    expect(detail).toContain('<AppointmentVisitReport visitId={a.visit.id} />');
    expect(detail).toContain('a.visit && !a.identityHidden &&');
    expect(report).toContain('officeVisitsApi.get(visitId)');
    expect(report).toContain('if (status === 403) setRefused(true)');
    for (const label of ['"Talked about"', '"Result"', '"Next plan"', '"Written by"']) expect(report).toContain(`label=${label}`);
    expect(report).toContain('v.photos.map(');
  });
});
