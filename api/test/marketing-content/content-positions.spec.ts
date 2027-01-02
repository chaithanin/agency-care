import { MarketingContentService } from '../../src/marketing-content/marketing-content.service';
import {
  MARKETING_CONTENT_MIGRATION_STATEMENTS, ROLE_POSITION_KEY, applyMarketingContentMigrations,
} from '../../src/marketing-content/marketing-content.migrations';
import { SECTIONS } from '../../src/marketing-content/marketing-content.rules';
import {
  FIRST_POSITIONS, MANAGER_SLOT, ROLE_DOES, ROLE_LABEL, ROLE_SECTIONS, ROLE_SLOTS, applyMoves, cleanPosition, mayAddPosition, mayEditPosition,
  newPositionId, openWorkOf, retireRefusal, roleOfSection, routeSection, teamGroups, type Position,
} from '../../src/marketing-content/marketing-team.rules';
import { plansFor } from '../../src/marketing-content/marketing-monthly-plan';

/**
 * The marketing positions (owner, 2027-01-01): "Please add option to add new team member and position",
 * then "Yes, add a positions table" and "Yes, build exactly that". Pure rules first, then the service
 * against an in-memory database: nothing here reaches a real one.
 */

const pos = (over: Partial<Position> & { id: string }): Position => ({ name: over.id, sections: [], does: 'write', order: 9, active: true, ...over });
const FIVE = FIRST_POSITIONS.map((p) => ({ ...p, sections: [...p.sections] }));

describe('the five role slots are the first positions, unchanged', () => {
  it('same codes, names, types of work and what they do, in the same order', () => {
    expect(FIRST_POSITIONS.map((p) => p.id)).toEqual([...ROLE_SLOTS]);
    for (const p of FIRST_POSITIONS) {
      expect(p.name).toBe(ROLE_LABEL[p.id as keyof typeof ROLE_LABEL]);
      expect(p.sections).toEqual([...ROLE_SECTIONS[p.id as keyof typeof ROLE_SECTIONS]]);
      expect(p.does).toBe(ROLE_DOES[p.id as keyof typeof ROLE_DOES]);
      expect(p.active).toBe(true);
    }
  });
  it('every type of work has exactly one of them', () => {
    for (const s of SECTIONS) expect(FIRST_POSITIONS.filter((p) => p.sections.includes(s))).toHaveLength(1);
  });
});

describe('routing follows the positions in use', () => {
  const six = [...FIVE.map((p) => (p.id === 'seo_web_email' ? { ...p, sections: ['seo', 'website', 'email'] } : p)), pos({ id: 'content_writer', sections: ['seo_blog'], order: 6 })];
  it('a type of work goes to the position that has it now', () => {
    expect(roleOfSection('seo_blog', six)).toBe('content_writer');
    expect(roleOfSection('seo', six)).toBe('seo_web_email');
    expect(routeSection('seo_blog', { content_writer: 'nok' }, six)).toEqual({ userId: 'nok', as: 'write', role: 'content_writer' });
  });
  it('while the new position is open its work goes to the Marketing manager', () => {
    expect(routeSection('seo_blog', { marketing_manager: 'freya' }, six)?.userId).toBe('freya');
  });
  it('a retired position routes nothing', () => {
    const retired = six.map((p) => (p.id === 'content_writer' ? { ...p, active: false } : p));
    expect(roleOfSection('seo_blog', retired)).toBeNull();
  });
  it('what a position does decides the place: a designing position is the designer', () => {
    const ps = [...FIVE, pos({ id: 'photographer', sections: ['design'], does: 'design', order: 0 })];
    expect(routeSection('design', { photographer: 'nok' }, ps)).toEqual({ userId: 'nok', as: 'design', role: 'photographer' });
  });
  it('the Team tab shows the positions in use, in order, with what they do', () => {
    const g = teamGroups({}, [], new Set(), [...six, pos({ id: 'old', active: false, order: 0 })]);
    expect(g.roles.map((r) => r.role)).toEqual([...ROLE_SLOTS, 'content_writer']);
    expect(g.roles.find((r) => r.role === 'content_writer')).toMatchObject({ label: 'content_writer', does: 'write', sections: [{ code: 'seo_blog', name: 'SEO blog' }] });
  });
  it('the monthly plan goes to whoever has its type of work now', () => {
    const rows = plansFor({ marketing_manager: 'freya', seo_web_email: 'thom', content_writer: 'nok' }, { startsOn: '2027-02-01', approverId: null, loaderId: 'boss' }, six);
    const blogs = rows.find((r) => r.template.key === 'blogs')!;
    expect(blogs.writerRole).toBe('content_writer');
    expect(blogs.plan?.ownerId).toBe('nok');
    expect(rows.find((r) => r.template.key === 'gmb')!.plan?.ownerId).toBe('nok'); // Google My Business is SEO blog work too
    expect(rows.find((r) => r.template.key === 'newsletter')!.plan?.ownerId).toBe('thom');
  });
  it('with the first five it is as it was', () => {
    const a = plansFor({ marketing_manager: 'freya' }, { startsOn: '2027-02-01', approverId: null, loaderId: 'boss' });
    const b = plansFor({ marketing_manager: 'freya' }, { startsOn: '2027-02-01', approverId: null, loaderId: 'boss' }, FIVE);
    expect(b.map((r) => [r.template.key, r.plan?.ownerId, r.plan?.designerId])).toEqual(a.map((r) => [r.template.key, r.plan?.ownerId, r.plan?.designerId]));
    expect(a.every((r) => r.writerRole === r.template.writer)).toBe(true);
  });
});

