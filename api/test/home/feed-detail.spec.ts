import * as fs from 'fs';
import * as path from 'path';
import {
  FEED_DETAIL_PREFIXES,
  checkinGpsLabel,
  officeVisitPurposeLabel,
} from '../../src/home/feed.rules';

const SERVICE = path.join(__dirname, '..', '..', 'src', 'home', 'home.service.ts');
const source = fs.readFileSync(SERVICE, 'utf8');

/**
 * The bug this file exists for: the feed emitted eight id prefixes and feedDetail()
 * handled three, so clicking an office visit, a check-in, a visit report, a booking
 * or a deposit always answered "No extra detail for this item". Nothing failed loudly —
 * each row looked fine until someone clicked it.
 */
describe('home feed — every emitted kind can be opened', () => {
  /** `id: \`ov-${o.id}\`` → 'ov' */
  const emitted = [...new Set(
    [...source.matchAll(/id:\s*`([a-z_]+)-\$\{/g)].map((m) => m[1]),
  )].sort();

  /** keys of the `loaders` record, plus the 'au' branch handled before it */
  const handled = (() => {
    const start = source.indexOf('const loaders: Record<string, () => Promise<any>> = {');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('const found = await loaders[prefix]', start));
    const keys = [...body.matchAll(/^      ([a-z_]+): async \(\) => \{/gm)].map((m) => m[1]);
    return [...new Set([...keys, ...(source.includes("if (prefix === 'au')") ? ['au'] : [])])].sort();
  })();

  it('the feed emits the prefixes we think it does', () => {
    expect(emitted).toEqual(['ann', 'au', 'bk', 'ci', 'cr', 'dep', 'ov', 'task', 'vr']);
  });

  it('every prefix the feed emits has a detail handler', () => {
    const missing = emitted.filter((p) => !handled.includes(p));
    expect(missing).toEqual([]);
  });

  it('no handler exists for a prefix the feed never emits', () => {
    const orphan = handled.filter((p) => !emitted.includes(p));
    expect(orphan).toEqual([]);
  });

  it('FEED_DETAIL_PREFIXES matches both sides, so a new kind cannot ship half-done', () => {
    expect([...FEED_DETAIL_PREFIXES].sort()).toEqual(emitted);
    expect([...FEED_DETAIL_PREFIXES].sort()).toEqual(handled);
  });

  it('every handler reads its row by the id in the feed item', () => {
    // a loader that forgets `where: { id }` would answer about the wrong record
    const start = source.indexOf('const loaders: Record<string, () => Promise<any>> = {');
    const body = source.slice(start, source.indexOf('const found = await loaders[prefix]', start));
    const blocks = body.split(/^      [a-z_]+: async \(\) => \{/m).slice(1);
    expect(blocks).toHaveLength(FEED_DETAIL_PREFIXES.length - 1); // 'au' is handled above the map
    for (const b of blocks) expect(b).toMatch(/where:\s*\{\s*id\s*\}/);
  });
});

describe('office visit purpose label', () => {
  it('reads the keys the app actually stores', () => {
    // the old table only knew walk_in/appointment/payment/document/inspection/other,
    // none of which an office visit has ever been saved with
    expect(officeVisitPurposeLabel('agency_no_appointment')).toBe('Agency without Appointment');
    expect(officeVisitPurposeLabel('agency_appointment')).toBe('Agency with Appointment');
    expect(officeVisitPurposeLabel('old_customer')).toBe('Walk-in Customer');
    expect(officeVisitPurposeLabel('new_agency')).toBe('New Agency Visit');
    expect(officeVisitPurposeLabel('direct_call')).toBe('Direct Call');
  });

  it('joins the comma-separated entry type and purposes', () => {
    expect(officeVisitPurposeLabel('agency_no_appointment,buy_condo'))
      .toBe('Agency without Appointment · Buy condo');
    expect(officeVisitPurposeLabel('old_customer, sign_contract , collect_cheque'))
      .toBe('Walk-in Customer · Sign Contract · Collect Cheque');
  });

  it('resolves legacy keys from older records', () => {
    expect(officeVisitPurposeLabel('walk_in')).toBe('Old Customer');
    expect(officeVisitPurposeLabel('agency_brings')).toBe('Agency with Appointment');
    expect(officeVisitPurposeLabel('agency')).toBe('Agency without Appointment');
  });

  it('shows an unknown key as it stands instead of hiding it', () => {
    expect(officeVisitPurposeLabel('something_new')).toBe('something_new');
  });

  it('is empty — not the word undefined — when nothing was recorded', () => {
    expect(officeVisitPurposeLabel(null)).toBe('');
    expect(officeVisitPurposeLabel(undefined)).toBe('');
    expect(officeVisitPurposeLabel('')).toBe('');
    expect(officeVisitPurposeLabel(' , ')).toBe('');
  });

  it('agrees with the labels the office visit screens show', () => {
    const web = fs.readFileSync(
      path.join(__dirname, '..', '..', '..', 'web', 'src', 'api', 'officeVisits.ts'), 'utf8');
    for (const key of ['agency_no_appointment', 'new_agency', 'sign_contract', 'collect_cheque']) {
      const label = officeVisitPurposeLabel(key);
      expect(web).toContain(`key: '${key}', label: '${label}'`);
    }
  });
});

describe('check-in GPS wording', () => {
  it('explains the status instead of printing the enum', () => {
    expect(checkinGpsLabel('ok')).toBe('Inside the agency radius');
    expect(checkinGpsLabel('outside')).toBe('Outside the agency radius');
    expect(checkinGpsLabel('no_gps')).toBe('No coordinates recorded');
    expect(checkinGpsLabel('mock')).toBe('Mock location detected');
  });

  it('falls back to withinRadius for rows saved before gpsStatus existed', () => {
    expect(checkinGpsLabel(null, true)).toBe('Inside the agency radius');
    expect(checkinGpsLabel(null, false)).toBe('Outside the agency radius');
    expect(checkinGpsLabel(null, null)).toBe('—');
  });

  it('keeps an unrecognised status visible', () => {
    expect(checkinGpsLabel('weird_new_state')).toBe('weird_new_state');
  });
});
