import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CHANNELS, CHAT_CHANNELS, ENTRY_BANDS, MAX_DAYS, NO_REASON, SUGGEST, appointmentKind, appointmentState, bucketOf, bucketsBetween, channelKeyOf,
  channelSql, communicationsSql, entryBand, firstEntryAt, firstEntrySql, firstEntryStats, groupReasons, howLong, isOnlinePipelineDeal,
  noAppointmentReason, projectsOfLead, suggestions, summaryPeriod, tally, type SuggestionInput,
} from '../../src/online-sale/online-summary.rules';
import { OnlineSummaryService } from '../../src/online-sale/online-summary.service';

/**
 * The Online Pipeline's Summary report (owner, 2026-12-10): leads by source, communications and who
 * made them, time to first entry, viewings and sales appointments, deals won / not bought / rented,
 * projects, ad spend, each seller's production, why no appointment was made, and suggestions.
 */

describe('the period', () => {
  const today = '2026-12-10';

  it('defaults to the last 30 days, a bar a day', () => {
    expect(summaryPeriod({}, today)).toEqual({ from: '2026-11-11', to: '2026-12-10', days: 30, group: 'day' });
  });

  it('chooses a readable bar when nobody did: a week for a quarter, a month for a year', () => {
    expect(summaryPeriod({ from: '2026-10-01', to: '2026-12-31' }, today).group).toBe('week');
    expect(summaryPeriod({ from: '2026-01-01', to: '2026-12-31' }, today).group).toBe('month');
    expect(summaryPeriod({ from: '2026-01-01', to: '2026-12-31', group: 'day' }, today).group).toBe('day');
    expect(summaryPeriod({ from: '2026-12-01', to: '2026-12-10', group: 'fortnight' }, today).group).toBe('day');
  });

  it('refuses more than a year, a date that does not exist and a range that runs backwards', () => {
    expect(summaryPeriod({ from: '2025-12-10', to: '2026-12-10' }, today).days).toBe(MAX_DAYS);
    expect(() => summaryPeriod({ from: '2025-12-09', to: '2026-12-10' }, today)).toThrow(BadRequestException);
    expect(() => summaryPeriod({ from: '2026-02-30', to: '2026-03-10' }, today)).toThrow(BadRequestException);
    expect(() => summaryPeriod({ from: '2026-12-10', to: '2026-12-01' }, today)).toThrow(BadRequestException);
  });
});

describe('bars', () => {
  it('a day is itself, a week starts on its Monday, a month is yyyy-mm', () => {
    expect(bucketOf('2026-12-10', 'day')).toBe('2026-12-10');
    expect(bucketOf('2026-12-10', 'week')).toBe('2026-12-07'); // a Thursday
    expect(bucketOf('2026-12-07', 'week')).toBe('2026-12-07'); // a Monday
    expect(bucketOf('2026-12-13', 'week')).toBe('2026-12-07'); // a Sunday
    expect(bucketOf('2026-12-10', 'month')).toBe('2026-12');
  });

  it('every bar of the period is there, in order, even one with nothing in it', () => {
    expect(bucketsBetween('2026-12-01', '2026-12-03', 'day')).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(bucketsBetween('2026-12-01', '2026-12-20', 'week')).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    expect(bucketsBetween('2026-10-15', '2026-12-10', 'month')).toEqual(['2026-10', '2026-11', '2026-12']);
  });
});

describe('viewing or sales appointment: one rule, stated on the page', () => {
  it('a Project Visit or a site visit is a viewing; the Marina office or an online meeting is a sales appointment', () => {
    expect(appointmentKind({ meetingMode: 'project_visit' })).toBe('viewing');
    expect(appointmentKind({ visitType: 'site_visit' })).toBe('viewing');
    expect(appointmentKind({ meetingMode: 'marina_office' })).toBe('sales');
    expect(appointmentKind({ meetingMode: 'online_meeting' })).toBe('sales');
    expect(appointmentKind({ meetingMode: null })).toBe('other');
  });

  it('held means the customer came; a no-show still had an appointment', () => {
    expect(appointmentState('checked_in')).toBe('held');
    expect(appointmentState('completed')).toBe('held');
    expect(appointmentState('pending')).toBe('open');
    expect(appointmentState('confirmed')).toBe('open');
    expect(appointmentState('no_show')).toBe('no_show');
    expect(appointmentState('cancelled')).toBe('cancelled');
  });
});

