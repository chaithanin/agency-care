import { readFileSync } from 'fs';
import { join } from 'path';
import { AppointmentController } from '../../src/appointment/appointment.controller';

/**
 * Activity Calendar → Overview (owner, 2026-12-10): "add time of activities, show report, and
 * activities plan, fix when we click on activities and go back need to show same date we was before".
 */

type Row = Record<string, any>;
function serverWith(plans: Row[]) {
  const db = {
    appointment: { count: async () => 0, findMany: async () => [] },
    visitPlan: { findMany: async () => plans },
  };
  return new AppointmentController(db as never, {} as never, {} as never, {} as never, {} as never);
}
const plan = (over: Row = {}): Row => ({
  id: 'p1', status: 'done', planDate: '2026-12-10', actionType: 'call', workflowTemplate: 'call_appointment', agency: null, employee: null, ...over,
});

describe('a plan on the Overview carries when it was done, and keeps the plan apart from the report', () => {
  it('the call, the check-in and the report each send their time', async () => {
    const called = new Date('2026-12-10T03:42:00Z');
    const d = await serverWith([plan({
      planTime: null, communicationType: 'call', plannedCommunicationType: 'call', communicationPlatform: 'Others', communicationPlatformOther: 'LINE call',
      communicationAt: called, checkin: { checkinAt: new Date('2026-12-10T02:00:00Z'), checkOutAt: null },
      report: { summary: 'Agreed a visit', recipientName: 'Khun Ann', createdAt: new Date('2026-12-10T04:00:00Z') },
    })]).dashboard('2026-12-10', '2026-12-10') as Row;
    const row = d.todayItems[0];
    expect(row).toMatchObject({ communicationType: 'call', plannedCommunicationType: 'call', communicationPlatform: 'LINE call', communicationAt: called });
    expect(row.checkInAt).toEqual(new Date('2026-12-10T02:00:00Z'));
    expect(row.planReport).toMatchObject({ recipientName: 'Khun Ann', summary: 'Agreed a visit' });
  });

  it('a call only planned is not reported as made', async () => {
    const d = await serverWith([plan({ status: 'planned', communicationType: null, plannedCommunicationType: 'call', report: null })])
      .dashboard('2026-12-10', '2026-12-10') as Row;
    expect(d.todayItems[0]).toMatchObject({ communicationType: null, plannedCommunicationType: 'call', communicationAt: null, checkInAt: null });
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/AppointmentPage.tsx'), 'utf8');

  it('shows the time, the plan and the report on every row', () => {
    expect(page).toContain('const t = overviewTimes(a);');
    expect(page).toContain('<OverviewSection title="Plan"');
    expect(page).toContain("empty={sec.reported ? 'Reported, nothing written' : 'No report yet'}");
  });

  it('keeps the dates and filters in the address, replaced, so Back returns to them', () => {
    for (const k of ['ovFrom', 'ovTo', 'ovSales', 'ovClosers', 'ovCats', 'ovStatus', 'ovFig', 'cal', 'date', 'from', 'to']) {
      expect(page).toMatch(new RegExp(`\\b${k}: `));
    }
    expect(page).toContain("setSearchParams(next, { replace: true })");
    expect(page).toContain("useState(() => dayParam(searchParams.get('ovFrom')))");
  });
});
