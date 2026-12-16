import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  TYPED_CATEGORY, TYPE_NAME_MAX, agencyContactDefault, canManageRequestTypes, cleanContact, cleanTypeName, contactPhoneProblem,
  requestTypeProblem, sameTypeName, sortTypes, typeNameProblem, typeView,
} from '../../src/agency-requests/agency-request-types.rules';
import { AgencyRequestTypesService, REQUEST_TYPE_ENTITY } from '../../src/agency-requests/agency-request-types.service';
import { AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS, applyAgencyRequestTypesMigrations } from '../../src/agency-requests/agency-request-types.migrations';
import { REQUEST_KINDS } from '../../src/agency-requests/agency-requests.rules';

/**
 * Agency request types (owner, 2026-12-15: "more categories; the opened date; urgent / normal;
 * custom types; details; the contact person and phone"). Managers add and retire types; a General
 * Request Support request may carry one; the five fixed kinds stay exactly as they were.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

const MANAGER = { id: 'u-boss', name: 'Boss', role: 'manager', activeRole: 'manager' } as never;
const ADMIN = { id: 'u-admin', name: 'Admin', role: 'admin', activeRole: 'admin' } as never;
const SELLER = { id: 'u-me', name: 'Me', role: 'sales', activeRole: 'sales' } as never;
const CLOSER = { id: 'u-closer', name: 'Closer', role: 'closer', activeRole: 'closer' } as never;

describe('the rules', () => {
  it('only a manager, an admin or a super admin manages types - by their permanent role', () => {
    expect(canManageRequestTypes({ role: 'manager' })).toBe(true);
    expect(canManageRequestTypes({ role: 'admin' })).toBe(true);
    expect(canManageRequestTypes({ role: 'super_admin' })).toBe(true);
    expect(canManageRequestTypes({ role: 'closer' })).toBe(false);
    expect(canManageRequestTypes({ role: 'sales' })).toBe(false);
    // what RolesGuard reads: a view switched to manager is not a manager
    expect(canManageRequestTypes({ role: 'sales', activeRole: 'manager' } as never)).toBe(false);
    expect(canManageRequestTypes(null)).toBe(false);
  });

  it('a name is tidied, must be there, and has a length', () => {
    expect(cleanTypeName('  Sign   board ')).toBe('Sign board');
    expect(cleanTypeName(42)).toBe('');
    expect(typeNameProblem('')).toMatch(/name/);
    expect(typeNameProblem('x'.repeat(TYPE_NAME_MAX))).toBeNull();
    expect(typeNameProblem('x'.repeat(TYPE_NAME_MAX + 1))).toMatch(`${TYPE_NAME_MAX}`);
    expect(sameTypeName('Signboard', 'SIGNBOARD')).toBe(true);
    expect(sameTypeName('Signboard', 'Sign board')).toBe(false);
  });

  it('in use first, then by name', () => {
    const at = new Date('2026-12-15T00:00:00Z');
    const sorted = sortTypes([
      { name: 'zebra', retiredAt: null }, { name: 'Apple', retiredAt: at }, { name: 'banana', retiredAt: null },
    ]);
    expect(sorted.map((t) => t.name)).toEqual(['banana', 'zebra', 'Apple']);
    expect(typeView({ id: 't1', name: 'A', createdAt: at, retiredAt: at })).toMatchObject({ active: false });
  });

  it('a request may carry a type only on General Request Support, and only one in use', () => {
    const live = { name: 'Signboard', retiredAt: null };
    expect(requestTypeProblem('general_support', undefined, null)).toBeNull();
    expect(requestTypeProblem('general_support', '', null)).toBeNull();
    expect(requestTypeProblem('general_support', 't1', live)).toBeNull();
    expect(requestTypeProblem('complaint', 't1', live)).toMatch(/only for General Request Support/);
    expect(requestTypeProblem('general_support', 't1', null)).toMatch(/does not exist/);
    expect(requestTypeProblem('general_support', 't1', { name: 'Old', retiredAt: new Date() })).toMatch(/"Old" has been retired/);
    expect(requestTypeProblem('general_support', 5, live)).toMatch(/not valid/);
    expect(TYPED_CATEGORY).toBe('general_support');
  });

  it('the contact is kept on one line, cut to length, empty as null; a phone needs a digit', () => {
    expect(cleanContact({ contactName: '  Khun   Somchai ', contactPhone: ' 081 234 5678 ' }))
      .toEqual({ contactName: 'Khun Somchai', contactPhone: '081 234 5678' });
    expect(cleanContact({ contactName: '   ', contactPhone: 7 })).toEqual({ contactName: null, contactPhone: null });
    expect(cleanContact({ contactName: 'x'.repeat(500) }).contactName).toHaveLength(120);
    expect(cleanContact(undefined)).toEqual({ contactName: null, contactPhone: null });
    expect(contactPhoneProblem(null)).toBeNull();
    expect(contactPhoneProblem('+66 81-234-5678')).toBeNull();
    expect(contactPhoneProblem('ask the owner')).toMatch(/number/);
  });

  it('the contact starts from the agency record: its main contact, else its manager, else its owner', () => {
    expect(agencyContactDefault({ contactName: 'Nok', managerName: 'Mgr', ownerName: 'Own', phone: '0812' })).toEqual({ name: 'Nok', phone: '0812' });
    expect(agencyContactDefault({ contactName: '  ', managerName: 'Mgr', ownerName: 'Own' })).toEqual({ name: 'Mgr', phone: null });
    expect(agencyContactDefault({ ownerName: 'Own' })).toEqual({ name: 'Own', phone: null });
    expect(agencyContactDefault(null)).toEqual({ name: null, phone: null });
  });

  it('the five fixed kinds are untouched', () => {
    expect(REQUEST_KINDS).toEqual(['approval', 'team', 'advertising', 'materials', 'support']);
  });
});

// ─── the service ─────────────────────────────────────────────────────────────

type Row = { id: string; name: string; createdAt: Date; retiredAt: Date | null; createdById?: string | null; retiredById?: string | null };
function fakeTypes(seed: Row[] = []) {
  const rows = seed.map((r) => ({ ...r }));
  let n = 0;
  const audit = { log: jest.fn(async () => undefined) };
  const prisma = {
    agencyRequestType: {
      findMany: jest.fn(async (args?: { where?: { name?: { equals: string; mode: string } } }) => {
        const eq = args?.where?.name?.equals;
        return eq ? rows.filter((r) => r.name.toLowerCase() === eq.toLowerCase()) : [...rows];
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null),
      create: jest.fn(async ({ data }: { data: { name: string; createdById: string } }) => {
        if (rows.some((r) => r.name === data.name)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row = { id: `t${++n}`, createdAt: new Date(), retiredAt: null, retiredById: null, ...data };
        rows.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return { ...row };
      }),
    },
  };
  return { rows, prisma, audit, svc: new AgencyRequestTypesService(prisma as never, audit as never) };
}

const T0 = new Date('2026-12-01T00:00:00Z');

describe('adding and retiring types', () => {
  it('everybody reads the list, in use first; only a manager is told they may change it', async () => {
    const { svc } = fakeTypes([
      { id: 'a', name: 'Signboard', createdAt: T0, retiredAt: null },
      { id: 'b', name: 'Banner', createdAt: T0, retiredAt: T0 },
    ]);
    const forSeller = await svc.list(SELLER);
    expect(forSeller.canManage).toBe(false);
    expect(forSeller.types.map((t) => [t.name, t.active])).toEqual([['Signboard', true], ['Banner', false]]);
    expect((await svc.list(MANAGER)).canManage).toBe(true);
  });

  it('a manager adds one; it is recorded in the history', async () => {
    const { svc, rows, audit } = fakeTypes();
    const t = await svc.add(MANAGER, { name: '  Key   handover ' });
    expect(t).toMatchObject({ name: 'Key handover', active: true });
    expect(rows[0]).toMatchObject({ name: 'Key handover', createdById: 'u-boss' });
    expect(audit.log).toHaveBeenCalledWith('u-boss', 'create', REQUEST_TYPE_ENTITY, t.id, expect.objectContaining({ title: 'Key handover' }));
  });

  it('nobody else may add or retire one, and the refusal says why', async () => {
    const { svc, rows } = fakeTypes([{ id: 'a', name: 'Signboard', createdAt: T0, retiredAt: null }]);
    await expect(svc.add(SELLER, { name: 'X' })).rejects.toThrow(ForbiddenException);
    await expect(svc.add(CLOSER, { name: 'X' })).rejects.toThrow('Only a manager');
    await expect(svc.setRetired(SELLER, 'a', true)).rejects.toThrow(ForbiddenException);
    expect(rows).toHaveLength(1);
    expect(rows[0].retiredAt).toBeNull();
  });

  it('an empty name, or one already in use whatever its capitals, is refused', async () => {
    const { svc } = fakeTypes([{ id: 'a', name: 'Signboard', createdAt: T0, retiredAt: null }]);
    await expect(svc.add(MANAGER, { name: '   ' })).rejects.toThrow(BadRequestException);
    await expect(svc.add(MANAGER, { name: 'SIGNBOARD' })).rejects.toThrow(ConflictException);
  });

  it('adding a retired name brings the same row back instead of a second one', async () => {
    const { svc, rows } = fakeTypes([{ id: 'a', name: 'Signboard', createdAt: T0, retiredAt: T0, retiredById: 'u-x' }]);
    const t = await svc.add(ADMIN, { name: 'signboard' });
    expect(t).toMatchObject({ id: 'a', name: 'Signboard', active: true });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ retiredAt: null, retiredById: null });
  });

  it('two managers adding the same name at once: the second is told it exists', async () => {
    const { svc, prisma } = fakeTypes([{ id: 'a', name: 'Signboard', createdAt: T0, retiredAt: null }]);
    prisma.agencyRequestType.findMany.mockResolvedValueOnce([]); // the race: not there when looked for
    await expect(svc.add(MANAGER, { name: 'Signboard' })).rejects.toThrow(ConflictException);
  });

  it('retire and restore; asking for what it already is changes nothing; never deleted', async () => {
    const { svc, rows, prisma, audit } = fakeTypes([{ id: 'a', name: 'Signboard', createdAt: T0, retiredAt: null }]);
    const retired = await svc.setRetired(MANAGER, 'a', true);
    expect(retired.active).toBe(false);
    expect(rows[0].retiredById).toBe('u-boss');
    expect(audit.log).toHaveBeenLastCalledWith('u-boss', 'update', REQUEST_TYPE_ENTITY, 'a', expect.objectContaining({ note: 'retired the request type' }));
    prisma.agencyRequestType.update.mockClear();
    await svc.setRetired(MANAGER, 'a', true);
    expect(prisma.agencyRequestType.update).not.toHaveBeenCalled();
    const back = await svc.setRetired(MANAGER, 'a', false);
    expect(back.active).toBe(true);
    expect(rows[0]).toMatchObject({ retiredAt: null, retiredById: null });
    expect('delete' in prisma.agencyRequestType).toBe(false);
  });

  it('a missing type is not found; a body without true or false is refused', async () => {
    const { svc } = fakeTypes([{ id: 'a', name: 'Signboard', createdAt: T0, retiredAt: null }]);
    await expect(svc.setRetired(MANAGER, 'nope', true)).rejects.toThrow(NotFoundException);
    await expect(svc.setRetired(MANAGER, 'a', 'yes')).rejects.toThrow(BadRequestException);
  });
});

describe('the routes', () => {
  const CONTROLLER = SRC('agency-requests', 'agency-requests.controller.ts');

  it('reading is open to everybody signed in; adding and retiring name the manager roles', () => {
    expect(CONTROLLER).toMatch(/@Get\('types'\)\n\s+listTypes/);
    expect(CONTROLLER).toMatch(/@Roles\(\.\.\.ADMIN_ROLES\)\n\s+@Post\('types'\)/);
    expect(CONTROLLER).toMatch(/@Roles\(\.\.\.ADMIN_ROLES\)\n\s+@Patch\('types\/:id'\)/);
    expect(SRC('agency-requests', 'agency-requests.module.ts')).toContain('AgencyRequestTypesService');
  });
});

// ─── the database change ─────────────────────────────────────────────────────

describe('the migration: additive, idempotent, mirroring the schema', () => {
  const ALL = AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS.join('\n');

  it('only creates, and only if missing', () => {
    for (const sql of AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS) {
      expect(sql).toMatch(/^(CREATE TABLE IF NOT EXISTS|CREATE (UNIQUE )?INDEX IF NOT EXISTS|ALTER TABLE "help_requests" ADD COLUMN IF NOT EXISTS)/);
    }
    expect(ALL).not.toMatch(/\b(DROP|DELETE|UPDATE|TRUNCATE|RENAME|ALTER COLUMN)\b/i);
    // every added column may be empty: no request made before needs a value
    for (const sql of AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS.filter((s) => s.includes('ADD COLUMN'))) {
      expect(sql).not.toMatch(/NOT NULL/i);
    }
  });

  it('mirrors the models', () => {
    expect(SCHEMA).toMatch(/model AgencyRequestType \{[\s\S]*?@@map\("agency_request_types"\)/);
    for (const col of ['id', 'name', 'created_by_id', 'created_at', 'updated_at', 'retired_at', 'retired_by_id']) {
      expect(ALL).toContain(`"${col}"`);
    }
    for (const [field, col] of [['requestTypeId', 'request_type_id'], ['contactName', 'contact_name'], ['contactPhone', 'contact_phone']]) {
      expect(SCHEMA).toMatch(new RegExp(`${field}\\s+String\\?\\s+@map\\("${col}"\\)`));
      expect(ALL).toContain(`ADD COLUMN IF NOT EXISTS "${col}" TEXT`);
    }
    expect(ALL).toContain('"agency_request_types_name_key"');
    expect(ALL).toContain('"help_requests_request_type_id_idx"');
  });

  it('says how to undo it', () => {
    const file = SRC('agency-requests', 'agency-request-types.migrations.ts');
    expect(file).toContain('DROP TABLE IF EXISTS "agency_request_types"');
    expect(file).toContain('DROP COLUMN IF EXISTS "request_type_id"');
  });

  it('runs every statement in order, and a failure is thrown for the caller to log', async () => {
    const ran: string[] = [];
    await applyAgencyRequestTypesMigrations({ $executeRawUnsafe: async (sql: string) => { ran.push(sql); } });
    expect(ran).toEqual([...AGENCY_REQUEST_TYPES_MIGRATION_STATEMENTS]);
    await expect(applyAgencyRequestTypesMigrations({ $executeRawUnsafe: async () => { throw new Error('denied'); } })).rejects.toThrow('denied');
  });

  it('is called last at start-up, logging ready or the error', () => {
    const prisma = SRC('prisma', 'prisma.service.ts');
    const body = prisma.slice(prisma.indexOf('private async applyPendingMigrations()'));
    const line = body.split('\n').find((l) => l.includes('applyAgencyRequestTypesMigrations(this)'))!;
    expect(line).toContain(".then(() => this.logger.log('Agency request types ready'))");
    expect(line).toContain('.catch((e) => this.logger.error(');
    // appended after everything that was there
    expect(body.indexOf('applyAgencyRequestTypesMigrations(this)')).toBeGreaterThan(body.indexOf('"visit_plans" ADD COLUMN IF NOT EXISTS "created_by_id"'));
  });
});