describe('communications', () => {
  it('reads the written channel words the forms use', () => {
    expect(channelKeyOf('Call')).toBe('call');
    expect(channelKeyOf('LINE')).toBe('line');
    expect(channelKeyOf('whatsapp')).toBe('whatsapp');
    expect(channelKeyOf('note')).toBe('note');
    expect(channelKeyOf('customer_visit')).toBe('meeting');
    expect(channelKeyOf('Social')).toBe('social');
    expect(channelKeyOf('')).toBe('other');
  });

  it('the SQL twin knows every word the TypeScript one does', () => {
    const sql = channelSql('x');
    for (const w of ['call', 'line', 'whatsapp', 'facebook', 'instagram', 'email', 'sms', 'note', 'meeting']) expect(sql).toContain(`WHEN '${w}' THEN`);
    expect(sql).toContain("LIKE '%visit%'");
  });

  it('a chat counts once per customer, Bangkok day and channel; a call or a meeting every time', () => {
    expect(CHAT_CHANNELS).toEqual(expect.arrayContaining(['whatsapp', 'line', 'facebook', 'instagram', 'respondio']));
    expect(CHAT_CHANNELS).not.toContain('call');
    expect(CHAT_CHANNELS).not.toContain('meeting');
    const { sql, params } = communicationsSql({ from: new Date('2026-11-30T17:00:00Z'), to: new Date('2026-12-10T17:00:00Z'), now: new Date('2026-12-10T10:00:00Z'), showRespondIo: true, person: null });
    expect(sql).toContain('DISTINCT ON (d.lead_id, d.day, d.ch)');
    expect(sql).toContain("timezone('Asia/Bangkok'");
    expect(params).toContainEqual(CHAT_CHANNELS);
  });

  it('adds what the list\'s last contact does not read: Inbox answers, the Call Log and deal follow-ups', () => {
    const { sql } = communicationsSql({ from: new Date(), to: new Date(), now: new Date(), showRespondIo: false, person: null });
    for (const t of ['"inbox_messages"', '"call_history"', '"deal_follow_ups"', '"wa_messages"', '"office_visits"', '"zoho_activities"', "'contact_log'"]) expect(sql).toContain(t);
    // respond.io's own chats are read from respond.io, and only while respond.io is shown
    expect(sql).toContain("NOT LIKE 'respondio:%'");
    expect(sql).not.toContain('"respondio_messages"');
    // a call is matched by its number only when it has no customer and no agency, by the last 8 digits
    expect(sql).toContain('c."lead_id" IS NULL AND c."agency_id" IS NULL');
    expect(sql).toMatch(/right\(.*, 8\)/);
    // a note is an entry, not a communication
    expect(sql).toContain("e.ch <> 'note'");
  });

  it('a seller is a parameter, never part of the statement', () => {
    const { sql, params } = communicationsSql({ from: new Date(), to: new Date(), now: new Date(), showRespondIo: false, person: { userId: "u'1", employeeId: "e'1" } });
    expect(sql).not.toContain("u'1");
    expect(params).toEqual(expect.arrayContaining(["u'1", "e'1"]));
  });
});

