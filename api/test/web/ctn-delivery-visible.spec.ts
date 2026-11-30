import * as fs from 'fs';
import * as path from 'path';

/**
 * A status written for an operator has to reach one.
 *
 * `ctn-outbox.service.ts` has parked exhausted events as `dead_letter` since it was built, and its
 * own header said the event "is parked as `dead_letter` for an operator, never dropped and never
 * retried forever". The word was written in exactly one place in the repository and read in none:
 * no endpoint returned it, no page in web/src mentioned the outbox, and nothing could send a
 * parked event again. An agency change that never reached CTN Booking sat in the table
 * permanently, and the only sign was a line in the Cloud Run log.
 *
 * This is the same shape as the SureMDM banner: the server knew, and the screen never asked.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const SERVICE = fs.readFileSync(api('integration', 'ctn-outbox.service.ts'), 'utf8');
const CONTROLLER = fs.readFileSync(api('integration', 'integration.controller.ts'), 'utf8');
const REGISTRY = fs.readFileSync(api('notification-gate', 'registry.ts'), 'utf8');
const PAGE = fs.readFileSync(web('pages', 'CtnDeliveryPage.tsx'), 'utf8');
const SETTINGS = fs.readFileSync(web('pages', 'SettingsPage.tsx'), 'utf8');
const APP = fs.readFileSync(web('App.tsx'), 'utf8');

describe('the parked events are reachable', () => {
  it('the status endpoint says whether anything has given up, not only what is wired', () => {
    expect(CONTROLLER).toMatch(/queue: await this\.outbox\.queueSummary\(\)/);
  });

  it('there is an endpoint that lists them', () => {
    expect(CONTROLLER).toMatch(/@Get\('outbox\/stuck'\)/);
  });

  it('there is an endpoint that queues them again', () => {
    expect(CONTROLLER).toMatch(/@Post\('outbox\/retry'\)/);
  });

  it('both are limited to the people who can act on them', () => {
    // the list carries agency ids and raw upstream errors
    const stuck = CONTROLLER.slice(CONTROLLER.indexOf("@Get('outbox/stuck')") - 120);
    const retry = CONTROLLER.slice(CONTROLLER.indexOf("@Post('outbox/retry')") - 200);
    // manager named since RolesGuard stopped letting manager through every @Roles (2026-11-30)
    expect(stuck).toMatch(/@Roles\('admin', 'manager', 'super_admin'\)/);
    expect(retry).toMatch(/@Roles\('admin', 'manager', 'super_admin'\)/);
  });
});

describe('a screen actually asks', () => {
  it('the page reads the queue and the stuck list', () => {
    expect(PAGE).toMatch(/'\/integration\/ctn\/status'/);
    expect(PAGE).toMatch(/'\/integration\/ctn\/outbox\/stuck'/);
  });

  it('the page can send them again', () => {
    expect(PAGE).toMatch(/'\/integration\/ctn\/outbox\/retry'/);
  });

  it('it is routed, so the link in the notification lands somewhere', () => {
    expect(APP).toMatch(/path="\/ctn-delivery"/);
    expect(SERVICE).toMatch(/'\/ctn-delivery'/);
  });

  it('it is reachable without knowing the URL', () => {
    expect(SETTINGS).toMatch(/href="\/ctn-delivery"/);
  });

  it('leads with the consequence rather than the status name', () => {
    expect(PAGE).toMatch(/stopped trying to reach CTN/);
    expect(PAGE).not.toMatch(/>dead_letter</);
  });

  it('distinguishes retrying from given up, so a backoff does not read as a fault', () => {
    expect(PAGE).toMatch(/retrying/);
    expect(PAGE).toMatch(/gave up/);
  });
});

describe('somebody is told without having to look', () => {
  it('the sweep announces events that give up', () => {
    expect(SERVICE).toMatch(/announceStuck\(parked, parkReason\)/);
  });

  it('through a keyed call, so the notification has a switch', () => {
    expect(SERVICE).toMatch(/createInAppFor\(\s*CTN_DELIVERY_STUCK/);
  });

  it('and that switch exists on the Notification Center page', () => {
    expect(REGISTRY).toMatch(/key: 'ctn_delivery_stuck'/);
    expect(REGISTRY).toMatch(/'Integrations'/);
  });

  it('once per sweep rather than once per event', () => {
    // an outage parks everything due at once
    const sweep = SERVICE.slice(SERVICE.indexOf('async sweep('), SERVICE.indexOf('private async deliver'));
    expect([...sweep.matchAll(/announceStuck\(/g)]).toHaveLength(1);
    expect(sweep).toMatch(/if \(parked > 0\)/);
  });
});

describe('the service no longer loses the outcome it needs', () => {
  it('delivery reports whether the event was parked, not just whether it failed', () => {
    expect(SERVICE).toMatch(/Promise<\{ ok: boolean; parked: boolean; reason\?: string \}>/);
  });

  it('fail() answers whether this one gave up', () => {
    expect(SERVICE).toMatch(/const exhausted = permanent \|\| attempts >= MAX_ATTEMPTS;/);
    expect(SERVICE).toMatch(/return exhausted;/);
  });
});