describe('a position as typed in', () => {
  it('needs a name, not one in use, and whether it writes or designs', () => {
    expect(cleanPosition({ name: '  ', does: 'write' }, FIVE, SECTIONS)).toEqual({ error: 'Give the position a name' });
    expect(cleanPosition({ name: 'graphic designer', does: 'design' }, FIVE, SECTIONS)).toEqual({ error: 'There is already a position called Graphic Designer' });
    expect(cleanPosition({ name: 'Writer' }, FIVE, SECTIONS)).toEqual({ error: 'Say whether it writes the copy or makes the design' });
    expect(cleanPosition({ name: 'x'.repeat(81), does: 'write' }, FIVE, SECTIONS)).toEqual({ error: "A position's name is at most 80 letters" });
    expect(cleanPosition({ name: 'Writer', does: 'write', sections: ['nope'] }, FIVE, SECTIONS)).toEqual({ error: 'Unknown type of work: nope' });
  });
  it('a retired position\'s name can be used again', () => {
    const ps = [...FIVE, pos({ id: 'writer', name: 'Writer', active: false })];
    expect('value' in cleanPosition({ name: 'Writer', does: 'write' }, ps, SECTIONS)).toBe(true);
  });
  it('tidies the name and keeps each type of work once', () => {
    const c = cleanPosition({ name: '  Content   writer ', does: 'write', sections: ['seo_blog', 'seo_blog'] }, FIVE, SECTIONS);
    expect(c).toEqual({ value: { name: 'Content writer', sections: ['seo_blog'], does: 'write' }, moves: [{ section: 'seo_blog', from: 'seo_web_email', to: '' }] });
  });
  it('a type picked for a position moves to it; one let go goes to the Marketing manager', () => {
    const c = cleanPosition({ name: 'SEO / Website / Email marketing', does: 'write', sections: ['seo', 'seo_blog', 'website', 'ads'] }, FIVE, SECTIONS, 'seo_web_email');
    expect('moves' in c && c.moves).toEqual([
      { section: 'ads', from: 'online_analyst', to: 'seo_web_email' },
      { section: 'email', from: 'seo_web_email', to: MANAGER_SLOT },
    ]);
    const after = applyMoves(FIVE, 'moves' in c ? c.moves : [], 'seo_web_email');
    expect(after.get('online_analyst')).toEqual(['report', 'admin']);
    expect(after.get(MANAGER_SLOT)).toEqual(['post', 'email']);
    expect(after.get('seo_web_email')).toEqual(['seo', 'seo_blog', 'website', 'ads']);
  });
  it('NEGATIVE: the Marketing manager cannot let a type of work go with nowhere for it to go', () => {
    expect(cleanPosition({ name: 'Marketing manager', does: 'write', sections: [] }, FIVE, SECTIONS, MANAGER_SLOT))
      .toEqual({ error: 'To take a type of work off the Marketing manager, pick it for another position' });
  });
  it('a new position takes its types of work from the positions that had them', () => {
    const c = cleanPosition({ name: 'Social admin', does: 'write', sections: ['post', 'admin'] }, FIVE, SECTIONS);
    const after = applyMoves(FIVE, 'moves' in c ? c.moves : [], 'social_admin');
    expect(after.get('social_admin')).toEqual(['post', 'admin']);
    expect(after.get(MANAGER_SLOT)).toEqual([]);
    expect(after.get('online_analyst')).toEqual(['ads', 'report']);
  });
  it('its code comes from its name, never one already used', () => {
    expect(newPositionId('Content writer', [...ROLE_SLOTS])).toBe('content_writer');
    expect(newPositionId('Content writer', ['content_writer', 'content_writer_2'])).toBe('content_writer_3');
    expect(newPositionId('นักเขียน', [])).toBe('position');
    expect(newPositionId('Graphic Designer', [...ROLE_SLOTS])).toBe('graphic_designer_2');
  });
});

