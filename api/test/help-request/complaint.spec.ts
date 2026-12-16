/**
 * Complaints on the help request (FRS 2026-10-19 FR-04/FR-07, owner: "map ของเดิม แล้วทำ Phase 2").
 *
 * The thing these tests exist to protect is the FRS's hardest point: WHAT A SELLER REPORTED AND
 * WHAT A MANAGER FOUND ARE DIFFERENT FACTS. An allegation must not quietly become a finding, so
 * the outcome is its own field, set only by a manager, recorded with who and when, and absent
 * until somebody decides. A complaint can be decided while the work it calls for is still running.
 *
 * And the mapping: the FRS names five statuses, the request has had seven since before this
 * module existed, and the owner chose to map rather than add — adding would have changed the
 * meaning of tickets open right now.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  ABANDONED_STATUSES, COMPLAINT_OUTCOMES, COMPLAINT_SUBJECTS, FRS_STATUS_MAP, OUTCOME_LABEL,
  OUTCOME_ROLES, canSetOutcome, complaintCreateError, complaintStage, isComplaintOutcome,
  isComplaintSubject, outcomeError,
} from '../../src/help-request/complaint.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const SERVICE = SRC('help-request', 'help-request.service.ts');
const CONTROLLER = SRC('help-request', 'help-request.controller.ts');
const MIGRATION = SRC('prisma', 'prisma.service.ts');
const ATTACH = SRC('attachments', 'attachments.rules.ts');
const PAGE = WEB('pages', 'HelpRequestsPage.tsx');
const DIALOG = WEB('components', 'RequestHelpDialog.tsx');
const LAYOUT = WEB('components', 'Layout.tsx');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

const yesterday = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);

describe('a complaint needs a party and the date it happened', () => {
  const base = { category: 'complaint', complaintSubject: 'agency', agencyId: 'ag-1', incidentDate: yesterday() };

  it('a complete one is accepted', () => {
    expect(complaintCreateError(base)).toBeNull();
  });

  it('nothing is required of any other category', () => {
    // a request for closing assistance has no party and no incident
    expect(complaintCreateError({ category: 'closing_assistance' })).toBeNull();
    expect(complaintCreateError({ category: 'payment' })).toBeNull();
  });

  it('the party must be said to be a customer or an agency', () => {
    expect(complaintCreateError({ ...base, complaintSubject: undefined }))
      .toBe('Say whether the complaint is about a customer or an agency');
    expect(complaintCreateError({ ...base, complaintSubject: 'agent' }))
      .toBe('Say whether the complaint is about a customer or an agency');
  });

  it('and the id that goes with it must be there', () => {
    expect(complaintCreateError({ ...base, agencyId: undefined }))
      .toBe('Choose the agency the complaint is about');
    expect(complaintCreateError({ category: 'complaint', complaintSubject: 'customer', incidentDate: yesterday() }))
      .toBe('Choose the customer the complaint is about');
  });

  it('a complaint about a customer does not read the agency id', () => {
    // the party is named by saying WHICH existing id is the subject, so the two cannot disagree
    expect(complaintCreateError({
      category: 'complaint', complaintSubject: 'customer', agencyId: 'ag-1', incidentDate: yesterday(),
    })).toBe('Choose the customer the complaint is about');
  });

  it('the incident date is asked for in words that say it is not the report date', () => {
    expect(complaintCreateError({ ...base, incidentDate: undefined }))
      .toBe('When did it happen? The incident date is not the date you are reporting it');
  });

  it('it has to be a date, and not a future one', () => {
    expect(complaintCreateError({ ...base, incidentDate: 'last tuesday' })).toBe('The incident date is not a date');
    const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    expect(complaintCreateError({ ...base, incidentDate: nextWeek })).toBe('The incident date cannot be in the future');
  });

  it('today is allowed, which is the common case', () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(complaintCreateError({ ...base, incidentDate: today })).toBeNull();
  });

  it('and the subject list is those two only', () => {
    expect(COMPLAINT_SUBJECTS).toEqual(['customer', 'agency']);
    expect(isComplaintSubject('agency')).toBe(true);
    expect(isComplaintSubject('employee')).toBe(false);
  });
});

describe('the finding is a manager’s, and it is not the report', () => {
  const open = { category: 'complaint', status: 'in_progress' };

  it('three findings, and inconclusive is one of them on purpose', () => {
    // without it, an unprovable case gets filed as "unsubstantiated", which reads as "the seller
    // was wrong" - and that is how people stop reporting
    expect(COMPLAINT_OUTCOMES).toEqual(['substantiated', 'unsubstantiated', 'inconclusive']);
    expect(isComplaintOutcome('inconclusive')).toBe(true);
    expect(isComplaintOutcome('probably true')).toBe(false);
  });

  it('every finding has words a person can read', () => {
    for (const o of COMPLAINT_OUTCOMES) expect(OUTCOME_LABEL[o].length).toBeGreaterThan(20);
  });

  it('a manager and above may record one', () => {
    expect(OUTCOME_ROLES).toEqual(['manager', 'admin', 'super_admin']);
    for (const role of ['manager', 'admin', 'super_admin']) expect(canSetOutcome(role)).toBe(true);
  });

  it('a closer may not — handling a request is not deciding one', () => {
    expect(canSetOutcome('closer')).toBe(false);
    expect(outcomeError('closer', open, 'substantiated'))
      .toBe('Only a manager, administrator or super admin can record the outcome of a complaint');
  });

  it('nor may a seller', () => {
    expect(canSetOutcome('sales')).toBe(false);
    expect(canSetOutcome('')).toBe(false);
    expect(canSetOutcome(null)).toBe(false);
  });

  it('only a complaint has one', () => {
    expect(outcomeError('manager', { category: 'payment', status: 'in_progress' }, 'substantiated'))
      .toBe('Only a complaint has an outcome');
  });

  it('it is one of the three words, never free text', () => {
    expect(outcomeError('manager', open, 'mostly true'))
      .toBe('The outcome is substantiated, unsubstantiated or inconclusive');
    expect(outcomeError('manager', open, '')).toBe('The outcome is substantiated, unsubstantiated or inconclusive');
  });

  it('a complaint nobody will decide cannot be given one', () => {
    for (const status of ABANDONED_STATUSES) {
      expect(outcomeError('manager', { category: 'complaint', status }, 'substantiated'))
        .toBe(`This complaint was ${status} and will not be decided`);
    }
  });

  it('a valid finding on an open complaint passes', () => {
    expect(outcomeError('manager', open, 'inconclusive')).toBeNull();
    expect(outcomeError('admin', { category: 'complaint', status: 'completed' }, 'substantiated')).toBeNull();
  });

  it('the column refuses anything else too', () => {
    expect(MIGRATION).toContain("CHECK (\"outcome\" IS NULL OR \"outcome\" IN ('substantiated','unsubstantiated','inconclusive'))");
  });
});

describe('the FRS’s five statuses are MAPPED onto the seven we store', () => {
  it('the map is written down once', () => {
    const frs = FRS_STATUS_MAP.map((m) => m.frs);
    expect(frs).toEqual(['Submitted', 'Under Review', 'Need More Information', 'Reviewed', 'Resolved / Closed']);
  });

  it('Submitted, Under Review and Need More Information are stored statuses', () => {
    expect(FRS_STATUS_MAP[0].stored).toEqual(['pending']);
    expect(FRS_STATUS_MAP[1].stored).toEqual(['accepted', 'in_progress']);
    expect(FRS_STATUS_MAP[2].stored).toEqual(['waiting']);
  });

  it('"Reviewed" is NOT a status — it is an outcome having been recorded', () => {
    expect(FRS_STATUS_MAP[3].stored).toEqual([]);
    expect(FRS_STATUS_MAP[3].note).toContain('an outcome has been recorded');
  });

  it('so a decided complaint whose action is still running says both', () => {
    expect(complaintStage('in_progress', 'substantiated')).toBe('Reviewed · action in progress');
  });

  it('and a closed one says whether it was ever decided', () => {
    expect(complaintStage('completed', 'substantiated')).toBe('Reviewed · Closed');
    expect(complaintStage('completed', null)).toBe('Closed');
  });

  it('the undecided stages read in the FRS’s words', () => {
    expect(complaintStage('pending')).toBe('Submitted');
    expect(complaintStage('accepted')).toBe('Under Review');
    expect(complaintStage('in_progress')).toBe('Under Review');
    expect(complaintStage('waiting')).toBe('Need More Information');
  });

  it('cancelled and rejected say so rather than borrowing a stage', () => {
    expect(complaintStage('cancelled')).toBe('Cancelled');
    expect(complaintStage('rejected')).toBe('Rejected');
  });

  it('no status was added to the live set', () => {
    expect(SERVICE).toContain("export const HELP_STATUSES = ['pending', 'accepted', 'in_progress', 'waiting', 'completed', 'cancelled', 'rejected']");
  });

  it('and the page spells the same mapping, so screen and server agree', () => {
    expect(PAGE).toContain("if (status === 'waiting') return 'Need More Information'");
    expect(PAGE).toContain("return 'Reviewed · action in progress'");
  });
});

describe('it is one module, not a second complaint system', () => {
  it('no complaint table was created', () => {
    expect(SCHEMA).not.toContain('model SaleComplaint');
    expect(SCHEMA).not.toContain('sale_complaints');
  });

  it('six columns went onto the request instead', () => {
    for (const col of ['complaint_subject', 'incident_date', 'outcome_note', 'outcome_by_id', 'outcome_at']) {
      expect(MIGRATION).toContain(`ADD COLUMN IF NOT EXISTS "${col}"`);
    }
  });

  it('the SLA, the priorities and the event trail are the ones already there', () => {
    expect(SERVICE).toContain('SLA_MINUTES');
    expect(SERVICE).toContain('addEvent');
  });

  it('and Complaint Management is this page filtered, not a new one (FRS §2)', () => {
    expect(LAYOUT).toContain("to: '/help-requests?category=complaint'");
    expect(PAGE).toContain("params.category = categoryFilter");
  });
});

describe('evidence records who attached it (FR-05)', () => {
  it('the uploader comes from the signed-in user, not the list the page sent', () => {
    expect(SERVICE).toContain('sanitizeAttachments(dto.attachments, user.id)');
    expect(SERVICE).toContain('uploadedById: uploadedById ?? null');
  });

  it('and the request keeps ONE uploader, not two', () => {
    // help_request was added to the governed allowlist and then taken back out: it already has an
    // uploader with an auth-checked download, and two ways to attach a file to one record is worse
    expect(ATTACH).toContain("'sale_assessment',");
    expect(ATTACH).not.toContain("'help_request',");
    expect(ATTACH).toContain('NOT help_request');
  });
});

describe('the report and the finding are shown apart', () => {
  it('a complaint with no finding says so, rather than reading as established', () => {
    expect(PAGE).toContain('No finding recorded yet');
    expect(PAGE).toContain('what was reported, not what has been');
  });

  it('the finding names who recorded it and when', () => {
    expect(PAGE).toContain('Recorded by {detail.outcomeByName');
  });

  it('recording a finding does not close the complaint', () => {
    expect(PAGE).toContain('does not close the complaint');
  });

  it('the seller is told their words are a report, when they write them', () => {
    expect(DIALOG).toContain('What you write is your report');
  });

  it('the incident date and the report date are shown as two dates', () => {
    expect(PAGE).toContain('Happened {formatDate(detail.incidentDate)}');
    expect(PAGE).toContain('reported {formatDate(detail.createdAt)}');
  });
});

describe('the route is fenced', () => {
  it('a manager and above, at the route and again in the service', () => {
    const i = CONTROLLER.indexOf("@Patch(':id/outcome')");
    expect(i).toBeGreaterThan(0);
    expect(CONTROLLER.slice(Math.max(0, i - 300), i)).toContain("@Roles('manager', 'admin', 'super_admin')");
    expect(SERVICE).toContain('const problem = outcomeError(role,');
  });

  it('and the audit keeps the previous finding as well as the new one', () => {
    expect(SERVICE).toContain('before: { outcome: req.outcome ?? null }');
  });
});

/**
 * Over SLA, on the complaint page (FRS §5; owner, 2026-10-19: "เอาไปไว้หน้า Complaint Management").
 *
 * Placed there rather than on the Assessment Dashboard on purpose: an overdue complaint shown next
 * to a star average would put back together the two things the whole spec asks to keep apart.
 */