describe('time to first entry', () => {
  const at = (s: string) => new Date(`${s}+07:00`);

  it('is the earlier of the first-answer time and the first entry found', () => {
    expect(firstEntryAt(at('2026-12-01T10:30:00'), at('2026-12-01T10:10:00'))).toEqual(at('2026-12-01T10:10:00'));
    expect(firstEntryAt(null, at('2026-12-01T10:10:00'))).toEqual(at('2026-12-01T10:10:00'));
    expect(firstEntryAt(at('2026-12-01T10:30:00'), null)).toEqual(at('2026-12-01T10:30:00'));
    expect(firstEntryAt(null, null)).toBeNull();
  });

  it('counts from arrival, with the minute of slack markFirstContact allows', () => {
    const { sql, params } = firstEntrySql(['a', 'b'], new Date(), false);
    expect(sql).toContain(`COALESCE(l."original_created_at", l."created_at") - interval '1 minute'`);
    expect(params).toContainEqual(['a', 'b']);
  });

  it('bands and figures', () => {
    expect(entryBand(0)).toBe('m15');
    expect(entryBand(60)).toBe('m60');
    expect(entryBand(61)).toBe('h4');
    expect(entryBand(5000)).toBe('more');
    const s = firstEntryStats([5, 30, 90, null, 2000]);
    expect(s).toMatchObject({ leads: 5, entered: 4, noEntry: 1, within1h: 2, within24h: 3, medianMinutes: 60 });
    expect(s.bands.map((b) => b.count)).toEqual([1, 1, 1, 0, 1, 0]);
    expect(s.bands).toHaveLength(ENTRY_BANDS.length);
  });

  it('reads as people say it', () => {
    expect(howLong(45)).toBe('45 min');
    expect(howLong(190)).toBe('3 h 10 min');
    expect(howLong(120)).toBe('2 h');
    expect(howLong(4320)).toBe('3 days');
    expect(howLong(null)).toBe('none yet');
  });
});

describe('the Online Pipeline, one deal at a time', () => {
  const online = (id: string) => id === 'online-lead';
  it('is the board\'s own rule (deals/pipeline.rules.ts pipelineWhere)', () => {
    expect(isOnlinePipelineDeal({ agencyId: 'ag', customerSource: 'online', leadId: 'online-lead' }, online)).toBe(false);
    expect(isOnlinePipelineDeal({ agencyId: null, customerSource: 'online', leadId: null }, online)).toBe(true);
    expect(isOnlinePipelineDeal({ agencyId: null, customerSource: 'walk_in', leadId: 'online-lead' }, online)).toBe(false);
    expect(isOnlinePipelineDeal({ agencyId: null, customerSource: null, leadId: 'online-lead' }, online)).toBe(true);
    expect(isOnlinePipelineDeal({ agencyId: null, customerSource: '', leadId: 'online-lead' }, online)).toBe(true);
    expect(isOnlinePipelineDeal({ agencyId: null, customerSource: null, leadId: 'other' }, online)).toBe(false);
    expect(isOnlinePipelineDeal({ agencyId: null, customerSource: null, leadId: null }, online)).toBe(false);
  });
});

describe('why no appointment', () => {
  it('takes the nearest thing somebody wrote: the cancelled appointment, the lost deal, its objection, the closed customer', () => {
    expect(noAppointmentReason({ appointment: ' Too far ', dealLost: 'Price' })).toEqual({ reason: 'Too far', source: 'appointment' });
    expect(noAppointmentReason({ dealLost: 'Price', customerLost: 'No budget' })).toEqual({ reason: 'Price', source: 'deal' });
    expect(noAppointmentReason({ dealObjection: 'Wants sea view', customerLost: 'No budget' })).toEqual({ reason: 'Wants sea view', source: 'deal' });
    expect(noAppointmentReason({ customerLost: 'No budget' })).toEqual({ reason: 'No budget', source: 'customer' });
    expect(noAppointmentReason({ appointment: '  ' })).toEqual({ reason: NO_REASON, source: 'none' });
  });

  it('groups the same words whatever their case, and always shows the leads with no reason', () => {
    const rows = [
      { reason: 'Price', source: 'deal' as const }, { reason: 'price', source: 'deal' as const }, { reason: 'Price', source: 'deal' as const },
      { reason: 'Too far', source: 'appointment' as const },
      { reason: NO_REASON, source: 'none' as const },
    ];
    expect(groupReasons(rows)).toEqual([
      { reason: 'Price', source: 'deal', count: 3 },
      { reason: NO_REASON, source: 'none', count: 1 },
      { reason: 'Too far', source: 'appointment', count: 1 },
    ]);
    const many = Array.from({ length: 5 }, (_, i) => ({ reason: `R${i}`, source: 'customer' as const }));
    expect(groupReasons(many, 3).find((g) => g.reason === 'Other reasons')).toEqual({ reason: 'Other reasons', source: 'mixed', count: 2 });
  });
});

