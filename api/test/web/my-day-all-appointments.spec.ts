import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * My Day shows every appointment the person has today, not only the gallery ones (2026-11-11).
 *
 * Owner picked this off the list of things still inconsistent after #315 widened the Dashboard's
 * Today card. What was actually wrong, read out of the code rather than from the earlier note:
 *
 *   `myDay()` asked for `meetingMode: { not: null }`, so a person with an appointment booked from
 *   the old U/V/C/B form read "Today's Appointments (0)" above the words "Appointments you booked
 *   or are assigned to show here on their day". The heading and the empty state were both false
 *   for that person. Same bug as #315, one page over.
 *
 * ── What is worth pinning ──────────────────────────────────────────────────
 *
 * Not "the filter is gone" on its own. Widening the query is three lines; the risk is everything
 * that then meets a row it was never written for:
 *
 *   1. The widening is TARGETED. `dueAlarms()` and `list()` stay gallery-only on purpose — the
 *      15-minute alarm is a gallery action and old appointments have their own 1-day/2-hour/
 *      30-minute reminders (ReminderService.appointmentReminders, which filters on nothing). A
 *      sweep that removed every occurrence would start alarming appointments that already get
 *      reminded, through a different channel, with no switch of its own.
 *   2. Arrival is refused for those rows. `POST /gallery-appointments/:id/arrive` throws "This is
 *      an appointment from the old form", so a gate on status alone offers a button whose only
 *      possible outcome is that error. This was ALREADY true of the Dashboard card after #315.
 *   3. The dialog is refused too. `GET /gallery-appointments/:id` throws the same way, so the row
 *      has to open somewhere that knows both kinds.
 *   4. The chip says something. `meetingModeLabel(null)` is '' by design, so a list that labels
 *      every row by meeting mode prints a coloured chip with no word in it.
 *   5. The name is right. `source` is a gallery column and is NULL on an old-form row, so the
 *      `source === 'agency'` branch fell through and printed "Direct customer" for an agency's
 *      appointment — a confidently wrong name, which is worse than a blank one.
 *   6. A link resolves the kind. A URL carries an id and nothing else.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');

const SVC_RAW = readFileSync(repo('api', 'src', 'appointment', 'gallery-appointment.service.ts'), 'utf8');
const SVC = strip(SVC_RAW);
const KINDS_RAW = readFileSync(repo('web', 'src', 'api', 'appointmentKinds.ts'), 'utf8');
const KINDS = strip(KINDS_RAW);
const GALLERY = strip(readFileSync(repo('web', 'src', 'api', 'galleryAppointments.ts'), 'utf8'));
const MYDAY = strip(readFileSync(repo('web', 'src', 'components', 'MyDayAppointments.tsx'), 'utf8'));
const DASH = strip(readFileSync(repo('web', 'src', 'components', 'DashboardAppointments.tsx'), 'utf8'));
const APPT_PAGE = strip(readFileSync(repo('web', 'src', 'pages', 'AppointmentPage.tsx'), 'utf8'));

/** The body of one method, so an assertion is about that method and not about the file. */
const between = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + 1);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  return src.slice(a, b);
};

const GALLERY_ONLY = 'meetingMode: { not: null }';

describe('CONTROL — the files are real and comments were stripped', () => {
  it('each source still holds the declaration it is named for', () => {
    expect(SVC).toContain('async myDay(');
    expect(SVC).toContain('async dueAlarms(');
    expect(SVC).toContain('async list(');
    expect(KINDS).toContain('export const MEETING_TYPES');
    expect(GALLERY).toContain('export function canArriveNow(');
    expect(MYDAY).toContain('export default function MyDayAppointments(');
  });

  it('and prose that only ever appears in a comment is gone', () => {
    expect(SVC_RAW).toContain('made the heading a false statement');
    expect(SVC).not.toContain('made the heading a false statement');
  });
});

