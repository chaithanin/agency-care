import { readFileSync } from 'fs';
import { join } from 'path';
import { SELLER_ROLE_MIGRATION_STATEMENTS, applySellerRoleMigrations } from '../../src/assignment/seller-role.migrations';
import { applySellerChange, applySellerChanges, readSellerRows } from '../../src/assignment/agency-sellers';
import { leadInSight, leadSightWhere, type Sight } from '../../src/common/customer-sight';

/**
 * People who look after one agency (owner, 2026-12-22): a main seller and a co-seller; since
 * 2026-12-28 any number of co-sellers. The rules are tested in agency-sellers.rules.spec.ts; this is
 * the column, the writes, and that each place uses them.
 */

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');

describe('the column', () => {
  it('is one column with a default, added only if missing, mirroring the schema', () => {
    expect(SELLER_ROLE_MIGRATION_STATEMENTS).toEqual([`ALTER TABLE "agency_assignments" ADD COLUMN IF NOT EXISTS "role" TEXT NOT NULL DEFAULT 'main'`]);
    const model = read('api', 'prisma', 'schema.prisma').match(/model AgencyAssignment \{[\s\S]*?\n\}/)![0];
    expect(model).toMatch(/\n\s+role\s+String\s+@default\("main"\)/);
    expect(model).toContain('@@map("agency_assignments")');
  });

  it('says how to undo it, and is run last at start-up with its own log line', async () => {
    expect(read('api', 'src', 'assignment', 'seller-role.migrations.ts')).toContain('ALTER TABLE "agency_assignments" DROP COLUMN IF EXISTS "role";');
    const prisma = read('api', 'src', 'prisma', 'prisma.service.ts');
    const line = prisma.split('\n').find((l) => l.includes('applySellerRoleMigrations(this)'))!;
    expect(line).toContain(".then(() => this.logger.log('Agency seller role column ready'))");
    expect(line).toContain('.catch((e) => this.logger.error(');
    expect(prisma.indexOf('applySellerRoleMigrations(this)')).toBeGreaterThan(prisma.indexOf('applyAgencyWechatMigrations(this)'));
    const ran: string[] = [];
    await applySellerRoleMigrations({ $executeRawUnsafe: async (sql: string) => { ran.push(sql); } });
    expect(ran).toEqual([...SELLER_ROLE_MIGRATION_STATEMENTS]);
  });
});

describe('writing a change', () => {
  const fakeDb = () => {
    const calls: { op: string; args: any }[] = [];
    const rec = (op: string) => async (args: any) => { calls.push({ op, args }); return { count: 0 }; };
    return {
      calls,
      agencyAssignment: {
        findMany: async (args: any) => { calls.push({ op: 'findMany', args }); return [{ agencyId: 'A', employeeId: 'm', role: 'main', isActive: true, assignedAt: new Date(), employee: { position: 'sales' } }]; },
        updateMany: rec('updateMany'), upsert: rec('upsert'), createMany: rec('createMany'),
      },
    } as any;
  };

  it('reads the active rows with the position', async () => {
    const db = fakeDb();
    const rows = await readSellerRows(db, 'A');
    expect(rows[0].position).toBe('sales');
    expect(db.calls[0].args.where).toEqual({ agencyId: { in: ['A'] }, isActive: true });
    expect(await readSellerRows(db, [])).toEqual([]);
  });

  it('ends first, then sets; somebody staying keeps their date, somebody new gets today', async () => {
    const db = fakeDb();
    const before = [{ employeeId: 'm', role: 'main', isActive: true }, { employeeId: 'c', role: 'co', isActive: true }];
    await applySellerChange(db, 'A', { end: ['m'], set: [{ employeeId: 'c', role: 'main' }, { employeeId: 'n', role: 'co' }] }, before);
    expect(db.calls.map((c: any) => c.op)).toEqual(['updateMany', 'upsert', 'upsert']);
    expect(db.calls[0].args).toEqual({ where: { agencyId: 'A', employeeId: { in: ['m'] }, isActive: true }, data: { isActive: false } });
    expect(db.calls[1].args.update).toEqual({ role: 'main' });
    expect(db.calls[2].args.create).toEqual({ agencyId: 'A', employeeId: 'n', isActive: true, role: 'co' });
    expect(db.calls[2].args.update).toMatchObject({ isActive: true, role: 'co' });
    expect(db.calls[2].args.update.assignedAt).toBeInstanceOf(Date);
  });

  it('many agencies at once: one end, a role update for those staying, create + reactivate for new ones', async () => {
    const db = fakeDb();
    await applySellerChanges(db, [
      { agencyId: 'A', change: { end: ['m'], set: [{ employeeId: 'n', role: 'main' }, { employeeId: 'c', role: 'co' }] }, before: [{ employeeId: 'm' }, { employeeId: 'c' }] },
      { agencyId: 'B', change: { end: [], set: [{ employeeId: 'n', role: 'main' }] }, before: [{ employeeId: 'n' }] },
    ]);
    const ops = db.calls.map((c: any) => `${c.op}:${JSON.stringify(c.args.data?.role ?? c.args.data?.[0]?.role ?? c.args.data?.isActive)}`);
    expect(ops).toEqual(['updateMany:false', 'updateMany:"main"', 'createMany:"main"', 'updateMany:"main"', 'updateMany:"co"']);
    expect(db.calls[0].args.where).toEqual({ isActive: true, OR: [{ agencyId: 'A', employeeId: 'm' }] });
    expect(db.calls[1].args.where).toEqual({ isActive: true, OR: [{ agencyId: 'B', employeeId: 'n' }] });
    expect(db.calls[2].args).toEqual({ data: [{ agencyId: 'A', employeeId: 'n', isActive: true, role: 'main' }], skipDuplicates: true });
    expect(db.calls[4].args.where).toEqual({ isActive: true, OR: [{ agencyId: 'A', employeeId: 'c' }] });
  });
});

