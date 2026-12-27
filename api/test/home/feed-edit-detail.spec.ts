import * as fs from 'fs';
import * as path from 'path';
import {
  auditTitle, namedFields, officeVisitContext, splitAuditChanges, visitValueText, VISIT_FIELD_LABEL,
} from '../../src/home/feed-detail.rules';
import { labelFromKey, prettyValue } from '../../src/home/pretty-value';

/**
 * The owner's screenshot of 2026-12-27: Ice saved an office visit's report, the Home feed card
 * opened a window titled "update Office visit", and every one of its nine "What changed" rows read
 * "— → —". The edit had kept the names of the fields and none of their values.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => fs.readFileSync(repo(...p), 'utf8');

const label = (f: string) => VISIT_FIELD_LABEL[f] || labelFromKey(f);
const pretty = (f: string, v: unknown) => visitValueText(f, v, prettyValue);

/** The row behind the screenshot, as office-visit.service wrote it until 2026-12-27. */
const SCREENSHOT_ROW = {
  changes: ['note', 'result', 'problemHelp', 'nextPlanStatus', 'nextAction', 'nextVisitDate', 'nextVisitTime', 'interestedProjects', 'interestedQuota'],
};

describe('the detail window of an edit says nothing it does not know', () => {
  it('the screenshot row: no "— → —" rows, the nine fields named instead', () => {
    const { changes, named } = splitAuditChanges(SCREENSHOT_ROW.changes, {}, {}, SCREENSHOT_ROW, label, pretty);
    expect(changes).toEqual([]);
    expect(named).toEqual([
      'Note', 'Result', 'Problem / help', 'Next plan status', 'Next action', 'Next visit date',
      'Next visit time', 'Interested projects', 'Interested quota',
    ]);
  });

  it('a field filled in for the first time is a row with its new value', () => {
    const { changes, named } = splitAuditChanges(['note', 'nextPlanStatus'],
      { note: null, nextPlanStatus: null }, { note: 'Talked about the price', nextPlanStatus: 'in_progress' }, {}, label, pretty);
    expect(named).toEqual([]);
    expect(changes).toEqual([
      { field: 'note', label: 'Note', before: '—', after: 'Talked about the price' },
      { field: 'nextPlanStatus', label: 'Next plan status', before: '—', after: 'In progress' },
    ]);
  });

  it('a cleared field is still a row: it had a value', () => {
    const { changes } = splitAuditChanges(['result'], { result: 'Will book' }, { result: null }, {}, label, pretty);
    expect(changes).toEqual([{ field: 'result', label: 'Result', before: 'Will book', after: '—' }]);
  });

  it('CONTROL: a value kept at the top of the row (the checklist) is still read', () => {
    const top = { changes: ['checklist'], checklist: { brochure: true, contract: false } };
    const { changes, named } = splitAuditChanges(top.changes, {}, {}, top, labelFromKey, (_f, v) => prettyValue(v));
    expect(named).toEqual([]);
    expect(changes[0].after).toBe('Brochure (1 of 2)');
  });

  it('the title is the card\'s, not "update Office visit"', () => {
    expect(auditTitle('update', 'office_visit')).toBe('Updated an office visit');
    expect(auditTitle('create', 'booking')).toBe('Added a booking');
    expect(auditTitle('delete', 'agency_location')).toBe('Deleted an agency location');
  });
});

