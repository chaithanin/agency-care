import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  AUTO_TASK_TITLE_PREFIX, NEW_AGENCY_STAGES, ONBOARDING_AUTO_TASKS, autoTaskTitle, autoTaskWhere,
  needsAutoStart, unlinkedAutoTaskIds,
} from '../../src/agency-onboarding/onboarding-auto.rules';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';

/**
 * Two faults in the automatic onboarding (#340), found in review the day it shipped.
 *
 *   1. "Has this onboarding had its tasks?" was asked by `onboardingId`. The four tasks approval
 *      raised BEFORE that day carry an agency and nothing else, so every agency approved earlier
 *      looked as though it had none - and got a second set the next time its seller changed.
 *
 *   2. Only the single-agency assign told the onboarding a seller had arrived. The spreadsheet
 *      path, the automatic split, a published plan and an approved transfer did not - so an
 *      uploaded agency kept an onboarding with nobody on it and no tasks. Two onboardings on
 *      production were in that state.
 */

type Row = Record<string, any>;

// ─── a small database that applies the filters it is given ─────────────────────

function world(opts: { agencies?: Row[]; rows?: Row[]; tasks?: Row[]; broken?: boolean } = {}) {
  const agencies = (opts.agencies ?? []).map((a) => ({ approvalStatus: 'active', dataScope: 'operational', addedById: null, assignments: [], name: a.id, ...a }));
  const rows = (opts.rows ?? []).map((r) => ({ completedAt: null, employeeId: null, ...r }));
  const tasks = (opts.tasks ?? []).map((t) => ({ type: 'auto', status: 'pending', onboardingId: null, ...t }));
  const queries = { rowFindMany: 0, rowFindUnique: 0, agencyFindMany: 0, agencyFindUnique: 0 };
  const askedAbout: string[][] = [];

  const taskMatches = (t: Row, where: Row): boolean => {
    if (where.id?.in) return where.id.in.includes(t.id);
    if (where.type && t.type !== where.type) return false;
    if (!where.OR) return true;
    return where.OR.some((c: Row) => {
      if ('onboardingId' in c && c.onboardingId !== null && !('agencyId' in c)) return t.onboardingId === c.onboardingId;
      return t.agencyId === c.agencyId && (t.onboardingId ?? null) === null && String(t.title ?? '').startsWith(c.title.startsWith);
    });
  };

  const prisma = {
    agency: {
      findUnique: async ({ where }: { where: Row }) => { queries.agencyFindUnique++; return agencies.find((a) => a.id === where.id) ?? null; },
      findMany: async ({ where }: { where: Row }) => {
        queries.agencyFindMany++;
        askedAbout.push([...where.id.in]);
        return agencies.filter((a) => where.id.in.includes(a.id) && where.pipelineStage.in.includes(a.pipelineStage));
      },
    },
    agencyOnboardingPhase: {
      findUnique: async ({ where }: { where: Row }) => { queries.rowFindUnique++; return rows.find((r) => r.agencyId === where.agencyId) ?? null; },
      findMany: async ({ where }: { where: Row }) => {
        if (opts.broken) throw new Error('database is away');
        queries.rowFindMany++;
        return rows.filter((r) => where.agencyId.in.includes(r.agencyId));
      },
      create: async ({ data }: { data: Row }) => { const r = { completedAt: null, ...data }; rows.push(r); return r; },
      update: async ({ where, data }: { where: Row; data: Row }) => { const r = rows.find((x) => x.agencyId === where.agencyId)!; Object.assign(r, data); return r; },
    },
    agencyOnboardingEvent: { create: async () => ({}) },
    task: {
      findMany: async ({ where }: { where: Row }) => tasks.filter((t) => taskMatches(t, where)).map((t) => ({ ...t })),
      createMany: async ({ data }: { data: Row[] }) => { data.forEach((d, i) => tasks.push({ id: `new-${tasks.length + i}`, ...d })); return { count: data.length }; },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        let count = 0;
        for (const t of tasks) if (taskMatches(t, where)) { Object.assign(t, data); count++; }
        return { count };
      },
    },
  };
  const svc = new AgencyOnboardingService(prisma as never, { log: async () => {} } as never);
  return { svc, rows, tasks, queries, askedAbout, row: (id: string) => rows.find((r) => r.agencyId === id) };
}