describe('the over-SLA count lives on the complaint page', () => {
  it('the counters can be scoped to one category', () => {
    // #40 (2026-12-16) added the From–To days after the category; the category is still the second argument
    expect(SERVICE).toContain('async dashboard(user: RequestUser, category?: string, days: { from?: string; to?: string } = {})');
    expect(SERVICE).toContain('if (category && HELP_CATEGORIES.includes(category as never)) scope.category = category');
    expect(CONTROLLER).toContain("@Query('category') category?: string");
  });

  it('an unknown category is ignored rather than returning nothing', () => {
    // the guard is the category list itself, so a typo cannot silently zero every tile
    expect(SERVICE).toContain('HELP_CATEGORIES.includes(category as never)');
  });

  it('over SLA means open AND past the deadline, not merely past it', () => {
    expect(SERVICE).toContain("status: { in: OPEN }, slaDueAt: { lt: new Date() }");
  });

  it('and there is a count of complaints still owed a finding', () => {
    expect(SERVICE).toContain("category: 'complaint', status: { in: OPEN }, outcome: null");
  });

  it('both tiles show only on the complaint view', () => {
    expect(PAGE).toContain('{isComplaintView && <Widget label="Over SLA"');
    expect(PAGE).toContain('{isComplaintView && <Widget label="No finding yet"');
  });

  it('and NOT on the rating dashboard, which is the point', () => {
    const DASH = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AssessmentDashboardPage.tsx'), 'utf8');
    expect(DASH).not.toContain('Over SLA');
  });

  it('the page says which kind of time the deadline is measured in', () => {
    expect(PAGE).toContain('clock time');
  });

  it('the counters follow the view, so Complaint Management counts complaints', () => {
    // #40: the dates chosen ride along with the category
    expect(PAGE).toContain("params: { ...days, ...(categoryFilter ? { category: categoryFilter } : {}) }");
  });
});

