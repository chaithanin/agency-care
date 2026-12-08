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

describe('the daily nudge', () => {
  it('runs once a day, in the business timezone (owner, 2026-10-30)', () => {
    // It ran every hour from 09:00 to 18:00 until the wave was measured: relaxing the field list
    // frees 196 of 532 deals and still leaves every seller holding one, so each would have been
    // buzzed ten times a day regardless. The cadence was the problem, not the field list.
    const at = SERVICE.indexOf('async runDealInfoNudge()');
    const decorators = SERVICE.slice(SERVICE.lastIndexOf('@Cron(', at), at);
    expect(decorators).toMatch(/@Cron\(NUDGE_CRON, \{ timeZone: 'Asia\/Bangkok' \}\)/);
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
    expect(entry.slice(0, 400)).toMatch(/when: '09:10 daily'/);
  });

  it('keeps business hours — now carried by the schedule, not by a guard inside it', () => {
    // The window used to be a runtime check because the cron fired every hour. A cron with a
    // fixed hour cannot fire at 03:00, so the check became a guard that could never refuse and
    // was removed rather than left to look like protection.
    const { NUDGE_HOUR } = require('../../src/deals/deal-completeness');
    expect(NUDGE_HOUR).toBeGreaterThanOrEqual(9);
    expect(NUDGE_HOUR).toBeLessThanOrEqual(18);
    expect(method).not.toMatch(/withinNudgeHours/);
    // the hour must still be Bangkok's, not the server's
    expect(method).toMatch(/timeZone: 'Asia\/Bangkok', hour: '2-digit', hour12: false/);
  });

  it('chases OPEN deals only, never a won or lost one', () => {
    // The test moved with the rule (2026-10-29): "open" and the where-clause now live in
    // deals/incomplete-deals.ts, shared with the Incomplete Deals summary so the page and this
    // job can never disagree about which deals they are talking about. Asserted at the source,
    // plus that this job calls it rather than writing its own.
    expect(method).toMatch(/openStageKeys\(stages\)/);
    expect(method).toMatch(/openDealWhere\(openKeys, \{ withSeller: true \}\)/);
    const shared = fs.readFileSync(repo('api', 'src', 'deals', 'incomplete-deals.ts'), 'utf8');
    expect(shared).toMatch(/\.filter\(\(s\) => !s\.isWon && !s\.isLost\)/);
    expect(shared).toMatch(/status: \{ in: openKeys \}/);
    expect(shared).toMatch(/deletedAt: null/);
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

  it('says in the log why it sent nothing, so silence is explained', () => {
    // was "every open deal is complete"; with a grace period there are three reasons for silence
    // and they are now reported apart (see "silence names its reason" below)
    expect(method).toMatch(/nothing due at \$\{hour\}:00/);
  });

  it('links to the filtered board, so the message is actionable in one tap', () => {
    expect(method).toMatch(/link: '\/deals\?missing=any'/);
  });
});

describe('the three-day grace', () => {
  it('nothing is chased on the run that first notices it', () => {
    // stamped and skipped, never stamped and sent in the same pass
    expect(method).toMatch(/if \(!d\.incompleteSince\) \{[\s\S]{0,200}?toStamp\.push\(d\.id\);[\s\S]{0,80}?continue;/);
  });

  it('only a stamp past the grace is chased, through the shared rule', () => {
    expect(method).toMatch(/if \(nudgeDue\(d\.incompleteSince, now\)\)/);
  });

  it('the clock STOPS when a deal is completed, so breaking it later starts a fresh grace', () => {
    expect(method).toMatch(/if \(d\.incompleteSince\) toClear\.push\(d\.id\)/);
    expect(method).toMatch(/data: \{ incompleteSince: null \}/);
  });

  it('the stamp is written in batches, not one update per deal', () => {
    expect(method.match(/booking\.updateMany/g)).toHaveLength(2);
    expect(method).toMatch(/where: \{ id: \{ in: toStamp \} \}, data: \{ incompleteSince: now \}/);
  });

  it('the clock is kept HERE, not on a dozen write paths that could each forget', () => {
    expect(method).toMatch(/maintain the grace clock/);
  });

  it('silence names its reason — "nothing sent" alone looks like a broken job', () => {
    const quiet = method.slice(method.indexOf('if (!due.length)'));
    expect(quiet).toMatch(/newly incomplete/);
    expect(quiet).toMatch(/completed/);
    expect(quiet).toMatch(/open deals checked/);
  });

  it('the column exists in the schema and in a migration, not only in code', () => {
    const schema = fs.readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
    expect(schema).toMatch(/incompleteSince\s+DateTime\?\s+@map\("incomplete_since"\)/);
    const prismaService = fs.readFileSync(repo('api', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(prismaService).toMatch(/ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "incomplete_since"/);
    // every migration block in this file logs that it is done; silence here is how one goes missing
    expect(prismaService).toMatch(/Deal incomplete-since column ready/);
  });
});

describe('the service worker already vibrates', () => {
  it('so no new client work was needed for the buzz', () => {
    const sw = fs.readFileSync(repo('web', 'public', 'sw.js'), 'utf8');
    // 2026-12-08: a due follow-up and a chat have their own pattern; everything else keeps the buzz
    expect(sw).toMatch(/vibrate: PATTERNS\[data\.ring\] \|\| \[200, 100, 200, 100, 200\]/);
  });
});