describe('who may add, change and retire', () => {
  const H = { marketing_manager: 'freya' };
  it('the Marketing manager and managers add positions and team members; nobody else', () => {
    expect(mayAddPosition({ id: 'freya', role: 'marketing' }, H)).toBeNull();
    expect(mayAddPosition({ id: 'boss', role: 'manager' }, H)).toBeNull();
    expect(mayAddPosition({ id: 'a', role: 'admin' }, H)).toBeNull();
    expect(mayAddPosition({ id: 'thom', role: 'marketing' }, H)).toBe('Only a manager or the Marketing manager can add a position or a team member');
  });
  it('NEGATIVE: only managers change or retire a position, not the Marketing manager', () => {
    expect(mayEditPosition({ id: 'boss', role: 'manager' })).toBeNull();
    expect(mayEditPosition({ id: 'freya', role: 'marketing' })).toBe('Only a manager can change or retire a position');
  });
  it('a position is retired only with no open work, and never the Marketing manager', () => {
    const video = FIVE.find((p) => p.id === 'video_creation')!;
    expect(retireRefusal(video, 0)).toBeNull();
    expect(retireRefusal(video, 2)).toMatch(/^It still has 2 open items or repeat plans/);
    expect(retireRefusal(FIVE[0], 0)).toMatch(/Marketing manager cannot be retired/);
    expect(retireRefusal({ ...video, active: false }, 0)).toBe('That position is not there any more');
  });
  it('its open work: the open items and active plans of its types, and the Graphic Designer\'s pictures', () => {
    const items = [
      { status: 'draft', section: 'design', designerId: null },
      { status: 'published', section: 'design', designerId: null },
      { status: 'copy_ready', section: 'post', designerId: 'gd' },
      { status: 'copy_ready', section: 'post', designerId: 'other' },
    ];
    const plans = [{ active: true, section: 'ads', designerId: 'gd' }, { active: false, section: 'design', designerId: null }];
    const gd = FIVE.find((p) => p.id === 'graphic_designer')!;
    expect(openWorkOf(gd, 'gd', items, plans)).toBe(3);
    expect(openWorkOf(gd, null, items, plans)).toBe(1);
    expect(openWorkOf({ id: 'x', sections: [] }, 'gd', items, plans)).toBe(0);
  });
});

