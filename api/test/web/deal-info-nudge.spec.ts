import * as fs from 'fs';
import * as path from 'path';

/**
 * The hourly deal-information reminder (owner, 2026-10-26).
 *
 * A cron that sends notifications is the one place where getting it wrong is expensive in a way
 * tests normally cannot see: it goes to real phones, hourly. These pin the four things that make it
 * tolerable — a switch, business hours, one message per person, and open deals only.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const SERVICE = fs.readFileSync(repo('api', 'src', 'notifications', 'reminder.service.ts'), 'utf8');
const REGISTRY = fs.readFileSync(repo('api', 'src', 'notification-gate', 'registry.ts'), 'utf8');

const method = (() => {
  const start = SERVICE.indexOf('async runDealInfoNudge()');
  expect(start).toBeGreaterThan(-1);
  const rest = SERVICE.slice(start + 1);
  const next = /\n {2}@Cron\(/.exec(rest);
  expect(next).not.toBeNull();
  return rest.slice(0, next!.index);
})();

describe('the hourly nudge', () => {
  it('runs hourly, in the business timezone', () => {
    const at = SERVICE.indexOf('async runDealInfoNudge()');
    const decorators = SERVICE.slice(SERVICE.lastIndexOf('@Cron(', at), at);
    expect(decorators).toMatch(/@Cron\('0 \* \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)/);
    // a cron that throws must not take the scheduler down with it
    expect(decorators).toMatch(/@CatchCron\(\)/);
  });

  it('has an admin switch, checked before anything else', () => {
    expect(method).toMatch(/notifEnabled\(this\.prisma, 'deal_info_incomplete'\)/);
    const gate = method.indexOf("notifEnabled(this.prisma, 'deal_info_incomplete')");
    expect(gate).toBeLessThan(method.indexOf('booking.findMany'));
  });

  it('is registered, so the switch actually appears on the settings page', () => {
    expect(REGISTRY).toMatch(/key: 'deal_info_incomplete'/);
    const entry = REGISTRY.slice(REGISTRY.indexOf("key: 'deal_info_incomplete'"));
    expect(entry.slice(0, 400)).toMatch(/when: 'Every hour, 09:00–18:00'/);
  });

  it('keeps business hours — hourly all night is an alarm clock, not a reminder', () => {
    expect(method).toMatch(/withinNudgeHours\(hour\)/);
    const check = method.indexOf('withinNudgeHours(hour)');
    expect(check).toBeLessThan(method.indexOf('booking.findMany'));
    // the hour must be Bangkok's, not the server's
    expect(method).toMatch(/timeZone: 'Asia\/Bangkok', hour: '2-digit', hour12: false/);
  });

  it('chases OPEN deals only, never a won or lost one', () => {
    expect(method).toMatch(/\.filter\(\(s\) => !s\.isWon && !s\.isLost\)/);
    expect(method).toMatch(/status: \{ in: openKeys \}/);
  });

  it('sends ONE message per seller, not one per deal', () => {
    expect(method).toMatch(/const bySeller = new Map/);
    expect(method).toMatch(/for \(const \[userId, items\] of bySeller\)/);
    // exactly one in-app create and one push inside that loop
    const loop = method.slice(method.indexOf('for (const [userId, items] of bySeller)'));
    expect(loop.match(/inAppCreate\(/g)).toHaveLength(1);
    expect(loop.match(/push\.sendToUser\(/g)).toHaveLength(1);
  });

  it('asks for a phone buzz, which the service worker turns into a vibration', () => {
    expect(method).toMatch(/requireInteraction: true/);
  });

  it('reads the ONE definition of complete, rather than listing fields again', () => {
    expect(method).toMatch(/missingDealFields\(d as never/);
    expect(SERVICE).toMatch(/from '\.\.\/deals\/deal-completeness'/);
  });

  it('says in the log when everything is complete, so silence is explained', () => {
    expect(method).toMatch(/every open deal is complete — nothing sent/);
  });

  it('links to the filtered board, so the message is actionable in one tap', () => {
    expect(method).toMatch(/link: '\/deals\?missing=any'/);
  });
});

describe('the service worker already vibrates', () => {
  it('so no new client work was needed for the buzz', () => {
    const sw = fs.readFileSync(repo('web', 'public', 'sw.js'), 'utf8');
    expect(sw).toMatch(/vibrate: \[/);
  });
});
