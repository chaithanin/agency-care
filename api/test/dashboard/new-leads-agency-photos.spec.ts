import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DashboardService } from '../../src/dashboard/dashboard.service';

/**
 * Dashboard -> New Lead Registered -> the list behind the figure: which agency, and the photo.
 *
 * Requested 2026-12-03 (screenshot of the list): "please add here which agency bring the customer
 * and the photo, now we cannot see". The list said TYPE = Agency and never said which agency, and
 * the Photo Evidence uploaded when the customer was registered could only be seen by opening the
 * customer.
 *
 * What was wrong: `newLeadsList` already read `agencyName` from the database and then dropped it,
 * and it never looked at the lead's photo records at all.
 *
 * What this proves:
 *  - each row carries the agency: the name stored at registration, or - when the lead holds only
 *    the link - the agency's own name, read once for all such rows;
 *  - each row carries its Photo Evidence record ids, oldest first, and ONLY ids: the picture is
 *    served by the customer's own access-checked route, so this list hands out no image;
 *  - the negative cases: a walk-in lead has no agency and no photos and says so with '' and [],
 *    another lead's photo never lands on this one, and an empty list asks for no photos at all;
 *  - the page renders both columns and loads a thumbnail through the access-checked component.
 */

/** Records every call, and answers from `returns`; anything else is an empty list. */
function spyDb(returns: Record<string, unknown> = {}) {
  const calls: { model: string; args: any }[] = [];
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => (args: any) => {
        calls.push({ model: `${name}.${op}`, args });
        const key = `${name}.${op}`;
        if (key in returns) return Promise.resolve(returns[key]);
        if (op.includes('Many') || op === 'groupBy') return Promise.resolve([]);
        if (op === 'count') return Promise.resolve(0);
        return Promise.resolve(null);
      },
    });
  const db: any = new Proxy({}, { get: (_t, name: string) => model(name) });
  return { db, calls };
}

const lead = (over: Record<string, unknown>) => ({
  id: 'l0', name: 'Someone', leadType: 'agency', onlineChannel: null, phone: null, mobile: null, email: null,
  ownerIds: [], reportStatus: null, status: 'active', interestedProjects: [], agencyId: null, agencyName: null,
  createdAt: new Date('2026-12-02T03:00:00.000Z'),
  ...over,
});

describe('New Lead Registered list: the agency that brought the customer', () => {
  it('uses the name stored at registration, and reads the agency itself only for a link with no name', async () => {
    const { db, calls } = spyDb({
      'customerLead.findMany': [
        lead({ id: 'l1', name: 'Mr. Lee', agencyId: 'ag1', agencyName: 'World Class Co.,Ltd.' }),
        lead({ id: 'l2', name: 'Ms. Kim', agencyId: 'ag2', agencyName: null }),
        lead({ id: 'l3', name: 'Mr. Blank', agencyId: 'ag3', agencyName: '   ' }),
      ],
      'agency.findMany': [{ id: 'ag2', name: 'Property 18 Co.,Ltd.' }, { id: 'ag3', name: 'LIV Real Estate Co.,Ltd.' }],
    });
    const rows: any[] = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02');
    expect(rows.map((r) => [r.id, r.agency])).toEqual([
      ['l1', 'World Class Co.,Ltd.'],
      ['l2', 'Property 18 Co.,Ltd.'],
      ['l3', 'LIV Real Estate Co.,Ltd.'],
    ]);
    // one read for the two link-only leads; the lead that already has its name is not looked up
    const asked = calls.filter((c) => c.model === 'agency.findMany');
    expect(asked).toHaveLength(1);
    expect([...asked[0].args.where.id.in].sort()).toEqual(['ag2', 'ag3']);
  });

  it('NEGATIVE - a walk-in has no agency, and no agency is read when every name is already there', async () => {
    const { db, calls } = spyDb({
      'customerLead.findMany': [
        lead({ id: 'w1', leadType: 'walk_in' }),
        lead({ id: 'l1', agencyId: 'ag1', agencyName: 'World Class Co.,Ltd.' }),
      ],
    });
    const rows: any[] = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02');
    expect(rows.find((r) => r.id === 'w1').agency).toBe('');
    expect(calls.some((c) => c.model === 'agency.findMany')).toBe(false);
  });

  it('NEGATIVE - a link to an agency that no longer exists is blank, not "undefined"', async () => {
    const { db } = spyDb({ 'customerLead.findMany': [lead({ id: 'l9', agencyId: 'gone', agencyName: null })] });
    const rows: any[] = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02');
    expect(rows[0].agency).toBe('');
  });
});

