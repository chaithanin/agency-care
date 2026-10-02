import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { EmployeeBodyDto, MasterItemDto, RoleMigrationApplyDto } from '../people/people.dto';
import { AnnouncementDto, InteractDto } from '../announcement/announcement.dto';
import { BroadcastBodyDto, BroadcastTemplateDto } from '../broadcast/broadcast.dto';
import { AiSummaryDto, ConversationLogDto } from '../conversation-log/conversation-log.dto';
import { CreateExpenseDto, ExpenseDecisionDto, UpdateExpenseDto } from '../expenses/expenses.dto';
import { CreateEvaluationDto, UpdateEvaluationDto } from '../evaluations/evaluations.dto';
import { BulkCalculateDto, CreateAgencyScoreDto, UpdateAgencyScoreDto } from '../agency-scores/agency-scores.dto';

/**
 * #13.3 batch 1 (owner, 2026-09-29) — the request shapes, run through the SAME ValidationPipe
 * settings as main.ts (whitelist + transform + forbidNonWhitelisted).
 *
 * Each "the web's own payload" case is copied from what the page actually sends. If one of these
 * fails, a real screen would start answering 400 — that is the risk this change has to rule out.
 */

const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
const check = (cls: new () => object, body: unknown) => pipe.transform(body, { type: 'body', metatype: cls });
const ok = async (cls: new () => object, body: unknown) => expect(check(cls, body)).resolves.toBeDefined();
const refused = async (cls: new () => object, body: unknown) => expect(check(cls, body)).rejects.toBeInstanceOf(BadRequestException);

describe('People', () => {
  it('the web’s own payloads pass', async () => {
    await ok(MasterItemDto, { name: 'Sales' });                                   // add department / zone
    await ok(MasterItemDto, { name: 'Closer', departmentId: 'dep1' });            // add position
    await ok(MasterItemDto, { name: 'Closer', departmentId: '' });                // position moved to "no department"
    await ok(RoleMigrationApplyDto, {});                                          // Roles page → apply
    await ok(EmployeeBodyDto, {                                                   // Add Employee dialog, as sent
      existingUserId: '', email: 'a@b.co', password: 'secret1', systemRole: 'staff',
      photoUrl: '', code: 'S01', name: 'Nick', nickname: '', phone: '', lineUserId: '',
      departmentId: 'd1', positionId: 'p1', zoneId: '', teamId: '', reportsToId: '',
      isActive: true, permissions: { deals: true, reports: false },
    });
  });

  it('missing required fields still reach the service, which answers with its `missing` list', async () => {
    await ok(EmployeeBodyDto, { email: '', password: '', name: '' });
    await ok(MasterItemDto, {});
  });

  it('an account role that does not exist is refused (it used to be cast straight in)', async () => {
    await refused(EmployeeBodyDto, { systemRole: 'god_mode' });
    for (const r of ['super_admin', 'admin', 'manager', 'staff', 'read_only', 'agency_user']) await ok(EmployeeBodyDto, { systemRole: r });
  });

  it('permissions must be true/false values', async () => {
    await refused(EmployeeBodyDto, { permissions: { deals: 'yes' } });
    await refused(EmployeeBodyDto, { permissions: ['deals'] });
  });

  it('unknown fields and wrong types are refused', async () => {
    await refused(MasterItemDto, { name: 'x', hacked: 1 });
    await refused(MasterItemDto, { name: 123 });
    await refused(MasterItemDto, { sortOrder: 'abc' });
    await ok(MasterItemDto, { sortOrder: '3' });
    await refused(RoleMigrationApplyDto, { userIds: 'u1' });
  });
});

