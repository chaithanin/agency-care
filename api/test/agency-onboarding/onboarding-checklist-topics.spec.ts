import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException } from '@nestjs/common';
import { CHECKLIST_ITEMS, buildMandatory } from '../../src/agency-onboarding/onboarding-catalogue';
import {
  ChecklistTopicRow, activeTopics, cleanTopicInput, editorRows, endOf, orderPlan, topicChanges,
} from '../../src/agency-onboarding/onboarding-checklist.rules';
import {
  ONBOARDING_CHECKLIST_STATEMENTS, applyOnboardingChecklistMigrations, seedRows, seedStatement, seedTopicId,
} from '../../src/agency-onboarding/onboarding-checklist.migrations';
import { AgencyOnboardingService } from '../../src/agency-onboarding/agency-onboarding.service';
import { CHECKLIST_ENTITY, OnboardingChecklistService } from '../../src/agency-onboarding/onboarding-checklist.service';
import { capabilities } from '../../src/agency-onboarding/onboarding-permissions';

/**
 * #44 Onboarding (owner, 15 Dec 2026): "editable checklist topics". The topics were fixed in code; they
 * are now rows managers add, rename, reorder and retire, seeded from the fixed list with the same keys.
 * The rule everything here protects: an onboarding's ticks are stored by topic key and are never
 * rewritten - not by the seed, not by a rename, not by retiring a topic.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
type Row = Record<string, any>;

const seeded = (): ChecklistTopicRow[] => seedRows().map((r) => ({ ...r, retiredAt: null }));
const topic = (over: Partial<ChecklistTopicRow>): ChecklistTopicRow => ({
  id: 't1', key: 'topic_1', label: 'Topic', phase: 2, section: null, mandatory: false, sortOrder: 10, retiredAt: null, ...over,
});

// ─── the migration ────────────────────────────────────────────────────────────

describe('the migration is additive and idempotent', () => {
  it('only creates if missing and seeds with ON CONFLICT DO NOTHING', () => {
    for (const sql of ONBOARDING_CHECKLIST_STATEMENTS) {
      expect(sql).toMatch(/^(CREATE TABLE IF NOT EXISTS|CREATE UNIQUE INDEX IF NOT EXISTS|CREATE INDEX IF NOT EXISTS|INSERT INTO)/);
      if (sql.startsWith('INSERT')) expect(sql).toMatch(/ON CONFLICT DO NOTHING$/);
      // the topics' own words are data ("Latest Construction Update"): only the SQL around them is checked
      expect(sql.replace(/'(?:[^']|'')*'/g, "''")).not.toMatch(/\b(ALTER|DROP|UPDATE|DELETE|TRUNCATE)\b/i);
    }
  });

  it('touches no table but its own', () => {
    const tables = ONBOARDING_CHECKLIST_STATEMENTS.join('\n').match(/(?:TABLE IF NOT EXISTS|ON|INTO) "([a-z_]+)"/g) ?? [];
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) expect(t).toContain('"onboarding_checklist_topics"');
  });

  it('keeps the undo statements in its comment', () => {
    const src = SRC('agency-onboarding', 'onboarding-checklist.migrations.ts');
    expect(src).toContain('DROP TABLE IF EXISTS "onboarding_checklist_topics";');
    expect(src).toContain('DROP INDEX IF EXISTS "onboarding_checklist_topics_phase_sort_order_idx";');
  });

  it('seeds every fixed topic under its own key, in its own order', () => {
    const rows = seedRows();
    expect(rows.map((r) => r.key)).toEqual(CHECKLIST_ITEMS.map((i) => i.key));
    rows.forEach((r, i) => {
      const it = CHECKLIST_ITEMS[i];
      expect(r).toEqual({
        id: seedTopicId(it.key), key: it.key, label: it.label, phase: it.phase, section: it.section ?? null,
        mandatory: it.mandatory, sortOrder: (i + 1) * 10,
      });
    });
    // one VALUES tuple per topic, and the same ids on every database
    expect(seedStatement().match(/\('obtopic_/g)).toHaveLength(CHECKLIST_ITEMS.length);
    expect(seedTopicId('line_group_created')).toBe('obtopic_line_group_created');
  });

  it('the seeded topics are exactly the fixed list: nothing an onboarding has ticked is orphaned', () => {
    expect(activeTopics(seeded())).toEqual(CHECKLIST_ITEMS);
  });

  it('runs its statements in order and says it is ready', async () => {
    const ran: string[] = [];
    const logs: string[] = [];
    await applyOnboardingChecklistMigrations({ $executeRawUnsafe: async (s: string) => { ran.push(s); } }, { log: (m: string) => logs.push(m) } as never);
    expect(ran).toEqual(ONBOARDING_CHECKLIST_STATEMENTS);
    expect(logs[0]).toMatch(/^Onboarding checklist topics ready/);
  });

  it('a failure reaches the caller, which logs it and carries on', async () => {
    await expect(applyOnboardingChecklistMigrations({ $executeRawUnsafe: async () => { throw new Error('boom'); } }, { log: () => {} } as never))
      .rejects.toThrow('boom');
    const svc = SRC('prisma', 'prisma.service.ts');
    expect(svc).toContain("import { applyOnboardingChecklistMigrations } from '../agency-onboarding/onboarding-checklist.migrations';");
    expect(svc.match(/applyOnboardingChecklistMigrations\(this/g)).toHaveLength(1);
    // a step of applyPendingMigrations after every older one, its error caught and logged. Several
    // additive migrations of the 15 Dec feedback end that method; only such steps may follow this one.
    const body = svc.slice(svc.indexOf('private async applyPendingMigrations()'));
    const end = body.indexOf('\n  }\n');
    const steps = body.slice(0, end).split('\n').filter((l) => /^\s+await /.test(l));
    const at = steps.findIndex((l) => /await applyOnboardingChecklistMigrations\(this, this\.logger\)\.catch\(\(e\) => this\.logger\.warn\(/.test(l));
    expect(at).toBeGreaterThan(steps.findIndex((l) => l.includes('await this.ensureTargetList();')));
    for (const later of steps.slice(at + 1)) expect(later).toMatch(/^\s+await apply[A-Za-z]+Migrations\(this[^)]*\)[^;]*\.catch\(/);
  });
});

describe('the model mirrors the SQL', () => {
  const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
  const start = schema.indexOf('model OnboardingChecklistTopic {');
  const model = schema.slice(schema.indexOf('{', start) + 1, schema.indexOf('@@map("onboarding_checklist_topics")'));

  it('has the same columns', () => {
    const fields = model.split('\n').map((l) => l.trim()).filter((l) => /^[a-z]\w* +\w/.test(l));
    const columns = fields.map((l) => l.match(/@map\("([a-z_]+)"\)/)?.[1] ?? l.split(/\s+/)[0]);
    const create = ONBOARDING_CHECKLIST_STATEMENTS[0];
    const sqlColumns = [...create.matchAll(/"([a-z_]+)" (?:TEXT|INTEGER|BOOLEAN|TIMESTAMP)/g)].map((m) => m[1]);
    expect(columns.sort()).toEqual(sqlColumns.sort());
    expect(columns).toHaveLength(13);
  });

  it('has the same keys', () => {
    expect(model).toMatch(/key +String +@unique/);
    expect(model).toContain('@@index([phase, sortOrder])');
    expect(ONBOARDING_CHECKLIST_STATEMENTS.join('\n')).toContain('"onboarding_checklist_topics_key_key" ON "onboarding_checklist_topics"("key")');
    expect(ONBOARDING_CHECKLIST_STATEMENTS.join('\n')).toContain('"onboarding_checklist_topics_phase_sort_order_idx" ON "onboarding_checklist_topics"("phase","sort_order")');
  });
});

// ─── the rules ────────────────────────────────────────────────────────────────

describe('activeTopics', () => {
  it('is the fixed list while the table is missing or empty', () => {
    expect(activeTopics(undefined)).toBe(CHECKLIST_ITEMS);
    expect(activeTopics(null)).toBe(CHECKLIST_ITEMS);
    expect(activeTopics([])).toBe(CHECKLIST_ITEMS);
  });

  it('leaves retired topics out, and orders by phase then place', () => {
    const rows = [
      topic({ id: 'a', key: 'k_a', label: 'Late', phase: 3, sortOrder: 10 }),
      topic({ id: 'b', key: 'k_b', label: 'Second', phase: 2, sortOrder: 20, section: 'S' }),
      topic({ id: 'c', key: 'k_c', label: 'First', phase: 2, sortOrder: 10, mandatory: true }),
      topic({ id: 'd', key: 'k_d', label: 'Gone', phase: 2, sortOrder: 5, retiredAt: new Date() }),
    ];
    expect(activeTopics(rows)).toEqual([
      { key: 'k_c', label: 'First', phase: 2, mandatory: true },
      { key: 'k_b', label: 'Second', phase: 2, mandatory: false, section: 'S' },
      { key: 'k_a', label: 'Late', phase: 3, mandatory: false },
    ]);
  });

  it('every topic retired is an empty checklist, not the fixed list back', () => {
    expect(activeTopics([topic({ retiredAt: '2026-12-15T00:00:00Z' })])).toEqual([]);
  });

  it('the editor lists every topic, retired ones marked', () => {
    expect(editorRows([topic({ id: 'x', retiredAt: new Date() })])[0]).toMatchObject({ id: 'x', retired: true });
  });
});

describe('the progress keeps its ticks', () => {
  const agency = { name: 'A', phone: '1', isNewAgency: true, officeType: 'non_physical', existingRelationship: 'no_have' };
  const mandatoryKeys = (topics: ReturnType<typeof activeTopics>, ticked: Record<string, boolean>) =>
    buildMandatory({ agency: agency as never, docStatus: {}, bank: null, checklist: ticked, topics }).items
      .filter((i) => i.group.includes('Phase')).map((i) => [i.key, i.label, i.done]);

  it('a renamed topic keeps the tick given under its key', () => {
    const rows = seeded().map((r) => (r.key === 'line_group_created' ? { ...r, label: 'LINE group opened' } : r));
    expect(mandatoryKeys(activeTopics(rows), { line_group_created: true })[0]).toEqual(['line_group_created', 'LINE group opened', true]);
  });

  it('a retired topic stops counting; a new required one counts', () => {
    const before = buildMandatory({ agency: agency as never, docStatus: {}, bank: null, checklist: {}, topics: activeTopics(seeded()) });
    const rows = [
      ...seeded().map((r) => (r.key === 'seller_briefed' ? { ...r, retiredAt: new Date() } : r)),
      topic({ id: 'n', key: 'topic_new', label: 'Welcome pack', phase: 7, mandatory: true, sortOrder: 10 }),
    ];
    const after = buildMandatory({ agency: agency as never, docStatus: {}, bank: null, checklist: {}, topics: activeTopics(rows) });
    expect(after.total).toBe(before.total); // one out, one in
    expect(after.items.some((i) => i.key === 'seller_briefed')).toBe(false);
    expect(after.items.find((i) => i.key === 'topic_new')).toMatchObject({ group: 'Checklist (Phase 7)', phase: 7, required: true, done: false });
  });

  it('with no topics given it is the fixed list, as before', () => {
    const a = buildMandatory({ agency: agency as never, docStatus: {}, bank: null, checklist: {} });
    const b = buildMandatory({ agency: agency as never, docStatus: {}, bank: null, checklist: {}, topics: CHECKLIST_ITEMS });
    expect(a).toEqual(b);
  });
});

describe('cleanTopicInput', () => {
  it('a new topic needs a name and a phase from 1 to 7', () => {
    expect(cleanTopicInput({ label: '  ' , phase: 2 }, true)).toEqual({ error: 'Give the topic a name' });
    expect(cleanTopicInput({ label: 'X', phase: 9 }, true)).toEqual({ error: 'Choose a phase from 1 to 7' });
    expect(cleanTopicInput({ label: '  Welcome   pack ', phase: '4', section: ' Pack ', mandatory: true }, true))
      .toEqual({ patch: { label: 'Welcome pack', phase: 4, section: 'Pack', mandatory: true } });
  });

  it('an edit changes only what it sends, and retiring is an edit', () => {
    expect(cleanTopicInput({ label: 'New name' }, false)).toEqual({ patch: { label: 'New name' } });
    expect(cleanTopicInput({ retired: true }, false)).toEqual({ patch: { retired: true } });
    expect(cleanTopicInput({ section: '' }, false)).toEqual({ patch: { section: null } });
    expect(cleanTopicInput({}, false)).toEqual({ error: 'Nothing to change' });
    // a create cannot be born retired
    expect(cleanTopicInput({ label: 'X', phase: 2, retired: true }, true)).toEqual({ patch: { label: 'X', phase: 2 } });
  });
});

describe('ordering', () => {
  const rows = [{ id: 'a', phase: 2, sortOrder: 10 }, { id: 'b', phase: 2, sortOrder: 20 }, { id: 'c', phase: 3, sortOrder: 10 }];

  it('a phase is reordered whole', () => {
    expect(orderPlan(rows, 2, ['b', 'a'])).toEqual({ order: [{ id: 'b', sortOrder: 10 }, { id: 'a', sortOrder: 20 }] });
  });

  it('a partial, repeated or foreign list is refused', () => {
    for (const ids of [['a'], ['a', 'a'], ['a', 'c'], 'a,b']) {
      expect(orderPlan(rows, 2, ids)).toEqual({ error: 'The list has changed since it was opened. Close it and try again' });
    }
    expect(orderPlan(rows, 0, ['a', 'b'])).toEqual({ error: 'Choose a phase from 1 to 7' });
  });

  it('a new or moved topic goes to the end of its phase', () => {
    expect(endOf(rows, 2)).toBe(30);
    expect(endOf(rows, 5)).toBe(10);
  });
});

describe('topicChanges', () => {
  it('one History line per field that moved', () => {
    const before = topic({ label: 'Old', mandatory: false });
    expect(topicChanges(before, { label: 'New', mandatory: true, retired: true })).toEqual([
      { field: 'Name', before: 'Old', after: 'New' },
      { field: 'Required', before: 'No', after: 'Yes' },
      { field: 'Status', before: 'In use', after: 'Retired' },
    ]);
    expect(topicChanges(before, { label: 'Old' })).toEqual([]);
  });
});

// ─── the onboarding reads the topics ──────────────────────────────────────────

function onboarding(opts: { topics?: ChecklistTopicRow[] | 'missing'; checklist?: Row } = {}) {
  const state = { updates: [] as Row[], audit: [] as unknown[][] };
  const row = { id: 'ph1', agencyId: 'ag1', employeeId: null, checklist: opts.checklist ?? {}, data: {}, completedAt: null, createdById: null };
  const prisma: Row = {
    agency: { findUnique: async () => ({ id: 'ag1', code: 'A1', name: 'Baan Dee', phone: '1' }) },
    agencyOnboardingPhase: {
      findUnique: async () => ({ ...row, participants: [] }),
      update: async (a: { data: Row }) => { state.updates.push(a.data); Object.assign(row, a.data); return row; },
    },
    agencyOnboardingDocument: { findMany: async () => [] },
    agencyOnboardingBank: { findUnique: async () => null },
    agencyOnboardingAgreement: { findUnique: async () => null },
    agencyOnboardingParticipant: { findMany: async () => [] },
    user: { findMany: async () => [] },
    task: { findUnique: async () => null },
    $queryRaw: async () => [],
  };
  if (opts.topics !== 'missing') prisma.onboardingChecklistTopic = { findMany: async () => opts.topics ?? [] };
  const svc = new AgencyOnboardingService(prisma as never, { log: async (...a: unknown[]) => { state.audit.push(a); } } as never);
  return { svc, state };
}

const manager = { userId: 'u-m', role: 'manager' as const, employeeId: null };
const seller = { userId: 'u-s', role: 'seller' as const, employeeId: 'e-s' };

describe('the onboarding page uses the topics managers keep', () => {
  const kept = () => [
    ...seeded().map((r) => (r.key === 'line_group_created' ? { ...r, label: 'LINE group opened' }
      : r.key === 'seller_briefed' ? { ...r, retiredAt: new Date() } : r)),
    topic({ id: 'n', key: 'topic_new', label: 'Welcome pack', phase: 2, mandatory: true, sortOrder: 999 }),
  ];

  it('detail: renamed keeps its tick, retired is gone, new is there', async () => {
    const { svc } = onboarding({ topics: kept(), checklist: { line_group_created: { done: true }, seller_briefed: { done: true } } });
    const d = await svc.detail(manager, 'ag1');
    const byKey = new Map(d.checklist.map((c) => [c.key, c]));
    expect(byKey.get('line_group_created')).toMatchObject({ label: 'LINE group opened', done: true });
    expect(byKey.has('seller_briefed')).toBe(false);
    expect(byKey.get('topic_new')).toMatchObject({ label: 'Welcome pack', mandatory: true, done: false });
    expect(d.mandatory.items.some((i) => i.key === 'topic_new' && i.required)).toBe(true);
  });

  it('detail: the fixed list while the table is not there', async () => {
    const { svc } = onboarding({ topics: 'missing' });
    expect((await svc.detail(manager, 'ag1')).checklist.map((c) => c.key)).toEqual(CHECKLIST_ITEMS.map((i) => i.key));
  });

  it('ticking a new topic adds it, and leaves every other tick as it was', async () => {
    const before = { line_group_created: { done: true, at: '2026-12-01T00:00:00.000Z', by: 'u1' }, seller_briefed: { done: true } };
    const { svc, state } = onboarding({ topics: kept(), checklist: { ...before } });
    await svc.toggleChecklist(manager, 'ag1', 'topic_new', true);
    const saved = state.updates[0].checklist as Row;
    expect(saved.line_group_created).toEqual(before.line_group_created);
    expect(saved.seller_briefed).toEqual(before.seller_briefed); // retired, and still kept
    expect(saved.topic_new).toMatchObject({ done: true, by: 'u-m' });
    expect(state.audit[0]).toEqual(['u-m', 'update', 'agency_onboarding', 'ag1', expect.objectContaining({ field: 'Checklist · Welcome pack', resets: true })]);
  });

  it('a retired topic cannot be ticked', async () => {
    const { svc, state } = onboarding({ topics: kept() });
    await expect(svc.toggleChecklist(manager, 'ag1', 'seller_briefed', true)).rejects.toThrow('Unknown checklist item');
    expect(state.updates).toHaveLength(0);
  });
});

// ─── the editor's service ─────────────────────────────────────────────────────

function editor(rows: ChecklistTopicRow[]) {
  const state = { rows: rows.map((r) => ({ ...r })), created: [] as Row[], updated: [] as Row[], audit: [] as unknown[][] };
  const prisma = {
    onboardingChecklistTopic: {
      findMany: async () => state.rows.map((r) => ({ ...r })),
      create: async (a: { data: Row }) => { const r = { id: 'new1', retiredAt: null, ...a.data } as never; state.created.push(a.data); state.rows.push(r); return r; },
      update: async (a: { where: { id: string }; data: Row }) => {
        state.updated.push({ id: a.where.id, ...a.data });
        const r = state.rows.find((x) => x.id === a.where.id)!;
        Object.assign(r, a.data);
        return r;
      },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const svc = new OnboardingChecklistService(prisma as never, { log: async (...a: unknown[]) => { state.audit.push(a); } } as never);
  return { svc, state };
}

describe('OnboardingChecklistService', () => {
  const two = () => [topic({ id: 'a', key: 'k_a', label: 'A', sortOrder: 10 }), topic({ id: 'b', key: 'k_b', label: 'B', sortOrder: 20 })];

  it('only managers and admins change topics; everybody reads them', async () => {
    const { svc, state } = editor(two());
    await expect(svc.create(seller, { label: 'X', phase: 2 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.update(seller, 'a', { label: 'X' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.reorder(seller, 2, ['b', 'a'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(state.created).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
    expect((await svc.list(seller)).can.edit).toBe(false);
    expect((await svc.list(manager)).can.edit).toBe(true);
    expect(capabilities(manager).editChecklist).toBe(true);
    expect(capabilities({ userId: 'x', role: 'system_admin' }).editChecklist).toBe(true);
    expect(capabilities({ userId: 'x', role: 'agency_support' }).editChecklist).toBe(false);
  });

  it('adds a topic with a new key, at the end of its phase, and logs it', async () => {
    const { svc, state } = editor(two());
    await svc.create(manager, { label: 'Welcome pack', phase: 2, mandatory: true });
    expect(state.created[0]).toMatchObject({ label: 'Welcome pack', phase: 2, mandatory: true, sortOrder: 30, createdById: 'u-m' });
    expect(state.created[0].key).toMatch(/^topic_[0-9a-f]{12}$/);
    expect(state.audit[0].slice(0, 4)).toEqual(['u-m', 'create', CHECKLIST_ENTITY, 'new1']);
  });

  it('a rename changes the label and never the key', async () => {
    const { svc, state } = editor(two());
    await svc.update(manager, 'a', { label: 'A renamed' });
    expect(state.updated[0]).toEqual({ id: 'a', label: 'A renamed', updatedById: 'u-m' });
    expect(state.audit[0]).toEqual(['u-m', 'update', CHECKLIST_ENTITY, 'a', expect.objectContaining({ field: 'A · Name', before: 'A', after: 'A renamed' })]);
  });

  it('retire and restore', async () => {
    const { svc, state } = editor(two());
    await svc.update(manager, 'a', { retired: true });
    expect(state.updated[0].retiredAt).toBeInstanceOf(Date);
    expect(state.updated[0].retiredById).toBe('u-m');
    await svc.update(manager, 'a', { retired: false });
    expect(state.updated[1]).toMatchObject({ retiredAt: null, retiredById: null });
  });

  it('moving to another phase puts it at the end there', async () => {
    const { svc, state } = editor([...two(), topic({ id: 'c', key: 'k_c', phase: 4, sortOrder: 40 })]);
    await svc.update(manager, 'a', { phase: 4 });
    expect(state.updated[0]).toMatchObject({ phase: 4, sortOrder: 50 });
  });

  it('reorders a phase, and refuses a list that does not match it', async () => {
    const { svc, state } = editor(two());
    await expect(svc.reorder(manager, 2, ['a'])).rejects.toThrow('The list has changed');
    await svc.reorder(manager, 2, ['b', 'a']);
    expect(state.updated.map((u) => [u.id, u.sortOrder])).toEqual([['b', 10], ['a', 20]]);
    expect(state.audit[0]).toEqual(['u-m', 'update', CHECKLIST_ENTITY, 'phase-2', expect.objectContaining({ after: 'B → A' })]);
  });

  it('nothing to change writes nothing', async () => {
    const { svc, state } = editor(two());
    await svc.update(manager, 'a', { label: 'A' });
    expect(state.updated).toHaveLength(0);
    expect(state.audit).toHaveLength(0);
  });
});

describe('wiring', () => {
  it('the topics have their own path, clear of /agency-onboarding/:agencyId', () => {
    const c = SRC('agency-onboarding', 'onboarding-checklist.controller.ts');
    expect(c).toContain("@Controller('onboarding-checklist')");
    expect(c).toContain('@UseGuards(JwtAuthGuard)');
    const m = SRC('agency-onboarding', 'agency-onboarding.module.ts');
    expect(m).toContain('controllers: [AgencyOnboardingController, OnboardingChecklistController]');
    expect(m).toContain('providers: [AgencyOnboardingService, OnboardingChecklistService]');
  });

  it('the onboarding service took no new dependency (onboarding-reminder.spec reads its constructor)', () => {
    expect(SRC('agency-onboarding', 'agency-onboarding.service.ts'))
      .toContain('constructor(\n    private prisma: PrismaService,\n    private audit: AuditService,\n    // Optional so the specs that construct this service by hand still can.\n    @Optional() private linked?: LinkedTaskService,\n  ) {');
  });
});