describe('My Day lists every appointment the person has today', () => {
  const myDay = () => between(SVC, 'async myDay(', 'async today(');

  it('myDay no longer asks for a meeting mode', () => {
    expect(myDay()).not.toContain(GALLERY_ONLY);
  });

  it('CONTROL — the string is still in the file, so the test above is about myDay', () => {
    // If this ever fails, every occurrence was swept and the assertion above became vacuous.
    expect(SVC).toContain(GALLERY_ONLY);
  });

  it('and it still only ever shows ONE PERSON their own day', () => {
    // The widening must not reach across people. This OR is the whole access rule for this list.
    const body = myDay();
    // Whose day is picked by `dayOf` since 2026-12-10 — the shared customer sight, so a closer opens
    // a team's day only as the leader set on it (owner: "every seller can only see this customer
    // and agency list"). It used to be `visibility.resolveTarget(user, saleId)`.
    expect(body).toContain('const who = await this.dayOf(user, saleId);');
    expect(SVC).toContain('return s.all || s.userIds.includes(saleId) ? saleId : user.id;');
    expect(body).toContain('OR: [{ createdById: who }, { saleId: who }, { closerId: who }, { coSaleIds: { has: who } }]');
    expect(body).toContain("status: { not: 'cancelled' }");
  });
});

describe('what stays gallery-only, on purpose', () => {
  it('the 15-minute alarm does — old appointments are reminded by another service', () => {
    // ReminderService.appointmentReminders (1 day / 2 hours / 30 minutes, LINE) filters on nothing,
    // so it already covers every appointment. Widening this one would add a second, unswitched
    // reminder to rows that are reminded already.
    // ends at the sight helpers, which took the place of visibleTodayOr on 2026-12-10
    expect(between(SVC, 'async dueAlarms(', 'private get sights(')).toContain(GALLERY_ONLY);
  });

  it('and so does GET /gallery-appointments — it is the gallery list', () => {
    expect(between(SVC, 'async list(', 'async get(')).toContain(GALLERY_ONLY);
  });

  it('CONTROL — the reminder service really does cover every appointment', () => {
    // The claim above rests on this. If a meeting-mode filter ever appears there, old appointments
    // stop being reminded at all and the 15-minute alarm is no longer the only thing they lack.
    const rem = readFileSync(repo('api', 'src', 'notifications', 'reminder.service.ts'), 'utf8');
    // The end anchor is the write at the bottom of the loop, NOT one of the window names: those
    // appear in the array ABOVE the query, so slicing to one of them produced a fragment that held
    // no query at all and made the `not.toContain` below pass by vacuity. The assertion after it is
    // what caught that, and it stays for the same reason.
    const fn = between(strip(rem), 'async appointmentReminders(', 'await this.prisma.appointment.update(');
    expect(fn).not.toContain('meetingMode');
    expect(fn).toContain("status: { in: ['pending', 'confirmed'] }");
    expect(fn).toContain('this.prisma.appointment.findMany(');
  });
});

describe('an old-form row can say what kind it is', () => {
  it('the view carries the old form`s own description', () => {
    const views = between(SVC, 'meetingMode: r.meetingMode,', 'apptDate: bangkokDate(');
    expect(views).toContain('apptType: r.apptType');
    expect(views).toContain('meetingType: r.meetingType');
  });

  it('and the type says meetingMode can be absent, which is what points at the rest', () => {
    expect(GALLERY).toContain('meetingMode: MeetingMode | null;');
    expect(GALLERY).toContain('apptType: string;');
    expect(GALLERY).toContain('meetingType: string;');
  });

  it('the kind chip never falls back to the empty string', () => {
    // meetingModeLabel(null) is '' — correct for what it is asked, useless as a chip.
    expect(GALLERY).toContain('export function apptKindLabel(');
    expect(GALLERY).toContain('a.meetingMode ? meetingModeLabel(a.meetingMode) : meetingTypeLabel(a.meetingType)');
    expect(KINDS).toContain("?? meetingType ?? 'Appointment'");
  });

  it('and both lists label rows with it, not with the gallery-only label', () => {
    for (const [name, src] of [['My Day', MYDAY], ['Dashboard', DASH]] as const) {
      expect(src).toContain('apptKindLabel(a)');
      expect(src).toContain('apptKindColor(a)');
      // The old call would render a blank chip on exactly the rows this change adds.
      expect(src).not.toContain('meetingModeLabel(a.meetingMode)');
      expect(name).toBeTruthy();
    }
  });
});