describe('projects', () => {
  it("a lead's own list first, else the qualification's, else Zoho's", () => {
    expect(projectsOfLead({ interestedProjects: ['Lumina', ' lumina ', 'Harmonia'], qualProject: 'X' }, 'Z')).toEqual(['Lumina', 'Harmonia']);
    expect(projectsOfLead({ interestedProjects: [], qualProject: 'The Cloud' }, 'Z')).toEqual(['The Cloud']);
    expect(projectsOfLead({ interestedProjects: [] }, 'Olympus')).toEqual(['Olympus']);
    expect(projectsOfLead({}, null)).toEqual([]);
  });

  it('counts names case-insensitively, units where given', () => {
    expect(tally([{ name: 'Lumina' }, { name: 'lumina' }, { name: 'Harmonia', n: 3 }, { name: ' ' }])).toEqual([
      { name: 'Harmonia', count: 3 }, { name: 'Lumina', count: 2 },
    ]);
  });
});

describe('suggestions: from the figures, each naming its figure', () => {
  const quiet: SuggestionInput = {
    leads: 100, noSeller: 0,
    firstEntry: { leads: 100, entered: 100, noEntry: 0, medianMinutes: 20 },
    sources: [{ label: 'Facebook Lead Ads', leads: 60, appointment: 12 }, { label: 'WhatsApp', leads: 40, appointment: 8 }],
    campaigns: [{ name: 'A', spend: 1000, leads: 50, appointments: 10 }, { name: 'B', spend: 1000, leads: 40, appointments: 8 }],
    sellers: [{ name: 'Osman', leads: 50, appointments: 10 }, { name: 'Ning', leads: 50, appointments: 10 }],
    appointments: { due: 20, noShow: 1 },
    noAppointment: { leads: 80, noReason: 10 },
  };

  it('says nothing when nothing stands out', () => {
    expect(suggestions(quiet)).toEqual([]);
  });

  it('names a slow first entry, leads nobody touched and leads nobody holds', () => {
    const keys = suggestions({ ...quiet, noSeller: 20, firstEntry: { leads: 100, entered: 80, noEntry: 20, medianMinutes: 150 } }).map((s) => s.key);
    expect(keys).toEqual(['slow_entry', 'no_entry', 'no_seller']);
    const slow = suggestions({ ...quiet, firstEntry: { ...quiet.firstEntry, medianMinutes: 150 } })[0];
    expect(slow.figure).toContain('2 h 30 min');
  });

  it('names the source, the campaign and the seller that bring few appointments', () => {
    const s = suggestions({
      ...quiet,
      sources: [{ label: 'Facebook Lead Ads', leads: 60, appointment: 20 }, { label: 'Zoho', leads: 40, appointment: 1 }],
      campaigns: [{ name: 'Big and empty', spend: 3000, leads: 30, appointments: 0 }, { name: 'B', spend: 1000, leads: 40, appointments: 8 }],
      sellers: [{ name: 'Osman', leads: 60, appointments: 2 }, { name: 'Ning', leads: 40, appointments: 18 }],
    });
    expect(s.map((x) => x.key)).toEqual(['source:Zoho', 'campaign:Big and empty', 'seller:Osman']);
    for (const x of s) expect(x.figure).toBeTruthy();
  });

  it('names no-shows and missing reasons, past their thresholds only', () => {
    expect(suggestions({ ...quiet, appointments: { due: 20, noShow: 4 } }).map((s) => s.key)).toEqual(['no_show']);
    expect(suggestions({ ...quiet, appointments: { due: 5, noShow: 4 } })).toEqual([]);
    expect(suggestions({ ...quiet, noAppointment: { leads: 80, noReason: 40 } }).map((s) => s.key)).toEqual(['no_reason']);
    expect(SUGGEST.noReasonShare).toBe(0.5);
  });
});