describe('the table, as approved', () => {
  const sql = MARKETING_CONTENT_MIGRATION_STATEMENTS;
  it('one new table with exactly the approved columns', () => {
    const t = sql.find((x) => x.includes('CREATE TABLE IF NOT EXISTS "marketing_positions"'))!;
    const cols = [...t.matchAll(/^\s+"([a-z_]+)" /gm)].map((m) => m[1]);
    expect(cols).toEqual(['id', 'name', 'sections', 'does', 'sort_order', 'active']);
  });
  it('the five first rows, written once: a renamed or retired one stays so', () => {
    const seed = sql.find((x) => x.startsWith('INSERT INTO "marketing_positions"'))!;
    for (const p of FIRST_POSITIONS) expect(seed).toContain(`('${p.id}', '${p.name}', ARRAY[${p.sections.map((s) => `'${s}'`).join(', ')}]::TEXT[], '${p.does}', ${p.order})`);
    expect(seed).toMatch(/ON CONFLICT \("id"\) DO NOTHING$/);
  });
  it('the role becomes a key to it, made before the CHECK goes, after the table and its rows', () => {
    const at = (f: (x: string) => boolean) => sql.findIndex(f);
    const table = at((x) => x.includes('CREATE TABLE IF NOT EXISTS "marketing_positions"'));
    const seed = at((x) => x.startsWith('INSERT INTO "marketing_positions"'));
    const key = sql.indexOf(ROLE_POSITION_KEY);
    const drop = sql.indexOf('ALTER TABLE "marketing_role_holders" DROP CONSTRAINT IF EXISTS "marketing_role_holders_role_check"');
    expect(table).toBeGreaterThan(-1);
    expect([table < seed, seed < key, key < drop]).toEqual([true, true, true]);
    // no role-holder row is touched
    expect(sql.filter((x) => /marketing_role_holders/.test(x) && /^(INSERT|UPDATE|DELETE)/i.test(x))).toEqual([]);
  });
  it('the key already there is fine when every statement runs; any other error still stops', async () => {
    const ran: string[] = [];
    await applyMarketingContentMigrations({ $executeRawUnsafe: async (s: string) => { ran.push(s); if (s === ROLE_POSITION_KEY) throw new Error('constraint "marketing_role_holders_role_fkey" for relation "marketing_role_holders" already exists'); } });
    expect(ran).toEqual([...sql]);
    await expect(applyMarketingContentMigrations({ $executeRawUnsafe: async (s: string) => { if (s === ROLE_POSITION_KEY) throw new Error('violates foreign key constraint'); } }))
      .rejects.toThrow('violates foreign key constraint');
  });
});

// ── the service, against a small in-memory database ─────────────────────────────────────────────
type Rec = Record<string, any>;
function matches(row: Rec, where: Rec | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'AND') return (cond as Rec[]).every((c) => matches(row, c));
    if (k === 'OR') return (cond as Rec[]).some((c) => matches(row, c));
    if (k === 'NOT') return !matches(row, cond);
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (typeof cond !== 'object' || Array.isArray(cond)) return v === cond;
    return Object.entries(cond as Rec).every(([op, x]) => {
      switch (op) {
        case 'in': return (x as unknown[]).includes(v);
        case 'notIn': return !(x as unknown[]).includes(v);
        case 'has': return Array.isArray(v) && v.includes(x);
        case 'hasSome': return Array.isArray(v) && (x as unknown[]).some((y) => v.includes(y));
        case 'is': return v != null && matches(v, x as Rec);
        case 'contains': return typeof v === 'string' && v.toLowerCase().includes(String(x).toLowerCase());
        case 'mode': return true;
        default: return matches(v ?? {}, { [op]: x });
      }
    });
  });
}
function table(rows: Rec[] = [], key = 'id') {
  return {
    rows,
    findUnique: async ({ where }: Rec) => { const r = rows.find((x) => x[key] === where[key] || (where.id && x.id === where.id)); return r ? { ...r } : null; },
    findFirst: async ({ where }: Rec = {}) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r } : null; },
    findMany: async (q: Rec = {}) => rows.filter((r) => matches(r, q.where)).map((r) => ({ ...r })),
    count: async ({ where }: Rec = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Rec) => {
      if (data.id && rows.some((r) => r.id === data.id)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      const row = { id: `id${rows.length + 1}`, ...data }; rows.push(row); return row;
    },
    update: async ({ where, data }: Rec) => { const r = rows.find((x) => x.id === where.id)!; Object.assign(r, data); return r; },
    updateMany: async ({ where, data }: Rec) => { const hit = rows.filter((r) => matches(r, where)); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
    groupBy: async () => [],
  };
}
const MKT = { id: 'dep-mkt', code: 'MARKETING', name: 'Marketing' };
const SALES = { id: 'dep-sales', code: 'SALES', name: 'Sales' };
const emp = (id: string, dep: Rec | null, active = true) => ({ id: `e-${id}`, isActive: active, departmentId: dep?.id ?? null, photoUrl: null, department: dep });
const USERS = [
  { id: 'freya', name: 'Freya', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: emp('freya', MKT) },
  { id: 'thom', name: 'Thom', role: 'marketing', additionalRoles: [], isActive: true, photoUrl: null, employee: emp('thom', MKT) },
  { id: 'boss', name: 'Khun Boss', role: 'manager', additionalRoles: [], isActive: true, photoUrl: null, employee: emp('boss', null) },
  { id: 'ploy', name: 'Ploy', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: emp('ploy', SALES) },
  { id: 'nokemp', name: 'No Record', role: 'sales', additionalRoles: [], isActive: true, photoUrl: null, employee: null },
  { id: 'gone', name: 'Gone', role: 'sales', additionalRoles: [], isActive: false, photoUrl: null, employee: emp('gone', SALES) },
];
const T0 = new Date('2026-12-31T02:00:00Z');
const me = (id: string, role = 'marketing') => ({ id, role, activeRole: role, name: id, additionalRoles: [] }) as any;