describe('the gallery-only actions are kept off those rows', () => {
  it('Arrived is gated on the meeting mode, not just the status and the date', () => {
    const fn = between(GALLERY, 'export function canArriveNow(', 'export function bkkTime(');
    expect(fn).toContain('!!a.meetingMode &&');
    expect(fn).toContain("'meetingMode'"); // and the Pick admits it, or callers would not type-check
  });

  it('and the row opens somewhere that knows both kinds', () => {
    for (const src of [MYDAY, DASH]) {
      expect(src).toContain('isGalleryAppointment(a) ? setOpenId(a.id) : nav(oldAppointmentLink(a.id))');
    }
  });

  it('CONTROL — that link is the Appointments page, which is what the server tells the user', () => {
    expect(KINDS).toContain("`/appointments?appointment=${encodeURIComponent(id)}`");
    expect(SVC).toContain('Open it from the Appointments page.');
  });
});

describe('a link carries an id, so the kind is resolved before a dialog is chosen', () => {
  it('the deep link no longer forces the gallery dialog', () => {
    // It did, so a link to an old-form appointment opened a dialog that could only show
    // "This is an appointment from the old form."
    expect(APPT_PAGE).not.toContain('if (linkedAppointment) setGalleryDetailId(linkedAppointment);');
  });

  it('it asks the endpoint that answers for both kinds, then branches', () => {
    const fn = between(APPT_PAGE, 'if (!linkedAppointment) return;', 'const openRow =');
    expect(fn).toContain('api.get(`/appointments/${linkedAppointment}`)');
    expect(fn).toContain('openAppointment(linkedAppointment, r.data?.meetingMode)');
  });

  it('CONTROL — openAppointment is the thing that branches, and still does', () => {
    expect(APPT_PAGE).toContain('if (meetingMode) { setGalleryDetailId(id); return; }');
  });
});

describe('who the appointment is with', () => {
  it('the agency is read when there is no source to go by', () => {
    // `source` is NULL on an old-form row, so branching on it alone printed "Direct customer" for
    // an agency's appointment.
    const fn = between(KINDS, 'export function apptWho(', 'export function oldAppointmentLink(');
    expect(fn).toContain("if (a.source === 'agency' || (!a.source && agency))");
    expect(fn).toContain("a.customerName ?? a.lead?.name ?? a.contactPerson ?? 'Direct customer'");
  });

  it('and neither list keeps its own copy of that rule', () => {
    for (const src of [MYDAY, DASH]) {
      expect(src).toContain('apptWho(a)');
      expect(src).not.toContain("a.source === 'agency'");
    }
  });
});

describe('one definition of the old form`s meeting types', () => {
  it('the page imports the list instead of declaring it', () => {
    expect(APPT_PAGE).toContain("import { MEETING_TYPES } from '../api/appointmentKinds';");
    expect(APPT_PAGE).not.toContain('const MEETING_TYPES = [');
  });

  it('and the list still holds what the picker offers', () => {
    const keys = [...KINDS.matchAll(/\{ key: '([^']+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThanOrEqual(47);
    for (const k of ['project_presentation', 'training', 'sign_contract', 'Walk In Customer', 'other']) {
      expect(keys).toContain(k);
    }
    expect(keys).not.toContain('zzz-not-a-meeting-type'); // the sweep matches, it does not match everything
  });

  it('the shared module imports nothing, so a test can load it', () => {
    // Same rule as todayTiles.ts: anything that pulls in api/client.ts cannot be imported by a
    // test, because that file reads `import.meta.env`.
    expect(KINDS_RAW).not.toMatch(/^\s*import\s/m);
  });
});