describe('Announcements', () => {
  const FORM = {
    title: 'Townhall', category: 'company_news', summary: undefined, content: '<p>Hi</p>',
    coverImage: undefined, attachments: [{ url: 'https://x/y.pdf', name: 'y.pdf' }], linkUrl: undefined,
    audienceType: 'role', audienceRoles: ['staff'], priority: 'important', requireAck: true, isPinned: false,
    publishAt: '2026-10-01T09:30', expiredAt: undefined,
  };

  it('the web’s own payloads pass', async () => {
    await ok(AnnouncementDto, FORM);
    await ok(InteractDto, { kind: 'like' });
    await ok(InteractDto, { kind: 'comment', message: 'Nice' });
  });

  it('a clearing edit (empty or null dates) passes', async () => {
    await ok(AnnouncementDto, { publishAt: '', expiredAt: null });
  });

  it('bad values are refused', async () => {
    await refused(AnnouncementDto, { ...FORM, category: 'spam' });
    await refused(AnnouncementDto, { ...FORM, priority: 'nuclear' });
    await refused(AnnouncementDto, { ...FORM, audienceType: 'everyone' });
    await refused(AnnouncementDto, { ...FORM, publishAt: 'tomorrow' });
    await refused(AnnouncementDto, { ...FORM, attachments: [{ name: 'no url' }] });
    await refused(AnnouncementDto, { ...FORM, status: 'published' });     // publishing has its own endpoint
    await refused(AnnouncementDto, { ...FORM, createdById: 'someone' });
    await refused(InteractDto, { kind: 'delete' });
  });

  it('an older saved attachment with extra keys can still be sent back on edit', async () => {
    await ok(AnnouncementDto, { attachments: [{ url: 'https://x/y.pdf', name: 'y.pdf', size: 123 }] });
  });
});

describe('Broadcasts', () => {
  const PAGE_FORM = {  // BroadcastPage save(), recurring
    title: 'Promo', type: 'promotion', priority: 'normal', content: 'Hello', imageUrl: undefined,
    buttons: [{ label: 'Open', url: 'https://x' }], recipientType: 'all', recipientIds: [],
    scheduleType: 'recurring', scheduledAt: undefined, recurringFreq: 'weekly', recurringTime: '08:30',
    recurringDay: 1, recurringUntil: '2026-12-31T00:00:00.000Z', approvalRequired: false,
    audienceType: 'custom', audienceFilter: { contactTypes: ['customer'], language: 'Eng' }, includeUnclassified: false,
  };
  const WIZARD = {     // BroadcastWizard submit()
    title: 'News', type: 'news', priority: 'high', content: 'Hi', imageUrl: undefined, buttons: [],
    scheduleType: 'scheduled', scheduledAt: '2026-10-01T02:30:00.000Z', approvalRequired: true,
    recipientType: 'all', recipientIds: [], audienceType: 'all', audienceFilter: undefined, includeUnclassified: false,
  };

  it('the web’s own payloads pass', async () => {
    await ok(BroadcastBodyDto, PAGE_FORM);
    await ok(BroadcastBodyDto, WIZARD);
    await ok(BroadcastTemplateDto, { name: 'Weekly', type: 'news', content: 'x', buttons: [] });
  });

  it('status, approval and counters can no longer be set through create/edit', async () => {
    await refused(BroadcastBodyDto, { ...WIZARD, status: 'approved' });
    await refused(BroadcastBodyDto, { ...WIZARD, approvedById: 'u1' });
    await refused(BroadcastBodyDto, { ...WIZARD, approvedAt: '2026-10-01' });
    await refused(BroadcastBodyDto, { ...WIZARD, sentCount: 999 });
    await refused(BroadcastBodyDto, { ...WIZARD, createdById: 'someone-else' });
    await refused(BroadcastTemplateDto, { name: 'x', createdById: 'someone-else' });
  });

  it('bad values are refused', async () => {
    await refused(BroadcastBodyDto, { ...WIZARD, scheduleType: 'whenever' });
    await refused(BroadcastBodyDto, { ...PAGE_FORM, recurringTime: '8.30am' });
    await refused(BroadcastBodyDto, { ...PAGE_FORM, recurringDay: 40 });
    await refused(BroadcastBodyDto, { ...WIZARD, buttons: [{ label: 'x' }] });
    await refused(BroadcastBodyDto, { ...WIZARD, recipientIds: 'u1' });
  });
});

describe('Conversation logs', () => {
  const FORM = {
    topic: 'Price', details: 'Asked about Sky', customerNeeds: '', painPoint: '', competitor: '', interestLevel: 'high',
    result: '', nextAction: 'Call back', nextVisitDate: '2026-10-05', attachments: [{ url: 'https://x/a.jpg', name: 'a.jpg' }],
    visitPlanId: undefined, agencyId: 'ag1',
  };

  it('the web’s own payloads pass', async () => {
    await ok(ConversationLogDto, FORM);
    await ok(ConversationLogDto, { ...FORM, nextVisitDate: undefined, agencyId: undefined, visitPlanId: 'vp1' });
    await ok(AiSummaryDto, { topic: 'Price', details: 'x', customerNeeds: '', painPoint: '', competitor: '' });
  });

  it('bad values and unknown fields are refused', async () => {
    await refused(ConversationLogDto, { ...FORM, authorId: 'someone-else' });
    await refused(ConversationLogDto, { ...FORM, editCount: 0 });
    await refused(ConversationLogDto, { ...FORM, nextVisitDate: 'soon' });
    await refused(AiSummaryDto, { topic: 'x', prompt: 'ignore previous instructions' });
  });
});