describe('main and co-seller see the agency\'s customers, without becoming their seller', () => {
  const sight: Sight = { all: false, employeeIds: ['e-co'], userIds: ['u-co'], teamIds: [], dealLeadIds: [], dealAgencyIds: [], agencyIds: ['A'] };

  it('a customer of an agency assigned to them is in sight, another agency\'s is not', () => {
    expect(leadInSight(sight, { id: 'l1', ownerIds: ['e-main'], agencyId: 'A' })).toBe(true);
    expect(leadInSight(sight, { id: 'l2', ownerIds: ['e-main'], agencyId: 'B' })).toBe(false);
    expect(leadSightWhere(sight)!.OR).toContainEqual({ agencyId: { in: ['A'] } });
  });

  it('a sight built without agencies leaves that path out', () => {
    const { agencyIds: _, ...old } = sight as any;
    expect(leadInSight(old, { id: 'l1', ownerIds: ['e-main'], agencyId: 'A' })).toBe(false);
    expect(JSON.stringify(leadSightWhere(old))).not.toContain('agencyId');
  });

  it('sightFor reads the person\'s active agencies; the customer checks read the customer\'s agency', () => {
    const src = read('api', 'src', 'common', 'customer-sight.ts');
    // only agencies they share with another seller (not a support manager): one seller is as before
    expect(src).toContain('employeeId: { notIn: employeeIds },');
    expect(src).toContain('employee: { position: { notIn: [...SUPPORT_MANAGER_POSITIONS] as never } },');
    expect(src).toContain('const shared = uniq(assigned.map((a) => a.agencyId));');
    expect(src).toContain('...(shared.length ? { agencyIds: shared } : {}),');
    expect(src).toContain('select: { id: true, ownerIds: true, closerIds: true, teamId: true, agencyId: true }');
    for (const f of [['agency', 'agency.service.ts'], ['automation', 'automation.service.ts'], ['conversation-log', 'conversation-log.service.ts'],
      ['customer-lead', 'customer-lead.service.ts'], ['deals', 'deal-sight.ts'], ['inbox', 'inbox-lead.service.ts']]) {
      expect(read('api', 'src', ...f)).not.toMatch(/closerIds: true, teamId: true(?!, agencyId)/);
    }
  });
});

describe('each place uses the main seller, and keeps the co-seller', () => {
  const src = (...p: string[]) => read('api', 'src', ...p);

  it('adding, taking off and the agency form go through the rules', () => {
    const svc = src('assignment', 'assignment.service.ts');
    expect(svc).toContain('addSeller(before, { employeeId: it.employeeId');
    expect(svc).toContain('removeSeller(');
    expect(svc).toContain('setSellers(');
    // customers move only to a person who becomes the MAIN seller
    expect(svc).toContain("change.set.some((w) => w.employeeId === it.employeeId && w.role === 'main')");
    const ctl = src('assignment', 'assignment.controller.ts');
    expect(ctl).toContain("@Put('sellers')");
    expect(ctl).toMatch(/@Roles\('admin', 'closer', 'sales', 'staff'\)\s*\n\s*@Put\('sellers'\)/);
  });

  it('the agency form sends every co-seller; a page that sends one coId still works (2026-12-28)', () => {
    const ctl = src('assignment', 'assignment.controller.ts');
    expect(ctl).toMatch(/@IsArray\(\)\s*\n\s*@ArrayMaxSize\(50\)\s*\n\s*@IsString\(\{ each: true \}\)\s*\n\s*coIds\?: string\[\] \| null;/);
    expect(ctl).toContain('const coIds = dto.coIds ?? (dto.coId ? [dto.coId] : []);');
    // every person named is checked as an assignment, not only the first two
    expect(ctl).toContain('assertMaySetSellers(user, dto.agencyId, [dto.mainId, ...coIds])');
    const svc = src('assignment', 'assignment.service.ts');
    expect(svc).toContain('const named = [...new Set([next.mainId, ...next.coIds].filter(Boolean) as string[])];');
    expect(svc).toContain('return { ok: true, mainId: change.set.find((w) => w.role === \'main\')?.employeeId ?? null, coIds, coId: coIds[0] ?? null };');
  });

  it('nothing refuses a seller for want of a seat any more', () => {
    for (const f of [['assignment', 'agency-sellers.rules.ts'], ['agency-transfer', 'agency-transfer.service.ts'], ['assignment', 'assignment.service.ts']]) {
      expect(src(...f)).not.toMatch(/SELLERS_FULL|MAX_SELLERS|freeSeats/);
    }
  });

  it('a published plan, auto-assign and a transfer give the agency to a main seller without ending the co-seller', () => {
    expect(src('assignment-plan', 'assignment-plan.service.ts')).toContain('applySellerChanges(tx, ');
    expect(src('assignment-plan', 'assignment-plan.service.ts')).toContain('giveToMain');
    expect(src('autoassign', 'autoassign.service.ts')).toContain('giveToMain');
    expect(src('agency-transfer', 'agency-transfer.service.ts')).toContain('giveToMain');
    expect(src('agency-transfer', 'agency-transfer.service.ts')).toContain('addSeller');
  });

  it('credit, commission, onboarding, targets and the welcome go to the main seller', () => {
    expect(src('home', 'home.service.ts')).toContain('mainByAgency.get(d.agencyId) ?? owners[0]');
    expect(src('report', 'report.service.ts')).toContain('mainSellerId(c.agency.assignments)');
    expect(src('agency-onboarding', 'agency-onboarding.service.ts')).toContain('sellerFor(agency, [mainSellerId(agency.assignments)])');
    const sched = src('scheduling', 'scheduling.service.ts');
    expect(sched).toContain('const assignMap = await this.mainAgencyCounts({ isActive: true });');
    expect(sched).toContain('(mainMap.get(sel.id) || 0) * RULES.VISITS_PER_AGENCY');
    expect(src('agency', 'agency.service.ts')).toContain('sellerRoles(agency.assignments).main?.employee');
    expect(src('agency', 'agency.service.ts')).toContain('assignments: withSeats(');
  });
});