const legacyFour = (agencyId: string, over: Row = {}) => ONBOARDING_AUTO_TASKS.map((spec, i) => ({
  id: `old-${agencyId}-${i}`, agencyId, title: autoTaskTitle(spec, 'Baan Dee'), assignedToId: 'emp-old', ...over,
}));

// ─── 1. the tasks approval raised before they were linked ──────────────────────

describe('which tasks are an agency\'s onboarding tasks', () => {
  it('the linked ones, and the unlinked ones approval used to raise', () => {
    expect(autoTaskWhere('ag1')).toEqual({
      type: 'auto',
      // the plan task and a chat question carry the onboarding too, but by their source (2026-12-10)
      sourceType: null,
      OR: [
        { onboardingId: 'ag1' },
        { agencyId: 'ag1', onboardingId: null, title: { startsWith: '[Onboarding]' } },
      ],
    });
  });

  it('the title the four are given still starts the way the filter looks for', () => {
    // The filter and the title are two halves of one fact. If the wording changed in one place
    // the older tasks would stop being found and the duplicate set would come back.
    for (const spec of ONBOARDING_AUTO_TASKS) {
      expect(autoTaskTitle(spec, 'Baan Dee').startsWith(AUTO_TASK_TITLE_PREFIX)).toBe(true);
    }
    expect(AUTO_TASK_TITLE_PREFIX).toBe('[Onboarding]');
  });

  it('which of them still need linking', () => {
    expect(unlinkedAutoTaskIds([{ id: 'a', onboardingId: null }, { id: 'b', onboardingId: 'ag1' }, { id: 'c' }])).toEqual(['a', 'c']);
    expect(unlinkedAutoTaskIds([])).toEqual([]);
  });
});

describe('an agency approved before the tasks were linked', () => {
  it('is NOT given a second set when its seller changes', async () => {
    const w = world({
      agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }],
      rows: [{ agencyId: 'ag1', employeeId: 'emp-new' }],
      tasks: legacyFour('ag1'),
    });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks).toHaveLength(4);
  });

  it('its open tasks move to the new seller, like any others', async () => {
    const w = world({
      agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }],
      rows: [{ agencyId: 'ag1', employeeId: 'emp-new' }],
      tasks: [...legacyFour('ag1').slice(0, 3), { ...legacyFour('ag1')[3], status: 'done' }],
    });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks.filter((t) => t.assignedToId === 'emp-new')).toHaveLength(3);
    // a finished one stays with whoever did it
    expect(w.tasks.find((t) => t.status === 'done')!.assignedToId).toBe('emp-old');
  });

  it('and they are linked, so the onboarding can list them', async () => {
    const w = world({
      agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }],
      rows: [{ agencyId: 'ag1', employeeId: 'emp-old' }],
      tasks: legacyFour('ag1'),
    });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks.every((t) => t.onboardingId === 'ag1')).toBe(true);
  });

  it('all four finished long ago still count as "has had its tasks"', async () => {
    const w = world({
      agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }],
      rows: [{ agencyId: 'ag1', employeeId: 'emp-new' }],
      tasks: legacyFour('ag1', { status: 'done' }),
    });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks).toHaveLength(4);
  });

  it('control: an onboarding that really has none gets its four', async () => {
    // Without this, every test above would pass for a service that never raised anything.
    const w = world({ agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }], rows: [{ agencyId: 'ag1', employeeId: 'emp-new' }] });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks).toHaveLength(4);
    expect(w.tasks.every((t) => t.onboardingId === 'ag1' && t.assignedToId === 'emp-new')).toBe(true);
  });

  it('other automatic tasks on the agency are not mistaken for them', async () => {
    // The assignment plan raises automatic "Visit Scheduled" tasks on agencies. `type: auto` and
    // the agency alone would have counted those, and an agency with a planned visit would never
    // have been given its onboarding tasks at all.
    const w = world({
      agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }],
      rows: [{ agencyId: 'ag1', employeeId: 'emp-new' }],
      tasks: [{ id: 'v1', agencyId: 'ag1', title: 'Visit Scheduled', assignedToId: 'emp-x' }],
    });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks.filter((t) => String(t.title).startsWith('[Onboarding]'))).toHaveLength(4);
    const visit = w.tasks.find((t) => t.id === 'v1')!;
    expect(visit.onboardingId).toBeNull();
    expect(visit.assignedToId).toBe('emp-x');
  });

  it('another agency\'s old tasks are not this agency\'s', async () => {
    const w = world({
      agencies: [{ id: 'ag1', pipelineStage: 'onboarding' }],
      rows: [{ agencyId: 'ag1', employeeId: 'emp-new' }],
      tasks: legacyFour('ag2'),
    });
    await w.svc.syncAutoTasks('ag1');
    expect(w.tasks.filter((t) => t.agencyId === 'ag1')).toHaveLength(4);
    expect(w.tasks.filter((t) => t.agencyId === 'ag2').every((t) => t.onboardingId === null && t.assignedToId === 'emp-old')).toBe(true);
  });
});

