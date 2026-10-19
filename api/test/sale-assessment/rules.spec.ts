/**
 * Sale Assessment — the rules (FRS 2026-10-19 "Sale Assessment & Complaint Management").
 *
 * The two things these tests exist to hold still:
 *
 *   · A DRAFT NEVER COUNTS, and the count always travels with the average. "5.0" from one rating
 *     and "4.6" from forty are different statements, and the FRS closes on exactly that risk —
 *     a single number making an agency look better or worse than the evidence supports.
 *   · THE SELLER CANNOT BE FORGED. Sale Owner comes from the signed-in user; a seller may change
 *     their own draft and nothing else; a reviewer's decision is not editable by the seller.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  ASSESSMENT_REVIEW_ROLES, ASSESSMENT_STATUSES, CATEGORY_ADMIN_ROLES, COUNTED_STATUSES,
  DEFAULT_CATEGORIES, SUBJECT_TYPES, averageByCategory, averageBySubject, averageRating,
  canManageCategories, canReview, categoriesFor, dashboardTotals, editError, isCounted,
  isSubjectType, ratingError, saveError, submitError, visibilityFilter,
} from '../../src/sale-assessment/sale-assessment.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const SERVICE = SRC('sale-assessment', 'sale-assessment.service.ts');
const CONTROLLER = SRC('sale-assessment', 'sale-assessment.controller.ts');
const ATTACH = SRC('attachments', 'attachments.rules.ts');
const MIGRATION = SRC('prisma', 'prisma.service.ts');
const APP = SRC('app.module.ts');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

const CATS = DEFAULT_CATEGORIES.map((c) => ({ ...c, isActive: true }));

describe('a rating is whole stars, 1 to 5, checked on the server', () => {
  it('takes 1 through 5', () => {
    for (const n of [1, 2, 3, 4, 5]) expect(ratingError(n)).toBeNull();
  });

  it('refuses 0 and 6', () => {
    expect(ratingError(0)).toBe('A rating is from 1 to 5');
    expect(ratingError(6)).toBe('A rating is from 1 to 5');
  });

  it('refuses half a star', () => {
    expect(ratingError(4.5)).toBe('A rating is whole stars, from 1 to 5');
  });

  it('refuses what is not a number at all', () => {
    for (const v of ['4', null, undefined, {}, NaN, Infinity]) {
      expect(ratingError(v)).toBe('A rating is needed, from 1 to 5');
    }
  });

  it('and the column refuses it too, so one layer being wrong is not enough', () => {
    expect(MIGRATION).toContain('CHECK ("rating" BETWEEN 1 AND 5)');
  });
});

describe('the subject is a customer or an agency', () => {
  it('those two and nothing else', () => {
    expect(SUBJECT_TYPES).toEqual(['customer', 'agency']);
    expect(isSubjectType('customer')).toBe(true);
    expect(isSubjectType('agency')).toBe(true);
    for (const v of ['agent', 'person', 'employee', '', null]) expect(isSubjectType(v)).toBe(false);
  });

  it('no agent table was invented for it', () => {
    // The owner's decision on 2026-10-19: there is no agent-as-a-person in the database, and
    // adding one would have meant somebody maintaining a roster for a rating to hang on.
    expect(SCHEMA).not.toContain('model AgencyAgent');
    expect(SCHEMA).not.toContain('model SaleComplaint');
  });

  it('and the reason is written where the next person will look', () => {
    expect(SCHEMA).toContain('no agent as a person');
  });
});

describe('the headings follow the kind of subject (FR-03)', () => {
  it('a customer is not asked about commission', () => {
    const keys = categoriesFor(CATS, 'customer').map((c) => c.key);
    expect(keys).not.toContain('payment_commission');
    expect(keys).toContain('seriousness');
  });

  it('an agency is not asked how serious it is about buying', () => {
    const keys = categoriesFor(CATS, 'agency').map((c) => c.key);
    expect(keys).toContain('payment_commission');
    expect(keys).not.toContain('seriousness');
  });

  it('both get the shared ones, in the order an administrator set', () => {
    const order = categoriesFor(CATS, 'agency').map((c) => c.key);
    expect(order[0]).toBe('professionalism');
    expect(order[order.length - 1]).toBe('other');
  });

  it('a retired heading disappears from the form', () => {
    const retired = CATS.map((c) => (c.key === 'communication' ? { ...c, isActive: false } : c));
    expect(categoriesFor(retired, 'customer').map((c) => c.key)).not.toContain('communication');
  });

  it('only an administrator may change them', () => {
    expect(CATEGORY_ADMIN_ROLES).toEqual(['admin', 'super_admin']);
    expect(canManageCategories('manager')).toBe(false);
    expect(canManageCategories('admin')).toBe(true);
  });
});

describe('what stops an assessment being saved', () => {
  const ok = { subjectType: 'agency', subjectId: 'ag-1', category: 'professionalism', rating: 4 };

  it('a complete one saves', () => {
    expect(saveError(ok, CATS)).toBeNull();
  });

  it('no subject chosen', () => {
    expect(saveError({ ...ok, subjectType: undefined }, CATS)).toBe('Choose whether this is a customer or an agency');
    expect(saveError({ ...ok, subjectId: '   ' }, CATS)).toBe('Choose who is being assessed');
  });

  it('a heading that does not apply to this subject is NAMED, not dropped', () => {
    const err = saveError({ ...ok, subjectType: 'customer', category: 'payment_commission' }, CATS);
    expect(err).toBe('"payment_commission" is not an assessment heading for a customer');
  });

  it('a status nobody defined', () => {
    expect(saveError({ ...ok, status: 'approved' }, CATS)).toBe('That is not an assessment status');
    for (const s of ASSESSMENT_STATUSES) expect(saveError({ ...ok, status: s }, CATS)).toBeNull();
  });
});

describe('sending a draft', () => {
  it('needs a rating and a heading', () => {
    expect(submitError({ status: 'draft', rating: 4, category: 'professionalism' })).toBeNull();
    expect(submitError({ status: 'draft', rating: null, category: 'professionalism' }))
      .toBe('A rating is needed, from 1 to 5');
    expect(submitError({ status: 'draft', rating: 4, category: null })).toBe('Choose an assessment heading before sending');
  });

  it('happens once', () => {
    expect(submitError({ status: 'submitted', rating: 4, category: 'professionalism' }))
      .toBe('This assessment has already been sent');
  });
});

describe('the seller cannot be forged, and a sent assessment is somebody else’s evidence', () => {
  it('Sale Owner is taken from the signed-in user, never the body', () => {
    expect(SERVICE).toContain('saleOwnerId: user.id');
    expect(SERVICE).toContain('never from the body (FRS §8.3)');
  });

  it('a seller may change their own draft', () => {
    expect(editError({ userId: 'u1', role: 'sales' }, { saleOwnerId: 'u1', status: 'draft' })).toBeNull();
  });

  it('but not after sending it', () => {
    expect(editError({ userId: 'u1', role: 'sales' }, { saleOwnerId: 'u1', status: 'submitted' }))
      .toBe('This assessment has been sent and can no longer be changed');
  });

  it('and never somebody else’s', () => {
    expect(editError({ userId: 'u2', role: 'sales' }, { saleOwnerId: 'u1', status: 'draft' }))
      .toBe('You can only change your own assessments');
  });

  it('a reviewer may touch any of them', () => {
    for (const role of ASSESSMENT_REVIEW_ROLES) {
      expect(editError({ userId: 'x', role }, { saleOwnerId: 'u1', status: 'reviewed' })).toBeNull();
    }
  });

  it('reviewing is for a manager and above, checked on the permanent role', () => {
    expect(ASSESSMENT_REVIEW_ROLES).toEqual(['admin', 'super_admin', 'manager']);
    for (const role of ['sales', 'closer', 'support', 'agency_user', '']) expect(canReview(role)).toBe(false);
    expect(SERVICE).toContain('String(user.role ?? \'\')');
    expect(SERVICE).not.toContain('user.activeRole');
  });
});

describe('a seller sees their own, a reviewer sees everything (FRS §8.8)', () => {
  it('narrows a seller to themselves', () => {
    expect(visibilityFilter({ userId: 'u1', role: 'sales' })).toEqual({ saleOwnerId: 'u1' });
  });

  it('and does not narrow a reviewer', () => {
    expect(visibilityFilter({ userId: 'u1', role: 'manager' })).toEqual({});
  });

  it('a seller cannot widen it with a query parameter', () => {
    // the filter is spread first and the saleOwnerId query is applied only for a reviewer
    expect(SERVICE).toContain('q.saleOwnerId && canReview(this.actorRole(user))');
  });
});

describe('a draft never counts, and the count travels with the average', () => {
  const rows = [
    { rating: 5, status: 'reviewed' },
    { rating: 4, status: 'submitted' },
    { rating: 1, status: 'draft' },      // must not drag the average down
  ];

  it('the average is of submitted work only', () => {
    expect(averageRating(rows)).toEqual({ average: 4.5, count: 2 });
  });

  it('which statuses count is stated, not implied', () => {
    expect(COUNTED_STATUSES).toEqual(['submitted', 'under_review', 'reviewed']);
    expect(isCounted('draft')).toBe(false);
    expect(isCounted(null)).toBe(false);
  });

  it('nothing to average is null, never zero', () => {
    // 0 would read as a bad score; null reads as no score, which is the truth
    expect(averageRating([])).toEqual({ average: null, count: 0 });
    expect(averageRating([{ rating: 3, status: 'draft' }])).toEqual({ average: null, count: 0 });
  });

  it('one five-star rating is 5.0 FROM ONE, and the one is returned', () => {
    expect(averageRating([{ rating: 5, status: 'submitted' }])).toEqual({ average: 5, count: 1 });
  });

  it('a rating with no number does not count as a zero', () => {
    expect(averageRating([{ rating: null, status: 'submitted' }, { rating: 4, status: 'submitted' }]))
      .toEqual({ average: 4, count: 1 });
  });
});

describe('the dashboard counts what it claims (FRS §5)', () => {
  const rows = [
    { rating: 5, status: 'reviewed', subjectType: 'agency', subjectId: 'a1', category: 'professionalism' },
    { rating: 3, status: 'submitted', subjectType: 'agency', subjectId: 'a1', category: 'communication' },
    { rating: 2, status: 'under_review', subjectType: 'customer', subjectId: 'c1', category: 'communication' },
    { rating: 1, status: 'draft', subjectType: 'agency', subjectId: 'a2', category: 'communication' },
  ];

  it('total is every assessment, drafts included — it answers "how much work is in here"', () => {
    expect(dashboardTotals(rows).total).toBe(4);
  });

  it('pending review is what a manager still has to look at', () => {
    expect(dashboardTotals(rows).pendingReview).toBe(2);
  });

  it('the average excludes the draft and reports its own count', () => {
    const t = dashboardTotals(rows);
    expect(t.average).toBeCloseTo(3.33, 2);
    expect(t.ratedCount).toBe(3);
  });

  it('per subject, worst first, and a draft-only subject does not appear at all', () => {
    const by = averageBySubject(rows);
    expect(by.map((b) => b.subjectId)).toEqual(['c1', 'a1']);
    expect(by[1]).toMatchObject({ subjectId: 'a1', average: 4, count: 2 });
  });

  it('per heading, worst first — "what do people keep marking down?"', () => {
    const by = averageByCategory(rows);
    expect(by[0]).toMatchObject({ category: 'communication', average: 2.5, count: 2 });
  });

  it('open complaints come from help requests, not from a second table', () => {
    expect(SERVICE).toContain("category: 'complaint'");
    expect(SERVICE).toContain("status: { notIn: ['completed', 'cancelled', 'rejected'] }");
  });
});

describe('it reuses what the system already has', () => {
  it('the complaint half stays on HelpRequest', () => {
    expect(SERVICE).toContain('this.db.helpRequest');
    expect(SCHEMA).not.toContain('model SaleComplaint');
  });

  it('evidence goes in the governed attachment table, which records the uploader', () => {
    expect(ATTACH).toContain("'sale_assessment'");
    // a help request keeps its OWN uploader (reversed in phase 2): it already had one with an
    // auth-checked download, and two ways to attach a file to one record is worse than one
    expect(ATTACH).not.toContain("'help_request',");
  });

  it('the audit trail keeps the old value as well as the new (FR-06)', () => {
    expect(SERVICE).toContain('before: { rating: before.rating');
    expect(SERVICE).toContain('after: { rating: row.rating');
  });

  it('no person is created for a subject — only its id and name are stored (FRS §7)', () => {
    expect(SERVICE).toContain('private async subjectName');
    expect(SERVICE).not.toContain('customerLead.create');
    expect(SERVICE).not.toContain('agency.create');
  });

  it('dates use the shared half-open range helper', () => {
    expect(SERVICE).toContain("from '../common/day-range'");
    expect(SERVICE).toContain('endOfDayExclusive');
  });

  it('and the module is registered', () => {
    expect(APP).toContain('SaleAssessmentModule');
    expect(MIGRATION).toContain('Sale assessment tables ready');
  });
});

describe('the API surface', () => {
  it('the lookup, the history and the dashboard are all there (FR-01/06, §5)', () => {
    expect(CONTROLLER).toContain("@Get('lookup')");
    expect(CONTROLLER).toContain("@Get('history/:subjectType/:subjectId')");
    expect(CONTROLLER).toContain("@Get('dashboard')");
  });

  it('submit and review are their own steps, so "saved" is never "sent"', () => {
    expect(CONTROLLER).toContain("@Patch(':id/submit')");
    expect(CONTROLLER).toContain("@Patch(':id/review')");
  });

  it('and the review route is fenced for a manager and above', () => {
    const i = CONTROLLER.indexOf("@Patch(':id/review')");
    expect(CONTROLLER.slice(Math.max(0, i - 200), i)).toContain("@Roles('admin', 'super_admin', 'manager')");
  });
});

/**
 * The dashboard page (FRS §5), and the SLA decision.
 *
 * The owner kept the existing SLA on 2026-10-19 — "ใช้ของเดิม urgent 30 นาที" — so §6's
 * business-hours SLA and admin-configurable thresholds were NOT built. What was worth doing was
 * making the screen say which kind of time it means, since §6 raised the question.
 */
