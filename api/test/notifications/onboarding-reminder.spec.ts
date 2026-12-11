/**
 * The 09:00 onboarding reminder, after it was pointed at the right table.
 *
 * It read `agency_onboardings` — the old checklist table, which nothing has written to since the
 * 7-phase module took over. It found zero rows and sent nothing, every morning, with no error: the
 * only symptom was an absence, which is why it stood for weeks. This is the class of bug worth a
 * test, because the broken version and a quiet day look identical in the logs.
 *
 * The rules are tested on real rows; the wiring is checked from source.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { BoardItem, remindable, reminders, unassigned } from '../../src/notification/onboarding-reminder.rules';
import { STATUS_LABEL } from '../../src/agency-onboarding/onboarding-catalogue';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const SERVICE = SRC('notification', 'notification.service.ts');
const MODULE = SRC('notification', 'notification.module.ts');
const ONBOARDING_SERVICE = SRC('agency-onboarding', 'agency-onboarding.service.ts');
const APP = WEB('App.tsx');

const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

const item = (over: Partial<BoardItem> = {}): BoardItem => ({
  agencyName: 'Baan Dee Property',
  employeeId: 'emp-1',
  status: 'in_progress',
  phase: 3,
  done: 5,
  total: 14,
  nextAction: 'Agency registered in Venio',
  ...over,
});

const userOf = new Map<string, string | null>([['emp-1', 'user-1'], ['emp-2', 'user-2']]);

describe('which onboardings are reminded about', () => {
  it('everything that is not completed', () => {
    const rows = [
      item({ status: 'new' }),
      item({ status: 'in_progress' }),
      item({ status: 'waiting_agency' }),
      item({ status: 'need_attention' }),
      item({ status: 'completed' }),
    ];
    expect(remindable(rows).map((r) => r.status)).toEqual(['new', 'in_progress', 'waiting_agency', 'need_attention']);
  });

  it('including one that has never moved - that is the one worth a nudge', () => {
    expect(remindable([item({ status: 'new' })])).toHaveLength(1);
  });

  it('and nothing at all when the board is empty', () => {
    expect(remindable([])).toEqual([]);
    expect(reminders([], userOf)).toEqual([]);
    expect(unassigned([])).toBe(0);
  });
});

describe('who is told', () => {
  it('the primary responsible seller', () => {
    expect(reminders([item()], userOf).map((m) => m.userId)).toEqual(['user-1']);
  });

  it('one message per onboarding, not per participant', () => {
    // FR13 participants see it on their dashboard; four bells for one checklist is how a team
    // learns to ignore the bell
    const msgs = reminders([item(), item({ agencyName: 'Sabai Homes', employeeId: 'emp-2' })], userOf);
    expect(msgs).toHaveLength(2);
    expect(msgs.map((m) => m.userId)).toEqual(['user-1', 'user-2']);
  });

  it('a seller with no login yields no message rather than an error', () => {
    expect(reminders([item({ employeeId: 'emp-no-user' })], userOf)).toEqual([]);
    expect(reminders([item({ employeeId: 'emp-1' })], new Map([['emp-1', null]]))).toEqual([]);
  });

  it('an onboarding with no seller is counted, not silently dropped', () => {
    const rows = [item(), item({ employeeId: null }), item({ employeeId: undefined }), item({ status: 'completed', employeeId: null })];
    expect(unassigned(rows)).toBe(2); // the completed one is not open, so it is not counted
    expect(reminders(rows, userOf)).toHaveLength(1);
  });
});

describe('what the message says', () => {
  const [msg] = reminders([item()], userOf);

  it('the agency and the progress the page shows', () => {
    expect(msg.title).toBe('📋 Onboarding: Baan Dee Property (5/14)');
  });

  it('the phase and the status, worded as the page words them', () => {
    expect(msg.body).toContain('Phase 3');
    expect(msg.body).toContain(STATUS_LABEL.in_progress);
    expect(msg.body).not.toContain('in_progress'); // the raw key is not shown to a reader
  });

  it('and the next step, which is what makes it actionable', () => {
    expect(msg.body).toContain('Next: Agency registered in Venio');
  });

  it('an unknown status falls back to its key rather than printing undefined', () => {
    const [odd] = reminders([item({ status: 'something_new' })], userOf);
    expect(odd.body).toContain('something_new');
    expect(odd.body).not.toContain('undefined');
  });

  it('a board row with nothing done still reads sensibly', () => {
    const [zero] = reminders([item({ done: 0, total: 14, nextAction: 'LINE group created' })], userOf);
    expect(zero.title).toContain('(0/14)');
    expect(zero.body).toContain('Next: LINE group created');
  });
});

describe('the reminder reads the table the Onboarding page reads', () => {
  const body = stripCommentLines(SERVICE);

  it('the dead table is gone from this service', () => {
    expect(body).not.toContain('agencyOnboarding.findMany');
    expect(body).not.toContain("status: 'open'");
  });

  it('it goes through the page’s own list, not a second query of the same rows', () => {
    // a reminder saying 3/12 while the page says 5/14 forces the reader to open the page to find
    // out which is true - exactly what the reminder was supposed to save them
    expect(body).toContain('this.onboarding.list(');
    expect(body).not.toContain('agencyOnboardingPhase.findMany');
  });

  it('and uses the shared rules rather than repeating the filter inline', () => {
    expect(body).toContain('remindable(board?.items ?? [])');
    expect(body).toContain('reminders(open, userOf)');
    expect(body).toContain('unassigned(open)');
  });

  it('the log says how many were open and how many had no seller', () => {
    expect(SERVICE).toContain('of ${open.length} open (${unassigned(open)} with no seller)');
  });

  it('the link points at a route that exists: the onboarding it is about (2026-12-10)', () => {
    expect(body).toContain("'onboarding_reminder', msg.agencyId ? onboardingLink(msg.agencyId) : '/onboarding'");
    expect(body).toContain('const onboardingLink = (agencyId: string) => `/onboarding?agency=${encodeURIComponent(agencyId)}`');
    expect(APP).toContain('<Route path="/onboarding"');
    // the page opens the onboarding the link names
    expect(WEB('pages', 'AgencyOnboardingPage.tsx')).toContain("get('agency')");
  });
});

describe('the wiring cannot deadlock the app', () => {
  it('the module imports the onboarding module', () => {
    expect(MODULE).toContain('AgencyOnboardingModule');
  });

  it('and that service never depends on this one, so there is no cycle', () => {
    expect(ONBOARDING_SERVICE).not.toContain('NotificationService');
    expect(ONBOARDING_SERVICE).not.toContain("from '../notification/");
    // Prisma and Audit, and the task link (Prisma only) for its plan task - nothing that reaches back here.
    expect(ONBOARDING_SERVICE).toContain('constructor(\n    private prisma: PrismaService,\n    private audit: AuditService,\n');
    expect(ONBOARDING_SERVICE).toContain('@Optional() private linked?: LinkedTaskService,\n  ) {');
    // it rings a seller given an onboarding through a listener this service registers, not a call
    expect(SERVICE).toContain('this.onboarding?.onPlanTaskOpened?.(');
  });

  it('the dependency is optional, so a bare unit test can still construct the service', () => {
    expect(SERVICE).toContain('@Optional() private onboarding?: AgencyOnboardingService');
    expect(stripCommentLines(SERVICE)).toContain('this.onboarding\n');
  });
});
