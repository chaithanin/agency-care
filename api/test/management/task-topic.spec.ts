import { TASK_CATEGORIES } from '../../src/management/task-categories';
import { TASK_KINDS } from '../../src/management/task-category.rules';
import {
  TASK_TOPICS, TaskTopicFacts, chipCounts, fitsPicks, hasPicks, isTaskKind, isTaskTopic, readPicks, sortOf, taskTopic,
} from '../../src/management/task-topic.rules';

/**
 * What a task is about, the first row of chips above the task lists (owner, 2026-12-29: "we need to
 * have option to search by agency related things or for customer follow up or sales follow up with
 * customer. So we can view it by category filter also"; asked which categories, "Both"). Read from what
 * the task records, never from its title. The second row is the calendar's kinds: task-category.spec.ts.
 */
const topic = (t: TaskTopicFacts) => taskTopic(t);
const all = (tags: string[], more: TaskTopicFacts = {}) => tags.map((tag) => topic({ tag, ...more }));

describe('what a task is about', () => {
  it('the five words, and nothing else', () => {
    expect(Object.values(TASK_TOPICS)).toEqual(['Agency', 'Customer follow-up', 'Sales follow-up', 'Internal', 'Others']);
  });

  it('sales follow-up: a deal or a unit, sold or not, and the work of a sale', () => {
    expect([
      topic({ dealId: 'd' }), topic({ dealId: 'd', dealWon: true }), topic({ depositId: 'dep' }), topic({ unitNo: 'B12' }),
      // sold is the kind: the calendar's Sold is always a sale
      topic({ tag: 'general', dealWon: true }),
    ]).toEqual(Array(5).fill('sales'));
    expect(all(['prepare_quotation', 'verify_payment', 'prepare_contract', 'approve_discount', 'check_documents', 'followup_hold', 'payment']))
      .toEqual(Array(7).fill('sales'));
    // a unit is named, not a blank
    expect(topic({ unitNo: '  ' })).toBe('others');
  });

  it('customer follow-up: a lead or a customer that is not in a deal yet', () => {
    expect([topic({ customerLeadId: 'l' }), topic({ customerName: 'Mr Lee' }), topic({ tag: 'call', customerLeadId: 'l' })]).toEqual(['customer', 'customer', 'customer']);
    expect(all(['customer', 'follow_up_customer', 'schedule_visit', 'auto_call'])).toEqual(Array(4).fill('customer'));
    // the activity behind it brought a customer, or was filed as Old Customer
    expect([
      topic({ tag: 'followup', plan: { workflowTemplate: 'bring_customer' } }),
      topic({ tag: 'followup', plan: { workflowTemplate: 'new_customer_by_agency' } }),
      topic({ tag: 'visit', plan: { workflowTemplate: 'old_customer' } }),
      topic({ tag: 'visit', plan: { workflowTemplate: 'routine_visit', customerType: 'old' } }),
    ]).toEqual(Array(4).fill('customer'));
    expect(topic({ customerName: ' ' })).toBe('others');
  });

  it('agency: an agency, its onboarding, an activity, an agency visit or call, a request about an agency', () => {
    expect([topic({ agencyId: 'a' }), topic({ onboardingId: 'a' }), topic({ tag: 'general', agencyId: 'a' })]).toEqual(['agency', 'agency', 'agency']);
    // every activity is with an agency: a visit, a call, Visit Us, an event, a report type
    expect(['routine_visit', 'call_appointment', 'visit_us', 'event', 'agency_called_us', 'new_agency']
      .map((workflowTemplate) => topic({ tag: 'followup', plan: { workflowTemplate } }))).toEqual(Array(6).fill('agency'));
    expect(all(['follow_up_agency', 'agency_request', 'onboarding', 'visit', 'visit_us', 'call'])).toEqual(Array(6).fill('agency'));
    expect(['agency_team_request', 'advertising_request', 'material_request', 'agency_onboarding'].map((sourceType) => topic({ tag: 'sales_support', sourceType })))
      .toEqual(Array(4).fill('agency'));
  });

  it('internal: work handed out inside the company', () => {
    expect(all(['general', 'internal', 'followup', 'help_request', 'approval_request', 'purchase_request', 'expense_claim', 'leave_request']))
      .toEqual(Array(8).fill('internal'));
    expect([topic({ helpRequestId: 'h' }), ...['approval_request', 'expense_claim', 'meeting_agenda', 'meeting_attend', 'week_plan'].map((sourceType) => topic({ sourceType }))])
      .toEqual(Array(6).fill('internal'));
  });

  it('anything else is Others, never a guess from the title', () => {
    expect(['event', 'meeting', 'training', 'other', 'a_new_type', null, ''].map((tag) => topic({ tag }))).toEqual(Array(7).fill('others'));
    expect([topic({}), topic({ sourceType: 'chat_message' }), topic({ sourceType: 'inbox_chat' })]).toEqual(['others', 'others', 'others']);
    expect(topic({ title: 'Call the agency about the sale' } as TaskTopicFacts)).toBe('others');
  });

  it('sales wins over customer, customer over agency, agency over internal', () => {
    expect(topic({ tag: 'follow_up_agency', agencyId: 'a', customerLeadId: 'l', dealId: 'd' })).toBe('sales');
    expect(topic({ tag: 'follow_up_customer', unitNo: 'A1' })).toBe('sales');
    expect(topic({ tag: 'follow_up_agency', agencyId: 'a', customerLeadId: 'l' })).toBe('customer');
    expect(topic({ tag: 'visit', customerName: 'Mr Lee' })).toBe('customer');
    expect(topic({ tag: 'general', agencyId: 'a' })).toBe('agency');
    expect(topic({ tag: 'help_request', agencyId: 'a' })).toBe('agency');
    expect(topic({ tag: 'general', sourceType: 'agency_team_request' })).toBe('agency');
  });

  it('every Management category has its place', () => {
    expect(Object.fromEntries(TASK_CATEGORIES.map((c) => [c.key, topic({ tag: c.key })]))).toEqual({
      follow_up_customer: 'customer', schedule_visit: 'customer', verify_payment: 'sales', prepare_quotation: 'sales', check_documents: 'sales',
      prepare_contract: 'sales', approve_discount: 'sales', follow_up_agency: 'agency', general: 'internal',
    });
  });

  it('the tag is read as written in any case, and the kind can be given', () => {
    expect([topic({ tag: ' Follow_Up_Agency ' }), topic({ sourceType: 'AGENCY_TEAM_REQUEST' })]).toEqual(['agency', 'agency']);
    expect(taskTopic({ tag: 'general' }, 'sold')).toBe('sales');
    expect(sortOf({ tag: 'call', agencyId: 'a' })).toEqual({ kind: 'call', topic: 'agency' });
    expect(sortOf({ tag: 'followup', dealId: 'd', dealWon: true })).toEqual({ kind: 'sold', topic: 'sales' });
  });
});