// ─── 2. sellers arriving in bulk ───────────────────────────────────────────────

describe('does a seller arriving call for the onboarding to be looked at', () => {
  it('an open onboarding: yes. A finished one: no', () => {
    expect(needsAutoStart({ completedAt: null }, 'active')).toBe(true);
    expect(needsAutoStart({ completedAt: new Date() }, 'new')).toBe(false);
  });

  it('none: only when the agency is new', () => {
    for (const stage of NEW_AGENCY_STAGES) expect(needsAutoStart(null, stage)).toBe(true);
    for (const stage of ['active', 'inactive', '', null, undefined]) expect(needsAutoStart(null, stage as string)).toBe(false);
  });
});

describe('sellers assigned to many agencies at once', () => {
  const many = () => world({
    agencies: [
      { id: 'uploaded', pipelineStage: 'onboarding', assignments: [{ employeeId: 'emp-seller' }] },
      { id: 'brand-new', pipelineStage: 'new', assignments: [{ employeeId: 'emp-seller' }] },
      { id: 'established', pipelineStage: 'active', assignments: [{ employeeId: 'emp-seller' }] },
      { id: 'finished', pipelineStage: 'active', assignments: [{ employeeId: 'emp-seller' }] },
    ],
    rows: [
      { agencyId: 'uploaded', employeeId: null },                              // uploaded before it had a seller
      { agencyId: 'finished', employeeId: 'emp-then', completedAt: new Date() },
    ],
  });
  const ALL = ['uploaded', 'brand-new', 'established', 'finished'];

  it('the uploaded agency\'s empty seat is filled and its tasks are raised', async () => {
    // The owner's flow: upload agencies, then map sellers from the spreadsheet. The upload made
    // an onboarding with nobody on it; the bulk assign never came back to it.
    const w = many();
    await w.svc.onSellersAssigned(ALL, 'u-mgr');
    expect(w.row('uploaded')!.employeeId).toBe('emp-seller');
    expect(w.tasks.filter((t) => t.agencyId === 'uploaded')).toHaveLength(4);
  });

  it('a new agency with no onboarding gets one', async () => {
    const w = many();
    await w.svc.onSellersAssigned(ALL);
    expect(w.row('brand-new')).toMatchObject({ employeeId: 'emp-seller' });
    expect(w.tasks.filter((t) => t.agencyId === 'brand-new')).toHaveLength(4);
  });

  it('an established agency being reassigned does NOT', async () => {
    const w = many();
    await w.svc.onSellersAssigned(ALL);
    expect(w.row('established')).toBeUndefined();
    expect(w.tasks.filter((t) => t.agencyId === 'established')).toHaveLength(0);
  });

  it('a finished onboarding is left exactly as it was', async () => {
    const w = many();
    await w.svc.onSellersAssigned(ALL);
    expect(w.row('finished')!.employeeId).toBe('emp-then');
    expect(w.tasks.filter((t) => t.agencyId === 'finished')).toHaveLength(0);
  });

  it('says how many it looked at properly', async () => {
    expect(await many().svc.onSellersAssigned(ALL)).toBe(2);
  });

  it('five hundred established agencies cost two queries, not a thousand', async () => {
    const ids = Array.from({ length: 500 }, (_, i) => `ag-${i}`);
    const w = world({ agencies: ids.map((id) => ({ id, pipelineStage: 'active' })) });
    expect(await w.svc.onSellersAssigned(ids)).toBe(0);
    expect(w.queries).toEqual({ rowFindMany: 1, rowFindUnique: 0, agencyFindMany: 1, agencyFindUnique: 0 });
  });

  it('nothing to do is no query at all', async () => {
    const w = many();
    expect(await w.svc.onSellersAssigned([])).toBe(0);
    expect(await w.svc.onSellersAssigned(['', ''])).toBe(0);
    expect(w.queries.rowFindMany).toBe(0);
  });

  it('the same agency named twice is started once', async () => {
    const w = many();
    // The count is what shows it: starting is idempotent, so a second start would leave the same
    // rows behind and only the number of agencies looked at would differ.
    expect(await w.svc.onSellersAssigned(['brand-new', 'brand-new'])).toBe(1);
    expect(w.rows.filter((r) => r.agencyId === 'brand-new')).toHaveLength(1);
    expect(w.tasks.filter((t) => t.agencyId === 'brand-new')).toHaveLength(4);
  });

  it('the stage is asked only of agencies that have no onboarding', async () => {
    // An agency with an onboarding is decided by the onboarding; its stage is not needed, and
    // asking for it is a longer `in` list for an answer nothing reads.
    const w = many();
    await w.svc.onSellersAssigned(ALL);
    expect(w.askedAbout).toEqual([['brand-new', 'established']]);
  });

  it('never throws - the assignments have been written by then', async () => {
    const w = world({ broken: true });
    await expect(w.svc.onSellersAssigned(['ag1'])).resolves.toBe(0);
  });

  it('one agency and many agencies answer alike', async () => {
    for (const id of ALL) {
      const single = many(); await single.svc.onSellerAssigned(id);
      const bulk = many(); await bulk.svc.onSellersAssigned([id]);
      expect(single.row(id)?.employeeId).toEqual(bulk.row(id)?.employeeId);
      expect(single.tasks.length).toBe(bulk.tasks.length);
    }
  });
});

