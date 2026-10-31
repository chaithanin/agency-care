import { readFileSync } from 'fs';
import { join } from 'path';
import { META_API_VERSION, countLeads, parseAccounts, pickResult } from '../../src/marketing-report/meta-ads.client';

/**
 * Live figures from Meta for the Marketing Report (owner, 2026-10-30: "ต่อ Meta API").
 *
 * The report has read a committed snapshot since it was built. This connects it to the source —
 * and ships BEFORE the credential exists, because the fallback means nothing waits on one.
 *
 * Two risks are pinned here. The first is the credential: SureMDM has been failing hourly for
 * weeks on an expired password, and the lesson was a latch, not a retry. The second is quieter —
 * the figures must keep meaning what the page already means by them, or the report changes its
 * categories on the day it goes live and nobody can tell a real change from a mapping change.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const CLIENT = readFileSync(repo('api', 'src', 'marketing-report', 'meta-ads.client.ts'), 'utf8');
const SYNC = readFileSync(repo('api', 'src', 'marketing-report', 'meta-ads.sync.ts'), 'utf8');
const SERVICE = readFileSync(repo('api', 'src', 'marketing-report', 'marketing-report.service.ts'), 'utf8');
const CONTROLLER = readFileSync(repo('api', 'src', 'marketing-report', 'marketing-report.controller.ts'), 'utf8');
const PAGE = readFileSync(repo('web', 'src', 'pages', 'MarketingReportPage.tsx'), 'utf8');
const DEPLOY = readFileSync(repo('deploy.ps1'), 'utf8');

describe('which accounts, and under which names', () => {
  it('reads label=id pairs, with or without the act_ prefix', () => {
    expect(parseAccounts('Victoria=act_123,Harmonia=456')).toEqual([
      { label: 'Victoria', id: '123' },
      { label: 'Harmonia', id: '456' },
    ]);
  });

  it('ignores anything that is not a pair rather than inventing an account', () => {
    expect(parseAccounts('Victoria=123,,rubbish,=456,GTG=')).toEqual([{ label: 'Victoria', id: '123' }]);
    expect(parseAccounts(undefined)).toEqual([]);
    expect(parseAccounts('')).toEqual([]);
  });

  it('the labels are configured, not taken from Meta — people rename ad accounts', () => {
    expect(CLIENT).toMatch(/account LABELS are ours/);
  });
});

describe('the figures keep meaning what the page already means by them', () => {
  it('produces the same result-type strings the snapshot used', () => {
    // `resultBucket()` in the web util folds exactly these into the five groups the report shows
    expect(pickResult([{ action_type: 'leadgen.other', value: '4' }]))
      .toEqual({ resultType: 'actions:leadgen.other', results: 4 });
    expect(pickResult([{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '7' }]))
      .toEqual({ resultType: 'actions:onsite_conversion.messaging_conversation_started_7d', results: 7 });
    expect(pickResult([{ action_type: 'post_engagement', value: '120' }]))
      .toEqual({ resultType: 'actions:post_engagement', results: 120 });
  });

  it('a video goal keeps its un-prefixed name, as the snapshot had it', () => {
    expect(pickResult([{ action_type: 'video_thruplay_watched_actions', value: '900' }]))
      .toEqual({ resultType: 'video_thruplay_watched_actions', results: 900 });
  });

  it('prefers a lead over an engagement when a row carries both', () => {
    const r = pickResult([
      { action_type: 'post_engagement', value: '500' },
      { action_type: 'leadgen.other', value: '3' },
    ]);
    expect(r).toEqual({ resultType: 'actions:leadgen.other', results: 3 });
  });

  it('says `reach` when there is nothing to count, and `mixed` when nothing is recognised', () => {
    // neither is a measured zero dressed up as a result
    expect(pickResult([])).toEqual({ resultType: 'reach', results: 0 });
    expect(pickResult(undefined)).toEqual({ resultType: 'reach', results: 0 });
    expect(pickResult([{ action_type: 'something_new', value: '5' }])).toEqual({ resultType: 'mixed', results: 0 });
  });

  it('counts form leads separately, because the report shows both', () => {
    expect(countLeads([{ action_type: 'leadgen.other', value: '2' }, { action_type: 'onsite_conversion.lead_grouped', value: '3' }])).toBe(5);
    expect(countLeads([{ action_type: 'post_engagement', value: '99' }])).toBe(0);
    expect(countLeads(undefined)).toBe(0);
  });
});

describe('the request asks for days, not a total', () => {
  it('time_increment=1, or every chart would plot one bar', () => {
    expect(CLIENT).toMatch(/time_increment=1/);
  });

  it('follows Meta’s paging, or a month comes back truncated', () => {
    expect(CLIENT).toMatch(/body\.paging\?\.next/);
    expect(CLIENT).toMatch(/while \(url\)/);
  });

  it('pins the API version rather than floating on the newest', () => {
    expect(META_API_VERSION).toMatch(/^v\d+\.\d+$/);
    expect(CLIENT).toMatch(/Pinned, not floating/);
  });
});

describe('the credential cannot turn into SureMDM', () => {
  it('does nothing at all until it is given a token and accounts', () => {
    expect(CLIENT).toMatch(/get connected\(\): boolean \{ return !!this\.token && this\.accounts\.length > 0; \}/);
    expect(SYNC).toMatch(/if \(!this\.client\.connected\)/);
  });

  it('latches on Meta’s expired-token code instead of asking again every morning', () => {
    expect(CLIENT).toMatch(/err\?\.code === 190/);
    expect(CLIENT).toMatch(/tokenRejectedWhy = why/);
    expect(SYNC).toMatch(/if \(this\.client\.tokenRejected\)/);
  });

  it('and says that only a deploy applies a replacement', () => {
    expect(CLIENT).toMatch(/Cloud Run reads secrets only when an instance starts/);
  });

  it('every outcome is logged, including "not configured"', () => {
    // "nothing happened", "nothing was supposed to happen" and "something broke quietly" are the
    // three a silent job cannot tell apart
    expect(SYNC).toMatch(/not configured — set META_ADS_TOKEN/);
    expect(SYNC).toMatch(/Meta ads sync: \$\{rows\} row\(s\)/);
    expect(SYNC).toMatch(/Meta ads sync failed/);
  });
});

describe('it runs hourly inside office hours', () => {
  // Owner, 31 Oct 2026: "ทำตอน 9.00-18.00 ชั่วโมงละครั้ง". It used to be a single 06:40 run, which
  // answered "what did yesterday cost"; hourly answers "what is today costing", which is the
  // question somebody adjusting a campaign at noon actually has.
  it('on the hour from 09:00 to 18:00 Bangkok, and not through the night', () => {
    expect(SYNC).toMatch(/@Cron\('0 9-18 \* \* \*', \{ timeZone: 'Asia\/Bangkok' \}\)/);
    expect(SYNC).not.toMatch(/@Cron\('40 6 \* \* \*'/);
  });

  it('the hours are a RANGE, so it is ten runs and not one', () => {
    // `'0 9 * * *'` would also look like "09:00 hourly" at a glance and run once a day. The range
    // is the whole point of the change, so it is asserted rather than eyeballed.
    const expr = /@Cron\('([^']+)'[^)]*\)\s*\n\s*@CatchCron\(\)\s*\n\s*async scheduled\(\)/.exec(SYNC);
    expect(expr).not.toBeNull();
    const [minute, hour] = (expr as RegExpExecArray)[1].split(' ');
    expect(minute).toBe('0');
    expect(hour).toBe('9-18');
    const [from, to] = hour.split('-').map(Number);
    expect(to - from + 1).toBe(10);
  });

  it('and the timezone is named, because the server is on UTC', () => {
    // Without it, "9-18" would be 16:00-01:00 Bangkok — the hours nobody is adjusting a campaign in.
    expect(SYNC).toMatch(/async scheduled/);
    const block = SYNC.slice(0, SYNC.indexOf('async scheduled'));
    expect(block.slice(block.lastIndexOf('@Cron('))).toContain("timeZone: 'Asia/Bangkok'");
  });
});

describe('it re-reads a window, because Meta restates recent days', () => {
  it('a window, not just yesterday', () => {
    expect(SYNC).toMatch(/const since = bangkokDay\(-\(days - 1\)\)/);
    expect(SYNC).toMatch(/META_SYNC_DAYS/);
  });

  it('upserts rather than deleting first — the report reads this table while the sync runs', () => {
    // Asserted on the CALL, not on the words: the file's own comment explains why it is not
    // `createMany` + delete, so searching the text for those names matched the prose and failed
    // a correct implementation. Third time this trap has caught me; the shape is always the same.
    expect(SYNC).toMatch(/this\.prisma\.metaAdInsight\.upsert\(/);
    expect(SYNC).not.toMatch(/this\.prisma\.metaAdInsight\.(deleteMany|createMany)\(/);
  });
});

describe('nothing waits on the credential', () => {
  it('the report prefers live rows and falls back to the snapshot', () => {
    expect(SERVICE).toMatch(/return \(await this\.live\(\)\) \?\? \{ \.\.\.SNAPSHOT, live: false \}/);
    expect(SERVICE).toMatch(/if \(!rows\.length\) return null/);
  });

  it('and the page says which of the two it is showing', () => {
    expect(PAGE).toMatch(/<AlertTitle>Live from Meta<\/AlertTitle>/);
    expect(PAGE).toMatch(/<AlertTitle>These figures are a snapshot<\/AlertTitle>/);
    expect(PAGE).toMatch(/snap\.live \? \(/);
  });

  it('the leads half is NOT claimed as live — it comes from a sheet, not from Meta', () => {
    expect(SERVICE).toMatch(/leads: SNAPSHOT\.leads/);
    expect(PAGE).toMatch(/leads register below is still a snapshot/);
  });

  it('the token is an optional secret, so a deploy without it still works', () => {
    expect(DEPLOY).toMatch(/"META_ADS_TOKEN" = @\("agency-meta-ads-token"\)/);
    const optional = DEPLOY.slice(DEPLOY.indexOf('$OPTIONAL_SECRETS'), DEPLOY.indexOf('foreach ($envName in $REQUIRED_SECRETS'));
    expect(optional).toMatch(/META_ADS_TOKEN/);
  });

  it('and deploy.ps1 says how to switch it on without pasting a token anywhere', () => {
    expect(DEPLOY).toMatch(/never paste a token into this file or into chat/);
    expect(DEPLOY).toMatch(/--data-file=token\.txt/);
  });
});

describe('who may read it and who may pull it', () => {
  it('marketing can now read the report (owner, 2026-10-30)', () => {
    expect(CONTROLLER).toMatch(/@Roles\('admin', 'super_admin', 'manager', 'marketing'\)/);
  });

  it('but only an admin may spend API quota and rewrite the table', () => {
    const sync = CONTROLLER.slice(CONTROLLER.indexOf("@Post('sync')") - 120);
    expect(sync.slice(0, 260)).toMatch(/@Roles\('admin', 'super_admin'\)/);
  });
});
