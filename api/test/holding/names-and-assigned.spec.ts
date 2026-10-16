/**
 * The two gaps the holding module shipped with, closed (phase 5b).
 *
 * Both were written down as unfinished rather than hidden, which was right - and both were the kind
 * of gap that quietly costs more the longer it stands:
 *
 *   1. The Seller, Closer, Manager and Agency columns showed an internal id. Visible as unfinished,
 *      so nobody was misled, but unusable: a league table keyed on cuids cannot be read out loud.
 *   2. `holding_assigned` was in the notification registry with NOTHING sending it. That is worse
 *      than having no switch at all - somebody turns it off, believes they changed something, and
 *      the next person to look cannot tell a silent feature from a broken one.
 *
 * What is pinned here is the behaviour that makes each fix safe to keep: the name never REPLACES
 * the id, a missing name falls back rather than blanking, and the person who typed the holding in
 * is not notified about their own click.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const SERVICE = SRC('holding', 'holding.service.ts');
const REGISTRY = SRC('notification-gate', 'registry.ts');
const RULES = SRC('holding', 'reports.rules.ts');
const MODULE = SRC('holding', 'holding.module.ts');

const PAGE = WEB('pages', 'HoldingUnitsPage.tsx');
const REPORTS = WEB('components', 'HoldingReports.tsx');
const API = WEB('api', 'holdings.ts');

const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

describe('names travel with the row', () => {
  const body = stripCommentLines(SERVICE);

  it('the four names are resolved on the server, not in the browser', () => {
    for (const f of ['sellerName', 'closerName', 'managerName', 'agencyName']) {
      expect(body).toContain(`${f}:`);
      expect(API).toContain(`${f}: string | null`);
    }
  });

  it('in two queries however many rows there are', () => {
    // one employee query and one agency query, built from de-duplicated ids
    expect(body).toContain('new Set(rows.flatMap(');
    expect(body).toMatch(/employee\.findMany\(\{ where: \{ id: \{ in: employeeIds \} \}/);
    expect(body).toMatch(/agency\.findMany\(\{ where: \{ id: \{ in: agencyIds \} \}/);
    // and never one query per row
    expect(body).not.toMatch(/for \([^)]*\) \{[^}]*findUnique/);
  });

  it('beside the ids, never instead of them', () => {
    // `named` spreads the row first, so every id the list already returned is still there
    expect(body).toMatch(/return \{\s*\.\.\.row,\s*sellerName/);
    expect(body).not.toContain('delete row.sellerId');
  });

  it('the list resolves names only for the rows that survived the filters', () => {
    const i = body.indexOf('expiringInDays');
    const j = body.indexOf('await this.nameMaps(shaped)');
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
  });

  it('a name the server could not find comes back null, and the page shows the id', () => {
    expect(body).toContain("maps[kind].get(v) ?? null");
    for (const pair of ['r.sellerName ?? r.sellerId', 'r.closerName ?? r.closerId',
      'r.managerName ?? r.managerId', 'r.agencyName ?? r.agencyId']) {
      expect(PAGE).toContain(pair);
    }
  });

  it('the CSV export carries the names too, so an export is not a column of cuids', () => {
    expect(PAGE).toContain("r.sellerName ?? r.sellerId ?? ''");
    expect(PAGE).toContain("r.agencyName ?? r.agencyId ?? ''");
  });

  it('the record dialog names the three people as well as the agency', () => {
    for (const label of ["['Seller',", "['Closer',", "['Manager',", "['Agency',"]) {
      expect(PAGE).toContain(label);
    }
  });
});

describe('the reports read as names while still keyed on ids', () => {
  const body = stripCommentLines(SERVICE);

  it('the aggregation itself stays keyed on the id', () => {
    // two sellers can share a first name, and the id is what joins a report row back to the list
    expect(RULES).toContain('employeeId: string');
    expect(stripCommentLines(RULES)).not.toContain('name:');
  });

  it('the name is added after the arithmetic, in the service', () => {
    expect(body).toMatch(/sellerPerformance\([^)]*\)\.map\(\(r\) => \(\{ \.\.\.r, name: label\('employee', r\.employeeId\) \}\)\)/);
    expect(body).toMatch(/closerPerformance\([^)]*\)\.map\(\(r\) => \(\{ \.\.\.r, name: label\('employee', r\.employeeId\) \}\)\)/);
    expect(body).toMatch(/agencyReport\([^)]*\)\.map\(\(r\) => \(\{ \.\.\.r, name: label\('agency', r\.agencyId\) \}\)\)/);
  });

  it('and `name` is the id when there is no name, never blank', () => {
    // an empty first column would hide a figure instead of explaining it
    expect(body).toContain("maps[kind].get(id) ?? id");
  });

  it('the overview relabels only the groups that are a person or an agency', () => {
    expect(body).toContain("const person = by === 'seller' || by === 'closer'");
    expect(body).toContain("by === 'agency'");
  });

  it('the three person-or-agency reports show that column', () => {
    for (const col of ["['name', 'Seller', 'text']", "['name', 'Closer', 'text']", "['name', 'Agency', 'text']"]) {
      expect(REPORTS).toContain(col);
    }
    expect(REPORTS).not.toContain("['employeeId', 'Seller', 'text']");
    expect(REPORTS).not.toContain("['agencyId', 'Agency', 'text']");
  });
});

describe('holding_assigned finally has an emitter', () => {
  const body = stripCommentLines(SERVICE);

  it('every holding key in the registry is sent by something', () => {
    // the durable version of this check: find the keys, then find an emitter for each
    const keys = [...REGISTRY.matchAll(/key: '(holding_[a-z_]+)'/g)].map((m) => m[1]);
    expect(keys).toHaveLength(11); // ten that already sent, plus holding_assigned
    expect(keys).toContain('holding_assigned');
    const senders = [
      SRC('holding', 'holding.service.ts'),
      SRC('holding', 'holding.reminders.ts'),
      SRC('holding', 'refund.service.ts'),
    ].join('\n');
    for (const k of keys) expect(senders).toContain(`'${k}'`);
  });

  it('it is sent when the holding is created', () => {
    expect(body).toContain('await this.notifyAssigned(actor, created)');
    expect(body).toContain("this.outbox.emit('holding_assigned'");
  });

  it('to the seller and the Closer', () => {
    expect(body).toContain('userIdsForEmployees([h.sellerId, h.closerId])');
  });

  it('but never to whoever typed it in', () => {
    // a notification about your own click is noise, and noise is what teaches people to ignore
    expect(body).toContain('filter((userId) => userId !== actor.userId)');
  });

  it('and cannot be sent twice for the same holding', () => {
    expect(body).toContain('refId: `holding-assigned:${h.id}`');
  });

  it('a failure to notify never fails the create', () => {
    expect(body).toContain('this.notifyAssigned(actor, created).catch(() => {})');
  });

  it('the message says the deadline using the same helper as the list', () => {
    expect(body).toContain('lastDayOf(h.startDate, h.holdDays)');
  });

  it('the service can reach the outbox, and the module provides it', () => {
    expect(body).toContain('private outbox: OutboxService');
    expect(MODULE).toContain('NotificationOutboxModule');
  });
});