describe('the chips picked', () => {
  it('are read from the query: empty or all is All, anything else known is kept', () => {
    expect(readPicks({})).toEqual({ topic: null, kind: null, unknown: null });
    expect(readPicks({ topic: 'all', kind: ' ' })).toEqual({ topic: null, kind: null, unknown: null });
    expect(readPicks({ topic: ' Agency ', kind: 'old_customer' })).toEqual({ topic: 'agency', kind: 'old_customer', unknown: null });
  });

  it('a word that is neither is said, so the caller refuses it', () => {
    expect(readPicks({ topic: 'agencies' }).unknown).toBe('Unknown topic');
    expect(readPicks({ kind: 'meeting' }).unknown).toBe('Unknown kind');
    expect([isTaskTopic('sales'), isTaskTopic('toString'), isTaskKind('visit'), isTaskKind('constructor')]).toEqual([true, false, true, false]);
  });

  it('keep a task of that topic and that kind; one that could not be sorted only under All', () => {
    const s = { kind: 'call' as const, topic: 'agency' as const };
    expect([fitsPicks(s, { topic: 'agency', kind: null }), fitsPicks(s, { topic: 'agency', kind: 'call' }), fitsPicks(s, { topic: null, kind: 'visit' })]).toEqual([true, true, false]);
    expect([fitsPicks(undefined, { topic: null, kind: null }), fitsPicks(undefined, { topic: 'agency', kind: null })]).toEqual([true, false]);
    expect([hasPicks({ topic: null, kind: null }), hasPicks({ topic: null, kind: 'sold' })]).toEqual([false, true]);
  });

  it('each chip counts what it would show: a row with the other row picked, never with its own', () => {
    const sorts = [
      { kind: 'call', topic: 'agency' }, { kind: 'visit', topic: 'agency' }, { kind: 'call', topic: 'customer' },
      { kind: 'customer', topic: 'sales' }, { kind: 'task', topic: 'internal' }, undefined,
    ] as Parameters<typeof chipCounts>[0];
    const none = chipCounts(sorts, { topic: null, kind: null });
    expect(none.topic).toEqual({ all: 6, agency: 2, customer: 1, sales: 1, internal: 1, others: 0 });
    expect(none.kind).toEqual({ all: 6, customer: 1, task: 1, call: 2, visit: 1, old_customer: 0, sold: 0, others: 0 });
    // Agency picked: the kinds are the agency's; the topics stay as they were, so another can be picked
    const agency = chipCounts(sorts, { topic: 'agency', kind: null });
    expect([agency.kind.all, agency.kind.call, agency.kind.visit, agency.kind.customer]).toEqual([2, 1, 1, 0]);
    expect(agency.topic).toEqual(none.topic);
    // Call picked as well: each row is counted with the other's pick
    const both = chipCounts(sorts, { topic: 'agency', kind: 'call' });
    expect([both.topic.all, both.topic.agency, both.topic.customer, both.kind.all, both.kind.call]).toEqual([2, 1, 1, 2, 1]);
    expect(Object.keys(none.kind)).toEqual(['all', ...Object.keys(TASK_KINDS)]);
  });
});
