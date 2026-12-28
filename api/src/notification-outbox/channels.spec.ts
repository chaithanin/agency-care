import { channelList, resolveChannels, unavailableChannels } from './channels';
import { NOTIFICATIONS } from '../notification-gate/registry';
import { NOTIFICATION_EVENTS } from './events';

const evd = { system: true, line: false, email: false };

/** QA — module 8 channel precedence + capability. No DB. */
describe('notification channels — precedence: user > role > event', () => {
  it('user pref wins over role and event', () => {
    const r = resolveChannels({ userPref: { system: false, line: true, email: true }, roleDefault: { system: true, line: false, email: false }, eventDefault: evd, canLine: true, canEmail: true });
    expect(r).toEqual({ system: false, line: true, email: true });
  });
  it('role default applies when there is no user pref', () => {
    const r = resolveChannels({ userPref: null, roleDefault: { system: true, line: true, email: false }, eventDefault: evd, canLine: true, canEmail: true });
    expect(r.line).toBe(true);
  });
  it('event default applies when neither is set', () => {
    const r = resolveChannels({ userPref: null, roleDefault: null, eventDefault: { system: true, line: true, email: false }, canLine: true, canEmail: true });
    expect(r.line).toBe(true);
  });
});

describe('notification channels — a channel you cannot use is dropped', () => {
  it('LINE is dropped when the account is not linked, even if ticked', () => {
    const r = resolveChannels({ userPref: { system: true, line: true, email: false }, eventDefault: evd, canLine: false, canEmail: true });
    expect(r.line).toBe(false);
  });
  it('email is dropped without an address', () => {
    const r = resolveChannels({ userPref: { system: true, line: false, email: true }, eventDefault: evd, canLine: true, canEmail: false });
    expect(r.email).toBe(false);
  });
  it('unavailableChannels reports what was ticked but dead', () => {
    expect(unavailableChannels({ system: true, line: true, email: true }, false, false).sort()).toEqual(['email', 'line']);
  });
  it('System is always deliverable', () => {
    expect(resolveChannels({ userPref: { system: true, line: false, email: false }, eventDefault: evd, canLine: false, canEmail: false }).system).toBe(true);
  });
});

describe('notification catalogue — the Baseline 28, 4 appointment, 6 scheduled, 3 expense, 4 agency (Booking) and 2 sales support events, across 9 groups', () => {
  // 38 until 2026-10-02, when expenses gained submitted / approved / rejected: approving an expense
  // used to tell nobody. They sit in the task group, which is where approvals already live.
  // 43 since 2026-11-27: Online Sale's 1-hour first answer (online_lead_response_due, online_lead_overdue), lead group
  // 47 since 2026-12-21: what agencies do in Booking (agency group)
  // 49 since 2026-12-28: an agency asks for sales support (request + 5-minute reminder), agency group
  it('has 49 events', () => {
    expect(NOTIFICATION_EVENTS.length).toBe(49);
  });
  it('splits 3/7/6/5/5/5 (Baseline + expenses) + 4 appointment + 6 scheduled + 6 agency (4 activity + 2 sales support)', () => {
    const by = (g: string) => NOTIFICATION_EVENTS.filter((e) => e.group === g).length;
    expect([by('lead'), by('task'), by('inventory'), by('construction'), by('promotion'), by('training'), by('appointment'), by('scheduled'), by('agency')]).toEqual([5, 7, 6, 5, 5, 5, 4, 6, 6]);
  });
  it('the three expense events are there, each able to be switched off', () => {
    const keys = NOTIFICATION_EVENTS.filter((e) => e.key.startsWith('expense_')).map((e) => e.key);
    expect(keys).toEqual(['expense_submitted', 'expense_approved', 'expense_rejected']);
  });
  it('agency events: only discount requests and sales support start switched on (logins etc. would be noise)', () => {
    const agency = NOTIFICATION_EVENTS.filter((e) => e.group === 'agency');
    const switches = new Map(NOTIFICATIONS.map((n) => [n.key, n]));
    expect(agency.filter((e) => switches.get(e.key)?.defaultOn).map((e) => e.key)).toEqual(['agency_discount_requested', 'sales_support_request', 'sales_support_reminder']);
    // each has its own switch, and turning it on is enough: in-app needs no second setting
    expect(agency.every((e) => switches.get(e.key)?.kind === 'auto' && e.defaultSystem)).toBe(true);
    // nobody is messaged on LINE or email by default - except the first message of a sales support request:
    // an agency, and perhaps a customer, is waiting. Its reminder repeats every 5 minutes, so it never goes to LINE.
    expect(agency.filter((e) => e.defaultLine).map((e) => e.key)).toEqual(['sales_support_request']);
    expect(agency.every((e) => !e.defaultEmail)).toBe(true);
  });
  it('keys are unique', () => {
    expect(new Set(NOTIFICATION_EVENTS.map((e) => e.key)).size).toBe(NOTIFICATION_EVENTS.length);
  });
  it('channelList flattens a set to keys', () => {
    expect(channelList({ system: true, line: false, email: true })).toEqual(['system', 'email']);
  });
});