describe('the dashboard shows no average without its denominator', () => {
  const DASH = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'AssessmentDashboardPage.tsx'), 'utf8');

  it('the Score component refuses to print a number on its own', () => {
    expect(DASH).toContain('from {count} rating');
    expect(DASH).toContain("No ratings yet");
  });

  it('every one of the four tiles is there (§5)', () => {
    for (const tile of ['Total assessments', 'Waiting for review', 'Average rating', 'Open complaints']) {
      expect(DASH).toContain(tile);
    }
  });

  it('the tiles say which of them counts drafts and which does not', () => {
    expect(DASH).toContain('drafts included');
    expect(DASH).toContain('drafts excluded');
  });

  it('open complaints are labelled as not a rating', () => {
    expect(DASH).toContain('not a rating');
  });

  it('the filters §5 asks for are there', () => {
    for (const f of ['From', 'To', 'Subject', 'Heading']) expect(DASH).toContain(`label="${f}"`);
  });

  it('and the CSV carries the count, not averages alone', () => {
    expect(DASH).toContain("['Type', 'Subject', 'Average', 'Ratings']");
  });
});

describe('the SLA was left exactly as it was (owner, 2026-10-19)', () => {
  const HELP = SRC('help-request', 'help-request.service.ts');
  const DIALOG = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'RequestHelpDialog.tsx'), 'utf8');

  it('the live thresholds are untouched', () => {
    expect(HELP).toContain("{ low: 24 * 60, normal: 8 * 60, high: 2 * 60, urgent: 30 }");
  });

  it('nothing was built for working hours or holidays', () => {
    expect(HELP).not.toContain('businessHours');
    expect(HELP).not.toContain('workingHour');
  });

  it('but the screen now says what kind of time it is', () => {
    expect(DIALOG).toContain('clock time, not working hours');
  });
});