describe('an office visit opens with the visit itself', () => {
  const visit = {
    visitNo: 'OV-0042', customerName: 'Sky Thai Property Co.,Ltd.', customerPhone: null, status: 'completed',
    location: 'office', locationDetail: null, meetingMode: 'marina_office', customerKind: null, broughtCustomer: 'yes',
    note: 'Came to see the new project', result: 'Interested in two units', problemHelp: 'Needs the price list in Thai',
    feedback: '', nextAction: 'Send the price list', nextPlanStatus: 'planned', nextVisitDate: new Date('2026-12-30T00:00:00Z'),
    nextVisitTime: '14:00', interestedProjects: ['The Title', 'Utopia'], interestedQuota: 'Foreign Quota',
  };

  it('every report field the form asks for, in words', () => {
    const c = officeVisitContext(visit, { name: 'Sky Thai Property Co.,Ltd.', code: 'AG-7' }, 'Ice', 3);
    expect(c).toMatchObject({
      'Visit no.': 'OV-0042', Agency: 'Sky Thai Property Co.,Ltd.', 'Agency code': 'AG-7', Sales: 'Ice',
      Status: 'Completed', Where: 'Office', 'Meeting mode': 'Marina office', 'Brought customer': 'Yes',
      Note: 'Came to see the new project', Result: 'Interested in two units', 'Problem / help': 'Needs the price list in Thai',
      'Next plan status': 'Planned', 'Next action': 'Send the price list', 'Next visit': '2026-12-30 14:00',
      'Interested projects': 'The Title, Utopia', 'Interested quota': 'Foreign Quota', Photos: '3',
    });
  });

  it('leaves out what was not filled in, and never prints undefined or null', () => {
    const c = officeVisitContext({ customerName: 'Walk-in', status: 'checked_in' }, null, null, 0);
    expect(c).toEqual({ Customer: 'Walk-in', Agency: '—', Sales: '—', Status: 'Checked in', Where: '—', Photos: 'None' });
    expect(JSON.stringify(c)).not.toMatch(/undefined|null/);
  });

  it('free text is never reworded, only short-list keys are', () => {
    expect(visitValueText('note', 'in_progress', prettyValue)).toBe('in_progress');
    expect(visitValueText('nextPlanStatus', 'in_progress', prettyValue)).toBe('In progress');
    expect(visitValueText('purpose', 'agency_no_appointment', prettyValue)).toBe('Agency without Appointment');
  });
});

describe('every office visit edit opens the same way (the owner chose it in a preview, 2026-12-27)', () => {
  it('the fields it updated, by their form names, each once', () => {
    expect(namedFields(SCREENSHOT_ROW.changes, label)).toEqual([
      'Note', 'Result', 'Problem / help', 'Next plan status', 'Next action', 'Next visit date',
      'Next visit time', 'Interested projects', 'Interested quota',
    ]);
    expect(namedFields(['saleIds', 'saleId', 'agencyId'], label)).toEqual(['Sales', 'Agency']);
  });
});

describe('wired where it is used', () => {
  const home = read('api', 'src', 'home', 'home.service.ts');
  const visits = read('api', 'src', 'office-visit', 'office-visit.service.ts');
  const dialog = read('web', 'src', 'components', 'FeedDetailDialog.tsx');

  it('an office visit edit is named field by field, then the visit: never a before/after row', () => {
    // Done on a visit writes `status: completed`; it is named too, like every other visit edit
    expect(home).toMatch(/const \{ changes, named \} = isVisit\s*\? \{ changes: \[\], named: namedFields\(fields,/);
    // and nothing the row carried ("Note: photo added") stands in for the visit's own details
    expect(home).toMatch(/if \(isVisit\) break;/);
  });

  it('the visit edit itself writes what it always wrote (the visit holds the values)', () => {
    expect(visits).toContain("void this.audit.log(userId, 'update', 'office_visit', id, { changes: changed });");
  });

  it('the detail of an edit names what it cannot show, and opens the visit', () => {
    const au = home.slice(home.indexOf("if (prefix === 'au')"), home.indexOf('const loaders: Record<string, () => Promise<any>> = {'));
    expect(au).toContain('splitAuditChanges(');
    expect(au).toContain('changedFields: named');
    expect(au).toContain('title: auditTitle(a.action, a.entity)');
    expect(au).toContain('link = `/office-visits?open=${a.entityId}`');
    expect(au).toContain('officeVisitContext(');
    // the old rows, one per field whatever was kept, are gone
    expect(au).not.toMatch(/fields\.map\(\(f\) => \(\{/);
  });

  it('the visit\'s own card and an edit of it read the same fields', () => {
    expect(home.match(/select: OV_DETAIL_SELECT/g)).toHaveLength(2);
    expect(home.match(/officeVisitContext\(/g)).toHaveLength(2);
  });

  it('the window shows the named fields and a first value without "— →"', () => {
    expect(dialog).toContain('changedFields?: string[]');
    expect(dialog).toContain("'Fields updated'");
    expect(dialog).toContain("c.before !== '—'");
  });
});