/**
 * The list obeys the filter too, not just the counters.
 *
 * Shipped broken on 2026-10-19 and caught on the live page straight after the cutover: the page
 * sent `?category=complaint`, the DASHBOARD honoured it and the LIST did not, so Complaint
 * Management showed "0 complaints" above a table of every help request in the system. A page that
 * disagrees with itself is worse than one that shows too much, because the reader cannot tell
 * which half to believe.
 */
describe('Complaint Management lists complaints, not everything', () => {
  it('the list takes a category', () => {
    expect(SERVICE).toContain('limit?: string; category?: string }');
    expect(SERVICE).toContain("if (q.category && HELP_CATEGORIES.includes(q.category as never)) where.category = q.category");
  });

  it('the route passes it through', () => {
    expect(CONTROLLER).toContain("@Query('category') category?: string,");
    // #40 passes the From–To days through beside it
    expect(CONTROLLER).toContain('return this.svc.list(user, { status, mine, agencyId, limit, category, from, to });');
  });

  it('an unknown category is ignored rather than returning an empty page', () => {
    // same guard as the counters: a typo must not look like "there are no complaints"
    const i = SERVICE.indexOf('where.category = q.category');
    expect(SERVICE.slice(Math.max(0, i - 160), i)).toContain('HELP_CATEGORIES.includes');
  });

  it('and the counters use the same guard, so the two halves cannot disagree again', () => {
    const uses = SERVICE.split('HELP_CATEGORIES.includes(').length - 1;
    expect(uses).toBeGreaterThanOrEqual(3); // create's validation, the counters, the list
  });
});
