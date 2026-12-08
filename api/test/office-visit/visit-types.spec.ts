import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { OfficeVisitService } from '../../src/office-visit/office-visit.service';
import { VisitRecordsService } from '../../src/office-visit/visit-records.service';
import {
  FIELD_LABEL, TYPE_RULES, VISIT_TYPES, VISIT_TYPE_LABEL, VisitType, answersChangedType, visitTypeOf, visitTypeWhere,
} from '../../src/office-visit/visit-fields.rules';
import { REPORT_TYPES, officeVisitAnswers } from '../../../web/src/utils/reportTypes';

/** Add Visit, 2026-12-08: the Visit Type is one of the ten types of report. */

type Row = Record<string, any>;
const CAME_TO_US = REPORT_TYPES.filter((t) => !t.asActivity);

/** The part of Prisma's `where` the type filter uses, with SQL's rule for NULL: it equals nothing. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'AND') return (cond as Row[]).every((c) => matches(row, c));
    if (k === 'OR') return (cond as Row[]).some((c) => matches(row, c));
    if (k === 'NOT') return !matches(row, cond as Row);
    const v = row[k] ?? null;
    if (cond === null || typeof cond !== 'object') return v === cond;
    if (v === null) return false;
    const c = cond as Row;
    if ('not' in c) return v !== c.not;
    if ('startsWith' in c) return String(v).startsWith(c.startsWith);
    if ('endsWith' in c) return String(v).endsWith(c.endsWith);
    if ('contains' in c) return String(v).includes(c.contains);
    throw new Error(`unknown condition ${JSON.stringify(cond)}`);
  });
}

describe('one table on both sides', () => {
  // read, not imported: the web module opens an HTTP client when it loads
  const web = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'api', 'visits.ts'), 'utf8');
  const list = (a: string[]) => `[${a.map((s) => `'${s}'`).join(', ')}]`;

  it('the fields of every type, and the words', () => {
    for (const t of VISIT_TYPES) {
      expect(web).toContain(`  ${t}: { required: ${list(TYPE_RULES[t].required)}, hidden: ${list(TYPE_RULES[t].hidden)} },`);
      expect(web).toContain(`  ${t}: '${VISIT_TYPE_LABEL[t]}',`);
    }
    for (const [k, v] of Object.entries(FIELD_LABEL)) expect(web).toContain(`  ${k}: '${v}',`);
  });

  it('a type Add Visit offers is stored under the same key and read under the same words', () => {
    for (const t of CAME_TO_US) {
      expect(VISIT_TYPES).toContain(t.key as VisitType);
      expect(VISIT_TYPE_LABEL[t.key as VisitType]).toBe(t.label);
    }
  });
});

describe('the type of a visit the Office Visit form recorded', () => {
  it('is read from its answers, the same way Add Visit writes them', () => {
    for (const t of CAME_TO_US) {
      for (const how of ['with', 'without'] as const) {
        expect(visitTypeOf({ visitType: null, ...officeVisitAnswers(t.key, how) })).toBe(t.key);
      }
    }
  });

  it('is not guessed when the answers do not say', () => {
    for (const v of [
      { purpose: 'walk_in' }, { purpose: null }, { purpose: 'online,price' }, { purpose: 'direct_call', customerKind: 'existing' },
      { purpose: 'old_customer', customerKind: 'new' }, // "Walk-in Customer", and a new one
      { purpose: 'old_customer' },
    ]) expect(visitTypeOf(v)).toBeNull();
    // an old customer brought by an agency is the agency's visit
    expect(visitTypeOf({ purpose: 'agency_appointment', broughtCustomer: 'yes', customerKind: 'existing' })).toBe('agency_visit');
  });

  it('the filter finds exactly the visits that say so, unanswered questions included', () => {
    const purposes = ['walk_in', 'old_customer', 'old_customer,price', 'new_agency', 'new_agency_x', 'agency', 'agency_brings', 'agency_appointment',
      'agency_appointment,orientation', 'agency_no_appointment,price,orientation,promo', 'agency_no_appointment,orientation_x', 'online,orientation'];
    const wrong: string[] = [];
    let checked = 0;
    for (const visitType of [null, ...VISIT_TYPES]) for (const purpose of purposes) {
      for (const customerKind of [null, 'new', 'existing']) for (const broughtCustomer of [null, 'yes', 'no']) {
        const row = { visitType, purpose, customerKind, broughtCustomer };
        for (const type of VISIT_TYPES) {
          if (matches(row, visitTypeWhere(type)) !== (visitTypeOf(row) === type)) wrong.push(`${type}: ${JSON.stringify(row)}`);
          checked += 1;
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBe(9 * 12 * 3 * 3 * 8);
  });
});

describe('the combined list', () => {
  const MGR = { id: 'm1', role: 'manager', activeRole: 'manager' } as never;
  const SALES = { id: 'u1', role: 'sales', activeRole: 'sales', employeeId: 'e1' } as never;
  const plan = (over: Row = {}): Row => ({ id: 'p1', agencyId: 'ag1', employeeId: 'e1', planDate: new Date('2026-12-07'), status: 'done', purpose: [], ...over });
  function db(visits: Row[] = [], plans: Row[] = []) {
    const list = (rows: Row[]) => ({ findMany: jest.fn().mockResolvedValue(rows) });
    return {
      officeVisit: list(visits), visitPlan: list(plans), agency: list([]), agencyStaff: list([]), user: list([]), project: list([]),
      employee: list([{ id: 'e9', name: 'Somsri' }]),
    };
  }

  it('a finished plan reads Completed, under its own type', async () => {
    const d = db([], [
      plan({ workflowTemplate: 'call_appointment', communicationType: 'call' }), plan({ workflowTemplate: 'old_customer', status: 'cancelled' }),
      plan({ workflowTemplate: 'routine_visit', status: 'pending' }), plan({ status: 'rescheduled' }),
    ]);
    const out = await new VisitRecordsService(d as never).list(MGR, {});
    expect(out.rows.map((r) => `${r.visitTypeLabel} · ${r.status}`)).toEqual([
      'Call Agency · Completed', 'Old Customer · Cancelled', 'We Visit the Agency Office · Planned', 'Planned visit · Moved',
    ]);
  });

  it('Call asks the plans and not the office visits', async () => {
    const d = db();
    await new VisitRecordsService(d as never).list(MGR, { visitType: 'call' });
    expect(d.officeVisit.findMany).not.toHaveBeenCalled();
    expect(d.visitPlan.findMany.mock.calls[0][0].where).toMatchObject({ AND: [{ workflowTemplate: 'call_appointment' }] });
  });

  it('Old Customer asks both, and a salesperson still sees only their own', async () => {
    const d = db();
    await new VisitRecordsService(d as never).list(SALES, { visitType: 'old_customer' });
    const where = d.officeVisit.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ saleId: 'u1' }, { saleIds: { has: 'u1' } }, { createdById: 'u1' }]);
    expect(where.AND).toEqual([visitTypeWhere('old_customer')]);
    expect(d.visitPlan.findMany.mock.calls[0][0].where).toMatchObject({ employeeId: 'e1', AND: [{ workflowTemplate: 'old_customer' }] });
  });

  it('an earlier type filters the column it is stored in', async () => {
    const d = db();
    await new VisitRecordsService(d as never).list(MGR, { visitType: 'site_visit' });
    expect(d.officeVisit.findMany.mock.calls[0][0].where).toMatchObject({ visitType: 'site_visit' });
  });

  it('the Sales filter narrows the plans too', async () => {
    const d = db();
    await new VisitRecordsService(d as never).list(MGR, { saleId: 'u9' });
    expect(d.visitPlan.findMany.mock.calls[0][0].where).toMatchObject({ employeeId: { in: ['e9'] } });
  });
});

/** The service over one stored visit; every other table is empty and every other service is quiet. */
function office(stored: Row | null, leads: Row[] = []) {
  const update = jest.fn(async (a: Row) => ({ ...stored, ...a.data }));
  const create = jest.fn(async (a: Row) => ({ id: 'v-new', ...a.data }));
  const leadFind = jest.fn(async () => leads[0] ?? null);
  const leadUpdate = jest.fn(async () => ({}));
  const db = new Proxy({}, {
    get: (_t, model: string) => {
      if (model === 'officeVisit') return { findUnique: async () => stored, findFirst: async () => stored, count: async () => 0, update, create };
      if (model === 'customerLead') return { findFirst: leadFind, findUnique: async () => null, update: leadUpdate };
      if (model === 'employee') return { findFirst: async () => ({ id: 'e1' }), findMany: async () => [] };
      return new Proxy({}, { get: (_m, op: string) => async () => (op === 'findMany' ? [] : op === 'count' ? 0 : null) });
    },
  });
  const quiet = new Proxy({}, { get: () => async () => undefined });
  const svc = Object.create(OfficeVisitService.prototype) as OfficeVisitService;
  Object.assign(svc, {
    db, audit: { log: jest.fn() }, wf: quiet, notify: quiet, realtime: { emitChange: jest.fn() }, logger: { log: jest.fn(), warn: jest.fn() },
    genVisitNo: async () => 'OV-9',
  });
  return { svc, update, create, leadFind, leadUpdate };
}