function setup(opts: { positions?: boolean; departments?: Rec[] } = {}) {
  const db: Rec = {
    marketingContentItem: table(), marketingContentPlan: table(), marketingApproval: table(), marketingContentStep: table(),
    marketingRoleHolder: table([
      { id: 'h1', role: 'marketing_manager', userId: 'freya', fromAt: T0, toAt: null, setById: 'boss', endedById: null },
      { id: 'h2', role: 'seo_web_email', userId: 'thom', fromAt: T0, toAt: null, setById: 'boss', endedById: null },
    ]),
    attachment: table(), taskComment: table(), auditLog: table(), masterData: table(), marketingBudget: table(),
    user: table(USERS.map((u) => ({ ...u, employee: u.employee ? { ...u.employee } : null }))),
    employee: table(USERS.filter((u) => u.employee).map((u) => ({ ...u.employee!, userId: u.id }))),
    department: table(opts.departments ?? [MKT, SALES], 'code'),
  };
  if (opts.positions !== false) db.marketingPosition = table(FIRST_POSITIONS.map((p) => ({ id: p.id, name: p.name, sections: [...p.sections], does: p.does, sortOrder: p.order, active: true })));
  db.$transaction = async (fn: (tx: Rec) => Promise<unknown>) => fn(db);
  const audit = { log: jest.fn(async () => undefined) };
  const notif = { createInAppFor: jest.fn(async () => ({ id: 'n' })) };
  return { db, audit, svc: new MarketingContentService(db as any, audit as any, notif as any) };
}

