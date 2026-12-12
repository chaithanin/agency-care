import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AgencyService } from './agency.service';

// Agency notes: the service rules only — the table and the red colour are exercised in the app.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function make(opts: { agency?: unknown } = {}) {
  const created: unknown[] = [];
  const svc: any = Object.create(AgencyService.prototype);
  svc['assertCanEditAgency'] = async () => undefined;
  svc['assertAgencyAccess'] = async () => undefined;
  svc['audited'] = () => undefined;
  svc['prisma'] = {
    agency: { findUnique: async () => ('agency' in opts ? opts.agency : { id: 'a1' }) },
    agencyNote: {
      create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { id: 'n1', ...data }; },
      findMany: async () => [],
    },
  };
  return { svc: svc as AgencyService, created };
}
const user = { id: 'u1', name: 'Nina', role: 'manager' } as never;

describe('AgencyService notes', () => {
  it('stores a trimmed note with who wrote it', async () => {
    const { svc, created } = make();
    await svc.addNote('a1', { body: '  Call before visiting  ' }, user);
    expect(created).toEqual([{ agencyId: 'a1', body: 'Call before visiting', createdById: 'u1', createdByName: 'Nina' }]);
  });

  it('refuses an empty or over-long note', async () => {
    const { svc, created } = make();
    await expect(svc.addNote('a1', { body: '   ' }, user)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addNote('a1', { body: 'x'.repeat(2001) }, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(created).toHaveLength(0);
  });

  it('refuses a note on an agency that does not exist', async () => {
    const { svc } = make({ agency: null });
    await expect(svc.addNote('nope', { body: 'hi' }, user)).rejects.toBeInstanceOf(NotFoundException);
  });
});