describe('editing a visit that has a type', () => {
  const row: Row = {
    id: 'v1', visitNo: 'OV-1', deletedAt: null, createdById: 'u1', saleId: 'u1', saleIds: ['u1'], visitType: 'agency_visit', agencyId: 'ag1',
    purpose: 'agency_appointment', broughtCustomer: 'no', customerKind: null, customerName: 'Walk-in customer', note: 'x', result: 'y', photos: [],
  };
  const saveEdit = async (over: Row, dto: Row) => {
    const { svc, update } = office({ ...row, ...over });
    await svc.update('v1', 'u1', 'manager', dto, { id: 'u1', role: 'manager', activeRole: 'manager' } as never);
    return update.mock.calls[0][0].data as Row;
  };

  it('the rule: an answer of the Office Visit form that changes drops the stored type, an earlier type stays', () => {
    expect(answersChangedType(row, { ...row })).toBe(false);
    expect(answersChangedType(row, { ...row, broughtCustomer: 'yes' })).toBe(true);
    // ticking a purpose says nothing about the type; arriving another way and Orientation do
    const walkIn = { ...row, purpose: 'walk_in' };
    expect(answersChangedType(walkIn, { ...walkIn, purpose: 'walk_in,catalogue,price_list' })).toBe(false);
    expect(answersChangedType(walkIn, { ...walkIn, purpose: 'walk_in,orientation' })).toBe(true);
    expect(answersChangedType(walkIn, { ...walkIn, purpose: 'online' })).toBe(true);
    expect(answersChangedType(row, { ...row, customerKind: '' })).toBe(false); // '' and null are both "not answered"
    expect(answersChangedType({ ...row, visitType: 'site_visit' }, { ...row, purpose: 'online' })).toBe(false);
    expect(answersChangedType({ ...row, visitType: null }, { ...row, purpose: 'online' })).toBe(false);
  });

  it('the agency brought a customer after all: the name is kept and the type follows the answers', async () => {
    const saved = await saveEdit({}, { broughtCustomer: 'yes', customerKind: 'new', customerName: 'Ms. Anna' });
    expect(saved).toMatchObject({ visitType: null, customerName: 'Ms. Anna' });
    expect(visitTypeOf({ ...row, ...saved })).toBe('new_customer_by_agency');
  });

  it('an edit of the note clears nothing and keeps the type', async () => {
    const saved = await saveEdit({ customerName: 'Ms. Anna' }, { note: 'longer' });
    expect(saved).not.toHaveProperty('customerName');
    expect(saved).not.toHaveProperty('visitType');
  });

  it('a type that has no customer never writes an empty name: the column does not allow one', async () => {
    const saved = await saveEdit({ visitType: 'customer_visit', customerName: 'Ms. Anna' }, { visitType: 'agency_visit' });
    expect(saved.customerName).toBe('Walk-in customer');
  });
});