describe('the service: positions', () => {
  it('with no table yet it is the five role slots, as before', async () => {
    const { svc } = setup({ positions: false });
    expect((await svc.positions()).map((p) => p.id)).toEqual([...ROLE_SLOTS]);
    expect((await svc.meta(me('boss', 'manager'))).roles?.map((r) => r.code)).toEqual([...ROLE_SLOTS]);
  });

  it('the Marketing manager adds a position; its type of work leaves SEO and its work waits with her', async () => {
    const { svc, db, audit } = setup();
    const r = await svc.addPosition(me('freya'), { name: 'Content writer', sections: ['seo_blog'], does: 'write' });
    expect(r).toEqual({ id: 'content_writer', name: 'Content writer', moved: [{ section: 'seo_blog', name: 'SEO blog', from: 'SEO / Website / Email marketing', to: 'Content writer' }] });
    const rows = db.marketingPosition.rows as Rec[];
    expect(rows.find((x) => x.id === 'content_writer')).toMatchObject({ sections: ['seo_blog'], does: 'write', sortOrder: 6, active: true });
    expect(rows.find((x) => x.id === 'seo_web_email')!.sections).toEqual(['seo', 'website', 'email']);
    const meta = await svc.meta(me('freya'));
    expect(meta.sections.find((s) => s.code === 'seo_blog')).toMatchObject({ role: 'content_writer', routeTo: { userId: 'freya', as: 'write' } });
    expect(meta.roles?.map((x) => x.code)).toEqual([...ROLE_SLOTS, 'content_writer']);
    expect(audit.log).toHaveBeenCalledWith('freya', 'create', 'marketing_position', 'content_writer', expect.objectContaining({ name: 'Content writer' }));
  });

  it('a person put in the new position gets its new work', async () => {
    const { svc } = setup();
    await svc.addPosition(me('boss', 'manager'), { name: 'Content writer', sections: ['seo_blog'], does: 'write' });
    await svc.setRole(me('boss', 'manager'), 'content_writer', { userId: 'ploy' });
    const meta = await svc.meta(me('boss', 'manager'));
    expect(meta.sections.find((s) => s.code === 'seo_blog')!.routeTo).toEqual({ userId: 'ploy', as: 'write' });
    expect((await svc.roleHistory('content_writer')).history[0]).toMatchObject({ roleName: 'Content writer', person: { id: 'ploy' } });
  });

  it('NEGATIVE: someone else cannot add one; the Marketing manager cannot change or retire one', async () => {
    const { svc, db } = setup();
    await expect(svc.addPosition(me('thom'), { name: 'Writer', does: 'write' })).rejects.toThrow('Only a manager or the Marketing manager can add a position or a team member');
    await expect(svc.editPosition(me('freya'), 'video_creation', { name: 'Video', does: 'design', sections: ['video'] })).rejects.toThrow('Only a manager can change or retire a position');
    await expect(svc.retirePosition(me('freya'), 'video_creation')).rejects.toThrow('Only a manager can change or retire a position');
    expect(db.marketingPosition.rows).toHaveLength(5);
  });

  it('a manager renames a position; the history of who held it reads the new name', async () => {
    const { svc, db } = setup();
    await svc.editPosition(me('boss', 'manager'), 'seo_web_email', { name: 'SEO and Email', does: 'write', sections: ['seo', 'seo_blog', 'website', 'email'] });
    expect(db.marketingPosition.rows.find((x: Rec) => x.id === 'seo_web_email').name).toBe('SEO and Email');
    expect((await svc.roleHistory('seo_web_email')).history[0].roleName).toBe('SEO and Email');
    expect(db.marketingRoleHolder.rows.find((x: Rec) => x.id === 'h2')).toMatchObject({ role: 'seo_web_email', userId: 'thom', toAt: null });
    await expect(svc.editPosition(me('boss', 'manager'), 'seo_web_email', { name: 'Graphic Designer', does: 'write', sections: [] }))
      .rejects.toThrow('There is already a position called Graphic Designer');
  });

  it('a position with open work is not retired; with none it is, its person leaves it and the history stays', async () => {
    const { svc, db, audit } = setup();
    db.marketingContentItem.rows.push({ id: 'i1', status: 'draft', section: 'video', designerId: null, ownerId: 'freya' });
    await expect(svc.retirePosition(me('boss', 'manager'), 'video_creation')).rejects.toThrow(/^It still has 1 open item or repeat plan/);
    db.marketingRoleHolder.rows.push({ id: 'h3', role: 'video_creation', userId: 'ploy', fromAt: T0, toAt: null, setById: 'boss', endedById: null });
    db.marketingContentItem.rows[0].status = 'published';
    const r = await svc.retirePosition(me('boss', 'manager'), 'video_creation');
    expect(r).toMatchObject({ id: 'video_creation', holderLeft: 'ploy', moved: [{ section: 'video', to: 'Marketing manager' }] });
    const rows = db.marketingPosition.rows as Rec[];
    expect(rows.find((x) => x.id === 'video_creation')).toMatchObject({ active: false, sections: [] });
    expect(rows.find((x) => x.id === 'marketing_manager')!.sections).toEqual(['post', 'video']);
    expect(db.marketingRoleHolder.rows.find((x: Rec) => x.id === 'h3')).toMatchObject({ endedById: 'boss' });
    expect(db.marketingRoleHolder.rows.find((x: Rec) => x.id === 'h3').toAt).toBeInstanceOf(Date);
    expect((await svc.meta(me('boss', 'manager'))).roles?.map((x) => x.code)).not.toContain('video_creation');
    expect((await svc.roleHistory('video_creation')).history[0]).toMatchObject({ roleName: 'Video Creation', person: { id: 'ploy' } });
    await expect(svc.setRole(me('boss', 'manager'), 'video_creation', { userId: 'thom' })).rejects.toThrow('Unknown marketing role');
    expect(audit.log).toHaveBeenCalledWith('boss', 'update', 'marketing_position', 'video_creation', expect.objectContaining({ retired: true }));
  });

  it('NEGATIVE: the Marketing manager is never retired', async () => {
    const { svc } = setup();
    await expect(svc.retirePosition(me('boss', 'manager'), 'marketing_manager')).rejects.toThrow(/cannot be retired/);
  });

  it('the Team tab says each position\'s open work and who may add or change', async () => {
    const { svc, db } = setup();
    db.marketingContentItem.rows.push({ id: 'i1', status: 'draft', section: 'seo', ownerId: 'thom', designerId: null, approverId: null, channels: [], title: 'x' });
    db.marketingContentPlan.rows.push({ id: 'p1', active: true, section: 'email', designerId: null });
    const asFreya = await svc.team(me('freya'), {});
    expect(asFreya.roles.find((x) => x.role === 'seo_web_email')!.openWork).toBe(2);
    expect([asFreya.canAddPositions, asFreya.canEditPositions]).toEqual([true, false]);
    const asThom = await svc.team(me('thom'), {});
    expect([asThom.canAddPositions, asThom.canEditPositions]).toEqual([false, false]);
  });
});

