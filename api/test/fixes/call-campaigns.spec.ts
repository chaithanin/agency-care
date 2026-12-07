import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CallingService } from '../../src/calling/calling.service';
import { CAMPAIGN_RESPONSES, mayTagCall, readCampaignName, readDay, readResponse } from '../../src/calling/call-campaign.rules';
import { CAMPAIGN_RESPONSES as WEB_RESPONSES } from '../../../web/src/utils/callCampaigns';

/**
 * "Please add that we can report activities as call to invite for Grand Opening of LOVE IT
 * SHOWROOM so we can see report which sales call them to invite them" (owner, 2026-12-06).
 *
 * Built as call campaigns: a manager starts one, sales put calls in it (when they log the call, or
 * afterwards for the calls that came from their phones) with the answer, and a report counts who
 * called whom.
 *
 * The same day the owner's spec "Special Task - Grand Opening LOVE IT SHOWROOM" turned the answers into
 * its four invitation results and moved the report to special-task.service.ts (test: special-task.spec.ts).
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the answers (invitation results)', () => {
  it('are the spec\'s four, the same list on the server and the web', () => {
    expect(CAMPAIGN_RESPONSES.map((r) => r.label)).toEqual(['Confirmed', 'Interested', 'Declined', 'Pending']);
    expect(CAMPAIGN_RESPONSES.map((r) => r.key)).toEqual(['confirmed', 'interested', 'declined', 'pending']);
    expect(WEB_RESPONSES).toEqual(CAMPAIGN_RESPONSES);
  });

  it('the words saved before the spec still mean what they meant', () => {
    expect(readResponse('yes')).toBe('confirmed');
    expect(readResponse('maybe')).toBe('interested');
    expect(readResponse('no')).toBe('declined');
    expect(readResponse(' call_back ')).toBe('pending');
  });

  it('an unknown word is not stored as if it meant something', () => {
    expect(readResponse('confirmed')).toBe('confirmed');
    expect(readResponse('CONFIRMED')).toBeNull();
    expect(readResponse('coming')).toBeNull();
    expect(readResponse(undefined)).toBeNull();
  });
});

describe('a campaign', () => {
  it('needs a name, tidied, at most 120 characters', () => {
    expect(readCampaignName('  Grand Opening -   LOVE IT SHOWROOM ')).toEqual({ name: 'Grand Opening - LOVE IT SHOWROOM' });
    expect(readCampaignName('')).toHaveProperty('error');
    expect(readCampaignName('x')).toHaveProperty('error');
    expect(readCampaignName('x'.repeat(121))).toHaveProperty('error');
  });

  it('days are YYYY-MM-DD or nothing', () => {
    expect(readDay('2026-12-20')).toEqual({ day: '2026-12-20' });
    expect(readDay('')).toEqual({ day: null });
    expect(readDay(null)).toEqual({ day: null });
    expect(readDay('20/12/2026')).toHaveProperty('error');
  });
});

describe('who may say what a call was for', () => {
  const c = { employeeId: 'emp-anna', createdById: 'user-anna' };
  it('whoever made it', () => {
    expect(mayTagCall(c, { userId: 'user-anna', employeeId: null, isManager: false })).toBe(true);
    expect(mayTagCall(c, { userId: 'other', employeeId: 'emp-anna', isManager: false })).toBe(true);
  });
  it('a manager', () => {
    expect(mayTagCall(c, { userId: 'boss', employeeId: 'emp-boss', isManager: true })).toBe(true);
  });
  it('not another salesperson', () => {
    expect(mayTagCall(c, { userId: 'bob', employeeId: 'emp-bob', isManager: false })).toBe(false);
    expect(mayTagCall({ employeeId: null, createdById: null }, { userId: 'bob', employeeId: null, isManager: false })).toBe(false);
  });
});

describe('the server', () => {
  const make = (role: string, opts: { campaign?: any; call?: any } = {}) => {
    const created: any[] = [];
    const updated: any[] = [];
    const db = {
      callCampaign: {
        findUnique: jest.fn(async () => (opts.campaign === undefined ? { id: 'camp1', active: true } : opts.campaign)),
        create: jest.fn(async (a: any) => ({ id: 'camp-new', ...a.data })),
      },
      callHistory: {
        create: jest.fn(async (a: any) => { created.push(a.data); return { id: 'call1', ...a.data }; }),
        findUnique: jest.fn(async () => opts.call ?? { id: 'call1', employeeId: 'emp-anna', createdById: 'user-anna', campaignId: null, campaignResponse: null }),
        update: jest.fn(async (a: any) => { updated.push(a.data); return { id: 'call1', ...a.data }; }),
      },
      employee: { findFirst: jest.fn(async () => ({ id: role === 'manager' ? 'emp-boss' : 'emp-bob' })) },
    };
    const svc = new CallingService(db as never, {} as never);
    const user = { id: role === 'manager' ? 'boss' : 'bob', role } as never;
    return { svc, user, created, updated, db };
  };

  it('a logged call keeps its campaign, how it went and the answer', async () => {
    const { svc, user, created } = make('sales');
    await svc.log(user, { agencyId: 'ag1', campaignId: 'camp1', campaignCallStatus: 'called', campaignResponse: 'confirmed', provider: 'manual' });
    expect(created[0]).toMatchObject({ campaignId: 'camp1', campaignCallStatus: 'called', campaignResponse: 'confirmed', agencyId: 'ag1' });
  });

  it('an older form sending yesterday\'s words is stored in today\'s', async () => {
    const { svc, user, created } = make('sales');
    await svc.log(user, { agencyId: 'ag1', campaignId: 'camp1', campaignResponse: 'yes', campaignCallStatus: 'shouted', provider: 'manual' });
    expect(created[0]).toMatchObject({ campaignResponse: 'confirmed', campaignCallStatus: null });
  });

  it('an ordinary call is logged exactly as before', async () => {
    const { svc, user, created } = make('sales');
    await svc.log(user, { agencyId: 'ag1', provider: 'manual', campaignCallStatus: 'called' });
    expect(created[0]).toMatchObject({ campaignId: null, campaignResponse: null, campaignCallStatus: null });
  });

  it('a closed or missing campaign is refused, not silently dropped', async () => {
    await expect(make('sales', { campaign: { id: 'camp1', active: false } }).svc.log({ id: 'bob' } as never, { agencyId: 'ag1', campaignId: 'camp1' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(make('sales', { campaign: null }).svc.log({ id: 'bob' } as never, { agencyId: 'ag1', campaignId: 'gone' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('an answer without a campaign is not kept', async () => {
    const { svc, user, created } = make('sales');
    await svc.log(user, { agencyId: 'ag1', campaignResponse: 'yes' });
    expect(created[0].campaignResponse).toBeNull();
  });

  it('another salesperson cannot tag someone else\'s call; its maker and a manager can', async () => {
    await expect(make('sales').svc.tagCall({ id: 'bob', role: 'sales' } as never, 'call1', { campaignId: 'camp1', campaignResponse: 'confirmed' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    const anna = make('sales');
    await anna.svc.tagCall({ id: 'user-anna', role: 'sales' } as never, 'call1', { campaignId: 'camp1', campaignCallStatus: 'call_back', campaignResponse: 'interested' });
    expect(anna.updated[0]).toEqual({ campaignId: 'camp1', campaignCallStatus: 'call_back', campaignResponse: 'interested', campaignTargetId: null });
    const boss = make('manager');
    await boss.svc.tagCall(boss.user, 'call1', { campaignId: null });
    expect(boss.updated[0]).toEqual({ campaignId: null, campaignCallStatus: null, campaignResponse: null, campaignTargetId: null });
  });

  it('moving a call to another campaign drops its link to the old list; keeping it keeps the link and status', async () => {
    const tagged = { id: 'call1', employeeId: 'emp-anna', createdById: 'user-anna', campaignId: 'camp1', campaignResponse: 'pending', campaignCallStatus: 'busy', campaignTargetId: 't1' };
    const same = make('manager', { call: tagged });
    await same.svc.tagCall(same.user, 'call1', { campaignId: 'camp1', campaignResponse: 'confirmed' });
    expect(same.updated[0]).toEqual({ campaignId: 'camp1', campaignCallStatus: 'busy', campaignResponse: 'confirmed', campaignTargetId: 't1' });
    const moved = make('manager', { call: tagged, campaign: { id: 'camp2', active: true } });
    await moved.svc.tagCall(moved.user, 'call1', { campaignId: 'camp2', campaignResponse: 'confirmed' });
    expect(moved.updated[0]).toEqual({ campaignId: 'camp2', campaignCallStatus: null, campaignResponse: 'confirmed', campaignTargetId: null });
  });

  it('the answer on a call already in a closed campaign can still be corrected', async () => {
    const m = make('manager', {
      campaign: { id: 'camp1', active: false },
      call: { id: 'call1', employeeId: 'emp-anna', createdById: 'user-anna', campaignId: 'camp1', campaignResponse: 'maybe', campaignCallStatus: null, campaignTargetId: null },
    });
    await m.svc.tagCall(m.user, 'call1', { campaignId: 'camp1', campaignResponse: 'confirmed' });
    expect(m.updated[0]).toEqual({ campaignId: 'camp1', campaignCallStatus: null, campaignResponse: 'confirmed', campaignTargetId: null });
  });

  it('a campaign that ends before it starts is refused', async () => {
    const m = make('manager');
    await expect(m.svc.createCampaign(m.user, { name: 'Grand Opening', startsOn: '2026-12-20', endsOn: '2026-12-01' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await m.svc.createCampaign(m.user, { name: 'Grand Opening - LOVE IT SHOWROOM', startsOn: '2026-12-08' });
    expect(m.db.callCampaign.create).toHaveBeenCalled();
  });
});

describe('the endpoints and screens', () => {
  const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'calling', 'calling.controller.ts'), 'utf8');

  it('only managers start, rename or close a campaign', () => {
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\s*@Post\('campaigns'\)/);
    expect(ctl).toMatch(/@Roles\('admin', 'super_admin', 'manager'\)\s*@Patch\('campaigns\/:id'\)/);
  });

  it('the hourly phone sync never clears what a call was for', () => {
    // A call tagged after it arrived from SureMDM is updated by every later sync; the sync must not
    // write the campaign fields, or the next hour would undo the tagging.
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'calling', 'calling.service.ts'), 'utf8');
    const sync = svc.slice(svc.indexOf('async syncFromSureMdm('), svc.indexOf('private async myEmployeeId('));
    expect(sync.length).toBeGreaterThan(500);
    expect(sync).not.toMatch(/campaign/i);
  });

  it('the report moved to the special task, behind its access levels and closed to agency logins', () => {
    expect(ctl).not.toContain("@Get('campaigns/:id/report')");
    const st = readFileSync(join(__dirname, '..', '..', 'src', 'calling', 'special-task.controller.ts'), 'utf8');
    expect(st).toMatch(/@Controller\('calls\/campaigns'\)\s*@UseGuards\(InternalOnlyGuard\)/);
    expect(st).toContain("@Get(':id/report')");
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'calling', 'special-task.service.ts'), 'utf8');
    expect(svc).toContain('async report(user: RequestUser, id: string, q: SpecialTaskQuery) {\n    const s = await this.scope(user);');
  });

  it('both forms that log a call ask what it was for', () => {
    expect(WEB('pages', 'CallsPage.tsx')).toContain('<CallCampaignFields value={campaign} onChange={setCampaign} />');
    expect(WEB('components', 'agency', 'AgencyQuickActions.tsx')).toContain('<CallCampaignFields value={campaign} onChange={setCampaign} />');
    expect(WEB('pages', 'CallsPage.tsx')).toContain('...campaignPayload(campaign)');
    expect(WEB('components', 'agency', 'AgencyQuickActions.tsx')).toContain('...campaignPayload(campaign)');
  });

  it('a call from the phone can be tagged afterwards, on the Call Log', () => {
    expect(WEB('pages', 'CallsPage.tsx')).toContain('<CallCampaignTag call={c} campaigns={campaigns} onSaved={load} />');
  });

  it('the report is routed and linked from the Call Log', () => {
    expect(WEB('App.tsx')).toContain('<Route path="/calls/invites" element={<CallCampaignsPage />} />');
    expect(WEB('pages', 'CallsPage.tsx')).toContain('onClick={() => navigate(CAMPAIGN_REPORT_PATH)}');
  });

  it('a result figure filters by that result, and a salesperson opens their customer call list', () => {
    const page = WEB('pages', 'CallCampaignsPage.tsx');
    expect(page).toContain("onClick={() => setResult(result === 'confirmed' ? '' : 'confirmed')}");
    expect(page).toContain('onClick={() => openPerson(p)}');
    expect(page).toMatch(/const openPerson = \(p: TaskPerson\) => \{[\s\S]*?setEmployeeId\(p\.employeeId \?\? ''\);\s*setView\('customers'\);/);
  });
});
