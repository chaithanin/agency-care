import 'reflect-metadata';
import { DepositsService } from '../../src/deposits/deposits.service';

/**
 * The deposit follow-up switch governs the button too (owner, 2026-11-19).
 *
 * `deposit_followup` in Notification Center stopped the 08:00 job, but the "Send LINE follow-up"
 * button on Deposit Tracking sent anyway. Now both obey it. Switched off, the button still refreshes
 * the risk score but sends nothing and does not mark the deposit as followed up.
 */
function make(on: boolean) {
  const updates: any[] = [];
  const pushes: any[] = [];
  const db = {
    agencyDeposit: {
      findUnique: jest.fn(async () => ({
        id: 'd1', createdAt: new Date('2026-11-01T00:00:00Z'), depositDate: null, depositAmount: 50000,
        depositCurrency: 'THB', depositStatus: 'pending', lastFollowupDate: null,
        lead: { agencyName: 'Royal Property', contactPerson: 'K. Ann', assignedTo: { lineUserId: 'U-line' } },
      })),
      update: jest.fn(async (a: any) => { updates.push(a.data); return {}; }),
    },
  };
  const line = { pushText: jest.fn(async (...a: any[]) => { pushes.push(a); return true; }) };
  const gate = { isOn: jest.fn(async (k: string) => (k === 'deposit_followup' ? on : true)) };
  const svc = new DepositsService(db as never, line as never, gate as never);
  return { svc, updates, pushes, gate };
}

describe('the follow-up button obeys the switch', () => {
  it('switched on: sends on LINE and marks the follow-up', async () => {
    const { svc, updates, pushes } = make(true);
    const r = await svc.sendFollowup('d1');
    expect(r.sent).toBe(true);
    expect(r.switchedOff).toBe(false);
    expect(pushes).toHaveLength(1);
    expect(updates[0].lastFollowupDate).toBeInstanceOf(Date);
  });

  it('switched off: sends nothing and says so', async () => {
    const { svc, pushes, gate } = make(false);
    const r = await svc.sendFollowup('d1');
    expect(gate.isOn).toHaveBeenCalledWith('deposit_followup');
    expect(pushes).toHaveLength(0);
    expect(r.sent).toBe(false);
    expect(r.switchedOff).toBe(true);
  });

  it('switched off: the risk score is refreshed, but the deposit is not marked as followed up', async () => {
    const { svc, updates } = make(false);
    await svc.sendFollowup('d1');
    expect(updates[0]).toHaveProperty('aiRiskScore');
    expect(updates[0]).not.toHaveProperty('lastFollowupDate');
  });
});