describe('the service: team members', () => {
  it('lists active staff with a staff record outside Marketing', async () => {
    const { svc } = setup();
    const r = await svc.memberCandidates(me('freya'), {});
    expect(r.candidates.map((c) => [c.id, c.department])).toEqual([['boss', null], ['ploy', 'Sales']]);
    expect((await svc.memberCandidates(me('freya'), { q: 'plo' })).candidates.map((c) => c.id)).toEqual(['ploy']);
  });

  it('adding one moves their department to Marketing, tells them, and logs it', async () => {
    const { svc, db, audit } = setup();
    const r = await svc.addMember(me('freya'), { userId: 'ploy' });
    expect(r).toEqual({ person: { id: 'ploy', name: 'Ploy', photoUrl: null }, already: false, from: 'Sales' });
    expect(db.employee.rows.find((x: Rec) => x.id === 'e-ploy').departmentId).toBe('dep-mkt');
    expect(audit.log).toHaveBeenCalledWith('freya', 'update', 'employee', 'e-ploy', expect.objectContaining({ changes: { departmentId: { from: 'dep-sales', to: 'dep-mkt' } } }));
    // nothing else about them changes: their account and role stay
    expect(db.user.rows.find((x: Rec) => x.id === 'ploy')).toMatchObject({ role: 'sales', isActive: true });
  });

  it('someone already in Marketing is left as they are', async () => {
    const { svc, db } = setup();
    expect(await svc.addMember(me('freya'), { userId: 'thom' })).toMatchObject({ already: true });
    expect(db.employee.rows.find((x: Rec) => x.id === 'e-thom').departmentId).toBe('dep-mkt');
  });

  it('NEGATIVE: not for someone with no staff record, an inactive account, a person outside the team or with no Marketing department', async () => {
    const { svc, db } = setup();
    await expect(svc.addMember(me('freya'), { userId: 'nokemp' })).rejects.toThrow('No Record has no active staff record yet');
    await expect(svc.addMember(me('freya'), { userId: 'gone' })).rejects.toThrow('Choose an active member of staff');
    await expect(svc.addMember(me('thom'), { userId: 'ploy' })).rejects.toThrow('Only a manager or the Marketing manager');
    await expect(svc.memberCandidates(me('thom'), {})).rejects.toThrow('Only a manager or the Marketing manager');
    const none = setup({ departments: [SALES] });
    await expect(none.svc.addMember(me('freya'), { userId: 'ploy' })).rejects.toThrow('The company has no Marketing department yet');
    expect(db.employee.rows.find((x: Rec) => x.id === 'e-ploy').departmentId).toBe('dep-sales');
  });
});