describe('saving from Add Visit', () => {
  const add = async (key: string, dto: Row, leads: Row[] = []) => {
    const o = office(null, leads);
    await o.svc.create('u1', { visitType: key, ...officeVisitAnswers(key, 'with'), ...dto }, { id: 'u1', role: 'sales', activeRole: 'sales' } as never);
    return o;
  };

  it('a New Agency needs its name and stores it', async () => {
    await expect(add('new_agency', {})).rejects.toThrow('New Agency needs New agency name.');
    const { create } = await add('new_agency', { newAgencyName: 'Bright Homes' });
    expect(create.mock.calls[0][0].data).toMatchObject({ visitType: 'new_agency', purpose: 'new_agency', newAgencyName: 'Bright Homes' });
  });

  it('an Old Customer is linked by phone, never by a first name, and the lead keeps its salesperson', async () => {
    const noPhone = await add('old_customer', { customerName: 'John' }, [{ id: 'l1' }]);
    expect(noPhone.leadFind).not.toHaveBeenCalled();
    const { create, leadFind, leadUpdate } = await add('old_customer', { customerName: 'John', customerPhone: '081-234-5678' }, [{ id: 'l1' }]);
    expect(create.mock.calls[0][0].data).toMatchObject({ visitType: 'old_customer', purpose: 'old_customer', customerKind: 'existing' });
    expect(JSON.stringify((leadFind.mock.calls as unknown[][])[0][0])).not.toContain('"name"');
    expect(JSON.stringify(leadUpdate.mock.calls)).not.toContain('ownerIds');
  });
});