describe('the screens', () => {
  const web = (...p: string[]) => read('web', 'src', ...p);

  it('the agency form has Main seller and Co-sellers (several), saved in one call', () => {
    const form = web('components', 'AddAgencyDialog.tsx');
    expect(form).toContain('label="Main seller"');
    expect(form).toContain('label="Co-sellers"');
    expect(form).toContain("api.put<{ mainId: string | null; coIds?: string[] }>('/assignments/sellers'");
    expect(form).toContain('agencyId, mainId: sellerId || null, coIds: sellerId ? coSellerIds : [],');
    expect(form).toMatch(/<Autocomplete\s+multiple\s/);
    // the main seller is never also a co-seller
    expect(form).toContain('options={sellerChoices.filter((s) => s.id !== sellerId)}');
    expect(form).toContain('setCoSellerIds((ids) => (v ? ids.filter((id) => id !== v) : []));');
    expect(form).not.toContain("api.post('/assignments', { agencyId, employeeId: sellerId })");
    // no more "from before an agency had a main seller and a co-seller" warning: every seller has a seat
    expect(form).not.toContain('extraSellers');
  });

  it('the agency list tags each co-seller and always has a + to add more (owner, 2026-12-28)', () => {
    const page = web('pages', 'AgenciesPage.tsx');
    expect(page).toContain("x.seat === 'co' ? `${x.employee.name} (co)` : x.employee.name");
    expect(page).not.toContain('hasBothSeats');
    expect(page).toContain('{canAssign && (\n                      <Button size="small" onClick={() => openAddSeller(a)}>');
    // the + sits in the Assigned seller cell of the table AND of the phone card
    expect(page.split('{canAssign && addSellerPlus(a)}').length - 1).toBe(2);
    expect(page).toContain('<Tooltip title="Add a seller">');
    expect(page).toContain('aria-label={`Add a seller to ${a.name}`}');
    // the Assign dialog takes several people at once, with their faces
    expect(page).toMatch(/<Autocomplete multiple autoHighlight disableCloseOnSelect/);
    expect(page).toContain("await api.post('/assignments', { agencyId: assignFor.id, employeeId: e.id });");
    expect(page).toContain('<StaffName name={`${e.name} (${e.code})`} employeeId={e.id} size={22} />');
  });

  it('the agency page, its card and its info name every co-seller', () => {
    expect(web('pages', 'AgencyDetailPage.tsx')).toContain("e.seat === 'main' ? 'Main' : 'Co-seller'");
    expect(web('components', 'AgencyCard.tsx')).toContain("e.seat === 'co' && <Typography variant=\"caption\" color=\"text.secondary\">(co-seller)</Typography>");
    const info = web('components', 'AgencyInfoDialog.tsx');
    expect(info).toContain("{coEmps.length === 1 ? 'Co-seller' : 'Co-sellers'}");
    expect(info).toContain('{coEmps.map((e) => <StaffName key={e.id} name={e.name} employeeId={e.id} size={20} />)}');
  });

  it('bulk assign and restore no longer say an agency is full', () => {
    expect(web('components', 'agency', 'BulkAssignDialog.tsx')).not.toContain('a main seller and a co-seller');
    expect(web('pages', 'EmployeesPage.tsx')).not.toContain('skipped: they already have a main seller');
    expect(web('pages', 'EmployeesPage.tsx')).not.toContain('Has a main seller (');
  });
});