// ─── every path that gives an agency a seller ──────────────────────────────────

describe('every path that gives an agency a seller tells the onboarding', () => {
  const src = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('the spreadsheet path, with only the agencies that were actually assigned', () => {
    const s = src('assignment', 'assignment.service.ts');
    expect(s).toContain('await this.onboarding.onSellersAssigned(assignedIds, userId);');
    // collected inside the try, after the upsert - a row that failed is not on the list
    const i = s.indexOf('async bulkAssign(');
    const body = s.slice(i, s.indexOf('\n  async assign(', i));
    expect(body.indexOf('agencyAssignment.upsert(')).toBeLessThan(body.indexOf('assignedIds.push(it.agencyId);'));
    expect(body.indexOf('assignedIds.push(it.agencyId);')).toBeLessThan(body.indexOf('} catch { /* skip failed */ }'));
    expect(src('assignment', 'assignment.controller.ts')).toContain('this.service.bulkAssign(body.items ?? [], user?.id)');
  });

  it('the automatic split, both ways it writes', () => {
    const s = src('autoassign', 'autoassign.service.ts');
    expect(s).toContain('await this.onboarding?.onSellersAssigned(agencyIds);');
    expect(s).toContain('await this.onboarding?.onSellersAssigned(ids);');
  });

  it('a published assignment plan - after its transaction, not inside it', () => {
    const s = src('assignment-plan', 'assignment-plan.service.ts');
    const call = s.indexOf('await this.onboarding?.onSellersAssigned(agencyIds, user.id);');
    expect(call).toBeGreaterThan(-1);
    const txStart = s.lastIndexOf('await this.prisma.$transaction(async (tx) => {', call);
    const txEnd = s.indexOf('\n    });\n', txStart);
    expect(txEnd).toBeGreaterThan(txStart);
    expect(call).toBeGreaterThan(txEnd);
    expect(s.slice(txStart, txEnd)).toContain("data: { status: 'published', publishedAt: new Date() },");
  });

  it('an approved transfer', () => {
    expect(src('agency-transfer', 'agency-transfer.service.ts'))
      .toContain('await this.onboarding?.onSellersAssigned([req.agencyId], user.id);');
  });

  it('each of those modules can reach the onboarding service', () => {
    for (const m of [['autoassign', 'autoassign.module.ts'], ['assignment-plan', 'assignment-plan.module.ts'], ['agency-transfer', 'agency-transfer.module.ts'], ['assignment', 'assignment.module.ts']]) {
      expect(src(...m)).toMatch(/imports: \[[^\]]*AgencyOnboardingModule[^\]]*\]/);
    }
  });

  it('a NEW place that writes an assignment trips this', () => {
    // Four of the five bulk paths were missed the first time because nobody had counted them.
    // This is the count. Whoever adds a write decides whether it can give an agency a seller,
    // tells the onboarding if so, and updates the number. A tripwire, not a proof.
    const found: Record<string, number> = {};
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!name.endsWith('.ts') || name.endsWith('.spec.ts')) continue;
        const n = (readFileSync(p, 'utf8').match(/agencyAssignment\.(upsert|create|createMany|update|updateMany)\(/g) ?? []).length;
        if (n) found[p.split(/[\\/]src[\\/]/)[1].replace(/\\/g, '/')] = n;
      }
    };
    walk(join(__dirname, '..', '..', 'src'));
    // Since the main and co-seller (2026-12-22) the services write through assignment/agency-sellers.ts
    // (applySellerChange / applySellerChanges); its callers are counted below them.
    expect(found).toEqual({
      'assignment/agency-sellers.ts': 6,                 // the writes of every path below
      'assignment-plan/assignment-plan.service.ts': 1,   // deactivations
      'employee/employee.service.ts': 1,                 // deactivations only - nobody arrives
    });
    const callers: Record<string, number> = {};
    const walkCalls = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walkCalls(p); continue; }
        if (!name.endsWith('.ts') || name.endsWith('.spec.ts') || name === 'agency-sellers.ts') continue;
        const n = (readFileSync(p, 'utf8').match(/applySellerChanges?\(/g) ?? []).length;
        if (n) callers[p.split(/[\\/]src[\\/]/)[1].replace(/\\/g, '/')] = n;
      }
    };
    walkCalls(join(__dirname, '..', '..', 'src'));
    expect(callers).toEqual({
      'agency-transfer/agency-transfer.service.ts': 1,   // approve (told)
      'assignment-plan/assignment-plan.service.ts': 1,   // publish (told)
      'assignment/assignment.service.ts': 4,             // bulk (told), single (told), unassign, agency form (told)
      'autoassign/autoassign.service.ts': 2,             // apply (told), setExact (told)
      'employee/employee.service.ts': 1,                 // restore (the onboarding is not told, as before)
    });
  });
});