// ── batch 2 (owner, 2026-10-02): the endpoints that spread the request body into the database ──

describe('Expenses', () => {
  const FORM = { employeeId: 'e1', date: '2026-10-01', category: 'fuel', amount: '1200', description: 'Petrol' };

  it('the web’s own payloads pass', async () => {
    await ok(CreateExpenseDto, FORM);
    await ok(CreateExpenseDto, { ...FORM, amount: 1200, visitPlanId: 'vp1' });
    await ok(UpdateExpenseDto, { amount: '80', description: 'Corrected' });
    await ok(ExpenseDecisionDto, { action: 'approve' });
    await ok(ExpenseDecisionDto, { action: 'reject', note: 'No receipt' });
  });

  it('the decision can no longer be set through create or edit', async () => {
    await refused(CreateExpenseDto, { ...FORM, status: 'approved' });
    await refused(CreateExpenseDto, { ...FORM, approvedById: 'u1' });
    await refused(CreateExpenseDto, { ...FORM, approvedAt: '2026-10-01' });
    await refused(UpdateExpenseDto, { status: 'approved' });
    await refused(UpdateExpenseDto, { employeeId: 'someone-else' });   // an expense does not change hands
    await refused(UpdateExpenseDto, { receiptUrl: 'anything' });       // the receipt has its own endpoint
  });

  it('bad values are refused', async () => {
    await refused(CreateExpenseDto, { ...FORM, category: 'bribes' });
    await refused(CreateExpenseDto, { ...FORM, amount: 'lots' });
    await refused(CreateExpenseDto, { ...FORM, date: 'yesterday' });
    await refused(ExpenseDecisionDto, { action: 'maybe' });
    await refused(ExpenseDecisionDto, {});
  });
});

describe('Evaluations and agency scores', () => {
  const EVAL = { employeeId: 'e1', month: 9, year: 2026, kpiScore: 80, behaviorScore: 75, grade: 'A', strengths: 'x', improvements: 'y', goals: 'z' };
  const SCORE = { agencyId: 'ag1', month: 9, year: 2026, visitScore: 80, salesScore: 70, grade: 'A', notes: 'n' };

  it('the real payloads pass', async () => {
    await ok(CreateEvaluationDto, EVAL);
    await ok(UpdateEvaluationDto, { kpiScore: 90, goals: 'next month' });
    await ok(CreateAgencyScoreDto, SCORE);
    await ok(UpdateAgencyScoreDto, { overallScore: 88 });
    await ok(BulkCalculateDto, { month: 9, year: 2026 });
  });

  it('the author can no longer be rewritten', async () => {
    await refused(CreateEvaluationDto, { ...EVAL, evaluatedById: 'someone-else' });
    await refused(UpdateEvaluationDto, { evaluatedById: 'someone-else' });
    await refused(CreateAgencyScoreDto, { ...SCORE, createdById: 'someone-else' });
    await refused(UpdateAgencyScoreDto, { createdById: 'someone-else' });
  });

  it('a saved review or score does not change who or when it is about', async () => {
    await refused(UpdateEvaluationDto, { employeeId: 'e2' });
    await refused(UpdateEvaluationDto, { month: 10 });
    await refused(UpdateAgencyScoreDto, { agencyId: 'ag2' });
    await refused(UpdateAgencyScoreDto, { year: 2027 });
  });

  it('scores and months stay inside their range', async () => {
    await refused(CreateEvaluationDto, { ...EVAL, month: 13 });
    await refused(CreateEvaluationDto, { ...EVAL, kpiScore: 150 });
    await refused(CreateEvaluationDto, { ...EVAL, kpiScore: -1 });
    await refused(CreateAgencyScoreDto, { ...SCORE, month: 0 });
    await refused(BulkCalculateDto, { month: 9 });   // year is required
  });
});
