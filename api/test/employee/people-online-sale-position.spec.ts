import { PeopleService } from '../../src/people/people.service';
import { POSITIONS, legacyPositionFor } from '../../src/prisma/people-seed';

/**
 * Owner, 2026-11-27: Osman was set to Online Sale on the Employees page; saving his profile on the
 * People page (any field) would have written 'sales' over it, because the form sends positionId
 * with every save and the master had no position that maps to 'online_sale'.
 */
function fake(emp: any) {
  const positions: Record<string, string> = { pSales: 'SALES_EXECUTIVE', pOnline: 'ONLINE_SALE', pCloser: 'CLOSER' };
  const prisma: any = {
    employee: {
      findUnique: async () => ({ ...emp }),
      update: jest.fn(async ({ data }: any) => Object.assign(emp, data)),
    },
    jobPosition: { findUnique: async ({ where }: any) => (positions[where.id] ? { code: positions[where.id] } : null) },
    user: { update: jest.fn(async () => ({})) },
  };
  // the profile and login writers are faked: this spec is about the position rule
  const employees = { update: jest.fn(async () => ({})), checkCode: jest.fn(async (_i: string, c: string) => c) };
  const users = { update: jest.fn(async () => ({})), checkEmail: jest.fn(async (_i: string, e: string) => e) };
  return { svc: new PeopleService(prisma, { log: jest.fn(async () => undefined) } as any, employees as any, users as any), prisma, emp, employees };
}
const admin = { id: 'a1', role: 'admin', activeRole: 'admin' } as any;

describe('the Online Sale position on the People page', () => {
  it('the master has it, appended last (seed ids are by index), and it maps to online_sale', () => {
    expect(POSITIONS[POSITIONS.length - 1]).toEqual({ code: 'ONLINE_SALE', name: 'Online Sale', dept: 'SALES' });
    expect(new Set(POSITIONS.map((p) => p.code)).size).toBe(POSITIONS.length);
    expect(legacyPositionFor('ONLINE_SALE')).toBe('online_sale');
    expect(legacyPositionFor('SALES_EXECUTIVE')).toBe('sales');
    expect(legacyPositionFor('CLOSER')).toBe('closer');
  });

  it('saving the profile with the SAME position leaves the position alone', async () => {
    const { svc, emp, employees } = fake({ id: 'e1', userId: 'u1', positionId: 'pSales', position: 'online_sale', name: 'Osman' });
    await svc.updateEmployeeProfile(admin, 'e1', { positionId: 'pSales', phone: '0800000000' } as any);
    expect(emp.position).toBe('online_sale');
    expect(employees.update).toHaveBeenCalledWith('e1', { phone: '0800000000' }, 'a1'); // the phone still saved
  });

  it('choosing a different position still sets the old field with it', async () => {
    const a = fake({ id: 'e1', userId: 'u1', positionId: 'pSales', position: 'sales', name: 'A' });
    await a.svc.updateEmployeeProfile(admin, 'e1', { positionId: 'pOnline' } as any);
    expect(a.emp).toMatchObject({ positionId: 'pOnline', position: 'online_sale' });
    const b = fake({ id: 'e2', userId: 'u2', positionId: 'pOnline', position: 'online_sale', name: 'B' });
    await b.svc.updateEmployeeProfile(admin, 'e2', { positionId: 'pCloser' } as any);
    expect(b.emp).toMatchObject({ positionId: 'pCloser', position: 'closer' });
  });
});