// ─── a legacy agency whose onboarding a person opened (2026-11-18) ────────────

describe('a bulk assignment reaches an onboarding opened by hand on a legacy agency', () => {
  it('its empty seat is filled, the same as any other open onboarding', async () => {
    const w = world({
      agencies: [{ id: 'old', dataScope: 'legacy', pipelineStage: 'active', assignments: [{ employeeId: 'emp-a' }] }],
      rows: [{ agencyId: 'old' }],
    });
    expect(await w.svc.onSellersAssigned(['old'], 'u-mgr')).toBe(1);
    expect(w.row('old')).toMatchObject({ employeeId: 'emp-a' });
    expect(w.tasks.filter((t) => t.onboardingId === 'old')).toHaveLength(4);
  });

  it('control: a legacy agency with no onboarding is not given one by being assigned', async () => {
    const w = world({ agencies: [{ id: 'old', dataScope: 'legacy', pipelineStage: 'active', assignments: [{ employeeId: 'emp-a' }] }] });
    expect(await w.svc.onSellersAssigned(['old'], 'u-mgr')).toBe(0);
    expect(w.rows).toHaveLength(0);
    expect(w.tasks).toHaveLength(0);
  });

  it('control: nor is a legacy agency at a NEW stage - the skip still decides who gets one opened', async () => {
    // `needsAutoStart` says yes (no onboarding, stage new); `autoStartSkip` says legacy. The
    // second has the last word about OPENING, and that half of it has not changed.
    const w = world({ agencies: [{ id: 'old', dataScope: 'legacy', pipelineStage: 'new', assignments: [{ employeeId: 'emp-a' }] }] });
    await w.svc.onSellersAssigned(['old'], 'u-mgr');
    expect(w.rows).toHaveLength(0);
  });
});
