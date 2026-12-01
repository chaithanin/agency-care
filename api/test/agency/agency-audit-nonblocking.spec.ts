import { readFileSync } from 'fs';
import { join } from 'path';
import { AgencyService } from '../../src/agency/agency.service';
import { auditChanges } from '../../src/audit/audit-record';

/**
 * The agency's older History rows never fail the save (owner, 2026-12-01: "fix it too").
 *
 * What was wrong: create, edit, submit, approve and send-back wrote their audit row with an awaited
 * `prisma.auditLog.create` and no catch. The agency was already saved, so a failing audit table
 * turned a successful save into an error on screen (the user retries; an approval could be sent
 * twice). The edit row also copied every changed value - an agency's phone, email or LINE id
 * went into the log.
 *
 * Now the five rows go through `auditRow`: not awaited, never thrown, same shape. The edit row names
 * every changed field but copies only short, non-private values.
 */

type Row = Record<string, any>;

function service(agency: Row, auditCreate: jest.Mock) {
  const prisma: Row = {
    agency: { findUnique: jest.fn(async () => agency), update: jest.fn(async ({ data }: Row) => ({ ...agency, ...data })) },
    auditLog: { create: auditCreate },
  };
  const svc = Object.create(AgencyService.prototype) as Row;
  Object.assign(svc, { prisma, logger: { warn: jest.fn() }, sendWelcomeEmail: jest.fn(), sendFirstLineGreeting: jest.fn(), onboardingAuto: { autoStart: jest.fn(async () => undefined) } });
  return { svc, prisma };
}

const tick = () => new Promise((r) => setImmediate(r));

describe('a failing audit table does not fail the agency save', () => {
  it.each([
    ['submit', (s: Row) => s.submitForApproval('ag1', 'u1')],
    ['approve', (s: Row) => s.approveAgency('ag1', 'u-admin')],
    ['send back', (s: Row) => s.rejectAgency('ag1', 'u-admin', 'Tax ID missing')],
  ])('%s: the audit rejects, the save still resolves', async (_n, run) => {
    const status = _n === 'submit' ? 'draft' : 'pending_approval';
    const failing = jest.fn(() => Promise.reject(new Error('audit_logs is down')));
    const { svc, prisma } = service({ id: 'ag1', name: 'Sea View', approvalStatus: status, email: null, code: 'AG1', assignments: [] }, failing);
    await expect(run(svc)).resolves.toBeTruthy();
    await tick();
    expect(prisma.agency.update).toHaveBeenCalled();
    expect(failing).toHaveBeenCalledTimes(1); // still written - just not waited on
  });

  it('a synchronous throw from the audit table is swallowed too', async () => {
    const throwing = jest.fn(() => { throw new Error('boom'); });
    const { svc } = service({ id: 'ag1', name: 'Sea View', approvalStatus: 'pending_approval', email: null, code: 'AG1', assignments: [] }, throwing);
    await expect(svc.rejectAgency('ag1', 'u-admin', 'x')).resolves.toBeTruthy();
  });

  it('the row is unchanged in shape: approve still records the decision', async () => {
    const ok = jest.fn(async () => ({}));
    const { svc } = service({ id: 'ag1', name: 'Sea View', approvalStatus: 'pending_approval', email: null, code: 'AG1', assignments: [] }, ok);
    await svc.approveAgency('ag1', 'u-admin');
    await tick();
    expect(ok.mock.calls[0][0].data).toMatchObject({ userId: 'u-admin', action: 'approve', entity: 'agency', entityId: 'ag1' });
  });
});

describe('the source', () => {
  const src = readFileSync(join(__dirname, '../../src/agency/agency.service.ts'), 'utf8');

  it('only the communication log (the action itself, already caught) still awaits a direct audit write', () => {
    const awaited = src.match(/await this\.prisma\.auditLog\.create\(/g) ?? [];
    expect(awaited).toHaveLength(1);
    const at = src.indexOf('await this.prisma.auditLog.create(');
    expect(src.slice(at, at + 300)).toContain("action: 'communication'");
    expect(src.slice(at, at + 400)).toContain('.catch(');
  });

  it('the edit row is built by the private-value filter, not from raw snapshots', () => {
    expect(src).toMatch(/const meta = safeChanges\(before as never, after as never, changes/);
    expect(src).not.toMatch(/const beforeSnap = Object\.fromEntries/);
  });
});

describe('what the edit row keeps', () => {
  it('names a changed phone / email / LINE id but never copies them; a name change is copied', () => {
    const before = { name: 'Sea View', phone: '0811111111', email: 'a@x.com', lineId: 'seaview', zone: 'North' };
    const after = { name: 'Sea View Co', phone: '0822222222', email: 'b@x.com', lineId: 'seaview2', zone: 'North' };
    const meta = auditChanges(before, after, ['name', 'phone', 'email', 'lineId'], { name: after.name });
    expect(meta.changes).toEqual(['name', 'phone', 'email', 'lineId']);
    expect(JSON.stringify(meta)).not.toMatch(/0811111111|0822222222|a@x\.com|b@x\.com|seaview2/);
    expect(meta.after).toMatchObject({ name: 'Sea View Co' });
  });
});
