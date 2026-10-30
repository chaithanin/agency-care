import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Open deals with no salesperson (owner, 2026-10-29: "ปิดช่องโหว่ดีลไม่มีเซล").
 *
 * The hourly incomplete-deal nudge chases a deal by messaging its seller, so it only looks at
 * deals that have one. "Salesperson" is itself one of the required fields, so a deal missing its
 * seller was never stamped, never chased, and in none of the counts — the one group that could not
 * fix itself. Found while building the Incomplete Deals summary, not reported by anybody, because
 * the only people who would notice were the people never being told.
 *
 * What is pinned here is that the gap stays closed and that closing it did not quietly create a
 * second definition of "open deal", or a second alarm clock.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = readFileSync(repo('api', 'src', 'notifications', 'reminder.service.ts'), 'utf8');
const REGISTRY = readFileSync(repo('api', 'src', 'notification-gate', 'registry.ts'), 'utf8');

const method = (() => {
  // from the decorator, not the signature: the schedule is part of what is being asserted
  const start = SERVICE.lastIndexOf('@Cron', SERVICE.indexOf('async runNoSellerDealAlert()'));
  const after = SERVICE.indexOf('async ', SERVICE.indexOf('async runNoSellerDealAlert()') + 10);
  return SERVICE.slice(start, after);
})();

describe('the gap the hourly nudge cannot cover', () => {
  it('asks for exactly the deals its sibling skips', () => {
    expect(method).toMatch(/\.\.\.openDealWhere\(openKeys\), saleId: null/);
    // the sibling's own filter, still in place, is what makes this one necessary
    expect(SERVICE).toMatch(/openDealWhere\(openKeys, \{ withSeller: true \}\)/);
  });

  it('uses the shared open-deal definition rather than a third copy', () => {
    expect(method).toMatch(/openStageKeys\(stages\)/);
    // the stage SELECT names those columns legitimately; what must not come back is the filter
    expect(method).not.toMatch(/!s\.isWon && !s\.isLost/);
    expect(method).not.toMatch(/deletedAt: null/);
  });

  it('needs no completeness check — the missing seller IS the missing field', () => {
    expect(method).not.toMatch(/missingDealFields/);
  });
});

describe('who is told, and how often', () => {
  it('managers, because a seller cannot take a deal that names nobody', () => {
    expect(method).toMatch(/role: \{ in: \['manager', 'super_admin', 'admin'\] \}, isActive: true/);
  });

  it('once a day, not hourly like its sibling', () => {
    expect(method).toMatch(/@Cron\('25 8 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)/);
    // assigning a seller is a decision, not something done in the minute a buzz arrives
    expect(method).not.toMatch(/withinNudgeHours|@Cron\('0 \* \* \* \*'/);
  });

  it('at a minute no other daily job already uses', () => {
    const times = [...REGISTRY.matchAll(/when: '(\d{2}:\d{2})/g)].map((m) => m[1]);
    expect(times.filter((t) => t === '08:25')).toHaveLength(1);
  });

  it('says so in the log when there is nothing to report, instead of going quiet', () => {
    // "nothing sent" on its own reads exactly like a broken job
    expect(method).toMatch(/nothing to report — every open deal has a salesperson/);
  });

  it('and says so when there are deals but nobody to tell', () => {
    expect(method).toMatch(/and no manager to tell/);
  });
});

describe('it is a notification like every other one here', () => {
  it('has a keyed switch somebody can turn off', () => {
    expect(method).toMatch(/notifEnabled\(this\.prisma, 'deal_no_seller'\)/);
    expect(REGISTRY).toMatch(/key: 'deal_no_seller'/);
  });

  it('is registered with what it is, when it runs and who it goes to', () => {
    const entry = REGISTRY.slice(REGISTRY.indexOf("key: 'deal_no_seller'"));
    const line = entry.slice(0, entry.indexOf('}),'));
    expect(line).toMatch(/when: '08:25'/);
    expect(line).toMatch(/to: 'Manager · Admin · Super admin'/);
    expect(line).toMatch(/channels: \['In-app'\]/);
    expect(line).toMatch(/description: '[^']{40,}'/);
  });

  it('goes through the in-app gate, so the master switch still stops it', () => {
    expect(method).toMatch(/this\.inAppCreateMany\(/);
    expect(method).not.toMatch(/this\.prisma\.inAppNotification\.create/);
  });

  it('survives its own failure like every other cron here', () => {
    expect(method).toMatch(/@CatchCron\(\)/);
  });
});

describe('the message tells a manager what to do about it', () => {
  it('names the count, not just that something is wrong', () => {
    expect(method).toMatch(/\$\{deals\.length\} open deal/);
  });

  it('names deals, and caps the list rather than printing two thousand', () => {
    expect(method).toMatch(/deals\.slice\(0, 3\)/);
    expect(method).toMatch(/… and \$\{deals\.length - 3\} more/);
  });

  it('says how long the oldest has waited, counted from the data not from a guess', () => {
    expect(method).toMatch(/orderBy: \{ createdAt: 'asc' \}/);
    expect(method).toMatch(/The oldest has been waiting \$\{age\}/);
  });

  it('says plainly that nothing else is chasing these', () => {
    expect(method).toMatch(/Nobody is reminded about these until someone is assigned/);
  });

  it('links somewhere that shows them', () => {
    expect(method).toMatch(/link: '\/reports\?section=incomplete-deals'/);
  });
});