describe('New Lead Registered list: Photo Evidence', () => {
  it('each lead gets its own photo record ids, in the order the database returned them', async () => {
    const { db, calls } = spyDb({
      'customerLead.findMany': [lead({ id: 'l1' }), lead({ id: 'l2' }), lead({ id: 'l3' })],
      'customerRecord.findMany': [
        { id: 'p1', customerLeadId: 'l1' },
        { id: 'p2', customerLeadId: 'l2' },
        { id: 'p3', customerLeadId: 'l1' },
      ],
    });
    const rows: any[] = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02');
    expect(rows.map((r) => [r.id, r.photoIds])).toEqual([['l1', ['p1', 'p3']], ['l2', ['p2']], ['l3', []]]);

    const q = calls.find((c) => c.model === 'customerRecord.findMany')!.args;
    // only photos, only of the listed leads, oldest first
    expect(q.where).toEqual({ customerLeadId: { in: ['l1', 'l2', 'l3'] }, kind: 'photo' });
    expect(q.orderBy).toEqual({ createdAt: 'asc' });
    // ids only: the stored path and file name stay behind the access-checked photo route
    expect(q.select).toEqual({ id: true, customerLeadId: true });
  });

  it('NEGATIVE - no leads in the range means the photo table is not read at all', async () => {
    const { db, calls } = spyDb();
    const rows = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02');
    expect(rows).toEqual([]);
    expect(calls.some((c) => c.model === 'customerRecord.findMany')).toBe(false);
  });

  it('CONTROL - the fields the list already had are unchanged', async () => {
    const { db } = spyDb({
      'customerLead.findMany': [lead({ id: 'l1', name: 'Mr. Lee', phone: '0812345678', ownerIds: ['e1'], interestedProjects: ['A', 'B'] })],
      'employee.findMany': [{ id: 'e1', name: 'CHUTIMA SOMBOON', code: 'S1', position: 'sale', userId: 'u1', teamId: null }],
    });
    const [row]: any[] = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02');
    expect(row).toMatchObject({
      id: 'l1', name: 'Mr. Lee', type: 'Agency', phone: '0812345678', sales: 'CHUTIMA SOMBOON',
      interestedProject: 'A, B', registered: '2026-12-02T03:00:00.000Z',
    });
  });
});

describe('New Lead Registered list: what is known about each customer (2026-12-08)', () => {
  const manager = { id: 'u1', role: 'manager' } as never;

  it('every row carries its brief: nationality, contact, next step, pipeline, who assigned it, purpose', async () => {
    const { db } = spyDb({ 'customerLead.findMany': [lead({ id: 'l1', nationality: 'Russian', agencyId: 'ag1', agencyName: 'World Class' })] });
    const [row]: any[] = await new DashboardService(db).newLeadsList('2026-12-02', '2026-12-02', undefined, undefined, manager);
    expect(row.agencyId).toBe('ag1');
    expect(row.brief).toMatchObject({ nationality: 'Russian', contact: { contacted: false }, next: null, deal: null, assigned: { how: 'nobody' } });
  });

  it('NEGATIVE - a failed read is null, never "not contacted", and the list itself still opens', async () => {
    const { db } = spyDb({ 'customerLead.findMany': [lead({ id: 'l1' })] });
    const broken: any = new Proxy({}, {
      get: (_t, name: string) => (name === 'task' ? { findMany: () => Promise.reject(new Error('boom')) } : db[name]),
    });
    const rows: any[] = await new DashboardService(broken).newLeadsList('2026-12-02', '2026-12-02', undefined, undefined, manager);
    expect(rows).toHaveLength(1);
    expect(rows[0].brief).toBeNull();
  });
});

describe('the page shows both', () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const web = (...p: string[]) => strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8'));
  // the dialog has a file of its own since 2026-12-08
  const PAGE = web('components', 'dashboard', 'NewCustomersDialog.tsx');

  it('CONTROL - comments were stripped and real code survived', () => {
    expect(PAGE).toContain('export default function NewCustomersDialog');
    expect(PAGE).not.toContain('optional on purpose');
  });

  it('the Dashboard opens it with its own dates, team and seller', () => {
    expect(web('pages', 'DashboardPage.tsx')).toMatch(/<NewCustomersDialog [^>]*query=\{/);
  });

  it('an Agency column and a Photo column, in the header and in each row', () => {
    const head = PAGE.slice(PAGE.indexOf('<TableHead>'), PAGE.indexOf('</TableHead>'));
    const columns = [...head.matchAll(/<TableCell[^>]*>([^<]+)<\/TableCell>/g)].map((m) => m[1]);
    expect(columns).toEqual(['Customer', 'Type', 'Agency', 'Sales', 'Contacted', 'What was discussed', 'Next plan', 'Pipeline', 'Photo']);
    expect(PAGE).toContain('<AgencyName r={r} />');
    expect(PAGE).toContain("if (!r.agency) return <>—</>;");
    expect(PAGE).toMatch(/<LeadThumb recordId=\{r\.photoIds\[0\]\} more=\{r\.photoIds\.length - 1\}/);
    // the "nothing here" rows span every column
    const spans = [...PAGE.matchAll(/(?:colSpan|cols)=\{(\d+)\}/g)].map((m) => Number(m[1]));
    expect(spans).toHaveLength(3);
    expect(new Set(spans)).toEqual(new Set([columns.length]));
  });

  it('the thumbnail goes through the access-checked photo component, and only once it is on screen', () => {
    const at = PAGE.indexOf('function LeadThumb(');
    expect(at).toBeGreaterThan(-1);
    const thumb = PAGE.slice(at, PAGE.indexOf('\n}\n', at));
    expect(thumb).toContain('new IntersectionObserver(');
    expect(thumb).toContain('{seen && <AuthPhoto recordId={recordId}');
    // a click on the photo must not also open the row's Lead Details
    expect(thumb).toContain('e.stopPropagation(); onOpen();');
  });
});
