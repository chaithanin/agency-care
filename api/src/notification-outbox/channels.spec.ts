import { channelList, resolveChannels, unavailableChannels } from './channels';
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

describe('notification catalogue — 28 baseline events across 6 groups + 5 agency (Booking) events', () => {
  it('has 33 events', () => {
    expect(NOTIFICATION_EVENTS.length).toBe(33);
  });
  it('splits 3/4/6/5/5/5/5', () => {
    const by = (g: string) => NOTIFICATION_EVENTS.filter((e) => e.group === g).length;
    expect([by('lead'), by('task'), by('inventory'), by('construction'), by('promotion'), by('training'), by('agency')]).toEqual([3, 4, 6, 5, 5, 5, 5]);
  });
  it('agency events: only discount requests and the daily summary are on by default (logins etc. would be noise)', () => {
    const on = NOTIFICATION_EVENTS.filter((e) => e.group === 'agency' && e.defaultSystem !== false).map((e) => e.key);
    expect(on).toEqual(['agency_discount_requested', 'agency_daily_summary']);
    expect(NOTIFICATION_EVENTS.filter((e) => e.group === 'agency').every((e) => !e.defaultLine && !e.defaultEmail)).toBe(true);
  });
  it('channelList flattens a set to keys', () => {
    expect(channelList({ system: true, line: false, email: true })).toEqual(['system', 'email']);
  });
});