describe('who sees what', () => {
  const sqls: { sql: string; params: unknown[] }[] = [];
  const empty = async () => [];
  const prisma: any = {
    $queryRawUnsafe: jest.fn(async (sql: string, ...params: unknown[]) => { sqls.push({ sql, params }); return []; }),
    employee: {
      findMany: jest.fn(empty),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => (['emp-me', 'emp-2'].includes(where.id) ? { id: where.id, name: where.id, userId: `user-${where.id}` } : null)),
    },
    dealStage: { findMany: empty }, leadStatusHistory: { findMany: empty }, booking: { findMany: empty }, customerLead: { findMany: empty },
    project: { findMany: empty }, user: { findMany: empty },
    metaAdInsight: { findMany: empty, groupBy: empty, findFirst: async () => null },
    metaLeadEvent: { findMany: empty }, metaAdObject: { findMany: empty },
  };
  const online: any = { viewer: jest.fn(async () => ({ employeeId: 'emp-me', name: 'Me' })) };
  const svc = new OnlineSummaryService(prisma, online);
  const u = (role: string) => ({ id: 'user-emp-me', role, activeRole: role }) as any;
  const cohortParams = () => sqls.find((s) => s.sql.includes('AS is_lead'))!.params;
  beforeEach(() => { sqls.length = 0; });

  it('Online Sale staff see only their own figures and no ad spend, whoever they ask for', async () => {
    const r = await svc.report(u('sales'), { from: '2026-12-01', to: '2026-12-10', seller: 'emp-2' });
    expect(cohortParams()).toContain('emp-me');
    expect(cohortParams()).not.toContain('emp-2');
    expect(r.ads).toBeNull();
    expect(r.scope).toMatchObject({ management: false, own: true, seller: { id: 'emp-me' } });
    expect(r.appointments.rental).toBeNull();
  });

  it('management sees everybody, or the seller they pick, and the ad spend', async () => {
    const all = await svc.report(u('manager'), { from: '2026-12-01', to: '2026-12-10' });
    expect(all.scope.seller).toBeNull();
    expect(all.ads).not.toBeNull();
    sqls.length = 0;
    const one = await svc.report(u('manager'), { from: '2026-12-01', to: '2026-12-10', seller: 'emp-2' });
    expect(cohortParams()).toContain('emp-2');
    expect(one.scope.seller).toEqual({ id: 'emp-2', name: 'emp-2' });
    await expect(svc.report(u('manager'), { seller: 'nobody' })).rejects.toThrow(BadRequestException);
  });

  it('nobody who may not open the Online Pipeline gets anything', async () => {
    online.viewer.mockRejectedValueOnce(new ForbiddenException());
    await expect(svc.report(u('sales'), {})).rejects.toThrow(ForbiddenException);
    expect(sqls).toHaveLength(0);
  });

  it('reads the leads once and groups everything else, never once per lead', async () => {
    await svc.report(u('manager'), { from: '2026-01-01', to: '2026-12-10' });
    // queue context (none), the leads, communications, appointments - whatever the number of leads
    expect(sqls.length).toBeLessThanOrEqual(4);
  });
});

describe('the button', () => {
  it('sits on the Online Pipeline only, beside the board\'s own report', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'DealsPage.tsx'), 'utf8');
    expect(page).toMatch(/pipeline === 'online' && <OnlineSummaryButton/);
    expect(CHANNELS.length).toBeGreaterThan(0);
  });
});
