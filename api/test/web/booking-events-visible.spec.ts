import * as fs from 'fs';
import * as path from 'path';

/**
 * A repair path with no screen is not a repair path.
 *
 * `booking-webhook.controller.ts` has exposed a status endpoint, an event list, reprocess-one and
 * reprocess-all since it was built. A repository-wide search for any of them found exactly two
 * files: the controller and its service. No page, no API call, no link — so a unit sale Booking
 * reported under an agency name that matches nobody sat in the table, credited to no agency, with
 * the fix sitting right there unreachable.
 *
 * Same shape as the CTN outbox and the SureMDM banner: the server knew, and the screen never asked.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const SERVICE = fs.readFileSync(api('integrations', 'booking', 'booking-webhook.service.ts'), 'utf8');
const CONTROLLER = fs.readFileSync(api('integrations', 'booking', 'booking-webhook.controller.ts'), 'utf8');
const MODULE = fs.readFileSync(api('integrations', 'booking', 'booking-integration.module.ts'), 'utf8');
const REGISTRY = fs.readFileSync(api('notification-gate', 'registry.ts'), 'utf8');
const PAGE = fs.readFileSync(web('pages', 'BookingEventsPage.tsx'), 'utf8');
const SETTINGS = fs.readFileSync(web('pages', 'SettingsPage.tsx'), 'utf8');
const APP = fs.readFileSync(web('App.tsx'), 'utf8');

describe('the uncredited sales are reachable', () => {
  it('the status endpoint says how many are waiting on a person', () => {
    expect(CONTROLLER).toMatch(/@Get\('status'\)/);
    expect(SERVICE).toMatch(/async summary\(\): Promise<BookingQueue>/);
  });

  it('there is an endpoint that lists them', () => {
    expect(CONTROLLER).toMatch(/@Get\('events\/attention'\)/);
  });

  it('the reprocess endpoint can take a single event, not only the whole backlog', () => {
    expect(CONTROLLER).toMatch(/reprocessUnmatched\(Array\.isArray\(body\?\.ids\)/);
  });

  it('reading is open to the people who watch sales, changing it is not', () => {
    const attention = CONTROLLER.slice(CONTROLLER.indexOf("@Get('events/attention')") - 160);
    const repair = CONTROLLER.slice(CONTROLLER.indexOf("@Post('reprocess-unmatched')") - 200);
    expect(attention).toMatch(/@Roles\('admin', 'closer'\)/);
    expect(repair).toMatch(/@Roles\('admin', 'manager'\)/); // manager named since the bypass went, 2026-11-30
  });
});

describe('a screen actually asks', () => {
  it('the page reads the status and the list', () => {
    expect(PAGE).toMatch(/'\/integrations\/booking\/status'/);
    expect(PAGE).toMatch(/'\/integrations\/booking\/events\/attention'/);
  });

  it('the page can ask for the repair', () => {
    expect(PAGE).toMatch(/'\/integrations\/booking\/reprocess-unmatched'/);
  });

  it('it is routed, so the link in the notification lands somewhere', () => {
    expect(APP).toMatch(/path="\/booking-events"/);
    expect(SERVICE).toMatch(/'\/booking-events'/);
  });

  it('it is reachable without knowing the URL', () => {
    expect(SETTINGS).toMatch(/href="\/booking-events"/);
  });

  it('leads with the consequence rather than the status name', () => {
    expect(PAGE).toMatch(/credited to no agency/);
    expect(PAGE).not.toMatch(/>unmatched</);
  });

  it('shows the agency name Booking sent, because that is what has to be corrected', () => {
    expect(PAGE).toMatch(/Agency Booking sent/);
    expect(PAGE).toMatch(/r\.agencyRef/);
  });

  it('hides the repair buttons from somebody who would only get a 403', () => {
    expect(PAGE).toMatch(/const isAdmin = can\(user, ADMIN_ROLES\)/);
    expect(PAGE).toMatch(/\{isAdmin && \(/);
  });

  it('does not report success when nothing was matched', () => {
    // pressing it before correcting the register is the common case
    expect(PAGE).toMatch(/if \(r\.data\.processed > 0\)/);
    expect(PAGE).toMatch(/Nothing changed/);
  });
});

describe('somebody is told without having to look', () => {
  it('a daily job announces the uncredited sales', () => {
    expect(SERVICE).toMatch(/@Cron\('40 8 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)/);
    expect(SERVICE).toMatch(/async announceUnmatched\(\)/);
  });

  it('through a keyed call, so the notification has a switch', () => {
    expect(SERVICE).toMatch(/createInAppFor\(\s*BOOKING_EVENT_UNMATCHED/);
  });

  it('and that switch exists on the Notification Center page', () => {
    expect(REGISTRY).toMatch(/key: 'booking_event_unmatched'/);
  });

  it('it cannot send without the notification module wired in', () => {
    expect(MODULE).toMatch(/NotificationModule/);
  });

  it('it says nothing on a quiet day', () => {
    expect(SERVICE).toMatch(/if \(!notice\) return 0;/);
  });

  it('and a failed send does not fail the job', () => {
    expect(SERVICE).toMatch(/\.catch\(\(\) => \{\}\)/);
  });
});

describe('an event whose first attempt died is not lost', () => {
  it('a row left at received is processed rather than reported as a duplicate', () => {
    expect(SERVICE).toMatch(/if \(existing\.status === 'received'\)/);
  });

  it('and it counts as waiting on a person', () => {
    const RULES = fs.readFileSync(api('integrations', 'booking', 'booking-events.rules.ts'), 'utf8');
    expect(RULES).toMatch(/NEEDS_ATTENTION[^=]*=\s*\['unmatched', 'failed', 'received'\]/);
  });

  it('the event is marked credited inside the agency transaction', () => {
    const tx = SERVICE.slice(SERVICE.indexOf('await this.prisma.$transaction(['), SERVICE.indexOf('this.agencyScore.calcScore'));
    expect(tx).toMatch(/bookingEvent\.update/);
  });
});
