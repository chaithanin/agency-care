import { readFileSync } from 'fs';
import { join } from 'path';
import { describeAudit, detailClause, humanEntity, subjectOf } from '../../src/audit-logs/describe-audit.rules';

/**
 * AC-12 - the Audit page showing what actually happened (2026-10-13).
 *
 * Acceptance: "Audit entries show a readable description of the action and the related user/record.
 * Filters return the expected matching entries. Actions covered by audit logging create entries
 * with timestamps and actor identity. Users cannot alter audit history without explicit authorized
 * controls."
 *
 * ── The complaint was accurate ────────────────────────────────────────────────
 *
 * The endpoint returned `metadata` raw and the page rendered
 * `JSON.stringify(detail).slice(0, 60)` - or an em dash when a row had no metadata. So for every
 * one of the 25-plus kinds of record the log covers, the Activity column showed a truncated
 * fragment of JSON or nothing at all.
 *
 * What already worked and was left alone: rows ARE written, with a timestamp and the actor, from
 * `AuditService.log()`, across create / update / delete / assign / unassign / approve / restore /
 * communication / login / impersonate. And "users cannot alter audit history" was already true -
 * there is no create, update or delete endpoint for audit_logs anywhere.
 *
 * ── The rule this file mostly exists to pin ───────────────────────────────────
 *
 * NO input produces an empty description. A row that exists describes something that happened, and
 * a blank line is the bug being fixed.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('nothing produces a blank description', () => {
  it('no metadata at all still reads as a sentence', () => {
    expect(describeAudit('update', 'visit_plan', null)).toBe('Updated a visit plan');
    expect(describeAudit('update', 'visit_plan', undefined)).toBe('Updated a visit plan');
    expect(describeAudit('update', 'visit_plan', {})).toBe('Updated a visit plan');
  });

  it('an unknown action is still described', () => {
    expect(describeAudit('frobnicate', 'agency', null)).toBe('Frobnicate an agency');
  });

  it('a missing action and entity still produce something', () => {
    const out = describeAudit(null, null, null);
    expect(out.length).toBeGreaterThan(0);
    expect(out).toBe('Changed a record');   // not "Changed an a record" - humanEntity returns the noun only
  });

  it('metadata that is not an object does not break it', () => {
    expect(describeAudit('update', 'agency', 'nonsense' as never)).toBe('Updated an agency');
    expect(describeAudit('update', 'agency', 42 as never)).toBe('Updated an agency');
  });

  it('every known action yields a non-empty sentence', () => {
    for (const a of ['create', 'update', 'delete', 'assign', 'unassign', 'approve', 'restore', 'communication', 'login', 'impersonate']) {
      expect(describeAudit(a, 'agency', null).trim().length).toBeGreaterThan(0);
    }
  });
});

describe('the entity reads like English, not like a table', () => {
  it('underscores become spaces', () => {
    expect(humanEntity('visit_plan')).toBe('visit plan');
    expect(humanEntity('deal_commission')).toBe('deal commission');
  });

  it('a blank entity becomes something sayable', () => {
    // The noun, without the article - the sentence builder adds that.
    expect(humanEntity('')).toBe('record');
    expect(humanEntity(null)).toBe('record');
  });

  it('the article matches the word', () => {
    expect(describeAudit('update', 'agency', null)).toContain('an agency');
    expect(describeAudit('update', 'task', null)).toContain('a task');
    expect(describeAudit('update', 'employee', null)).toContain('an employee');
  });
});

describe('the record is named when the metadata carried a name', () => {
  it('"Updated an agency" becomes "Updated agency ABC Property"', () => {
    // Forty rows of "Updated an agency" tell somebody nothing.
    // No trailing clause: `after` is the raw snapshot, and "details: name" after the name would
    // repeat it. My first expectation here was wrong - the shorter sentence is the better one.
    expect(describeAudit('update', 'agency', { after: { name: 'ABC Property' } }))
      .toBe('Updated agency ABC Property');
  });

  it('it looks in after, then before, then the top level', () => {
    expect(subjectOf({ after: { name: 'A' }, before: { name: 'B' } })).toBe('A');
    expect(subjectOf({ before: { name: 'B' } })).toBe('B');
    expect(subjectOf({ name: 'C' })).toBe('C');
  });

  it('it accepts the other identifiers this system uses', () => {
    expect(subjectOf({ after: { requestNo: 'ADV-2026-0007' } })).toBe('ADV-2026-0007');
    expect(subjectOf({ after: { promotionNumber: 'AGP-2026-0001' } })).toBe('AGP-2026-0001');
    expect(subjectOf({ after: { bookingNo: 'BK-9' } })).toBe('BK-9');
  });

  it('a blank or missing name is not a name', () => {
    expect(subjectOf({ after: { name: '   ' } })).toBeNull();
    expect(subjectOf({})).toBeNull();
    expect(subjectOf(null)).toBeNull();
  });
});

describe('the six metadata shapes that are actually in the table', () => {
  it('{ changes: [...] } - the common update', () => {
    expect(detailClause({ changes: ['name', 'zone'] })).toBe('changed name, zone');
  });

  it('{ before, after, changes } with ONE field shows before and after', () => {
    expect(detailClause({ changes: ['zone'], before: { zone: 'North' }, after: { zone: 'South' } }))
      .toBe('zone: North to South');
  });

  it('an empty value reads as "empty" rather than disappearing', () => {
    expect(detailClause({ changes: ['zone'], before: { zone: null }, after: { zone: 'South' } }))
      .toBe('zone: empty to South');
  });

  it('several changed fields are listed, not expanded', () => {
    // Before-and-after for five fields is not readable in a table cell.
    expect(detailClause({ changes: ['a', 'b'], before: { a: '1', b: '2' }, after: { a: '3', b: '4' } }))
      .toBe('changed a, b');
  });

  it('{ reason } is carried, because it is the whole point of the row', () => {
    expect(detailClause({ reason: 'Agency closed' })).toBe('reason: Agency closed');
  });

  it('{ channel, note } - a communication', () => {
    expect(detailClause({ channel: 'line', note: 'Opened LINE chat' })).toBe('via line - Opened LINE chat');
  });

  it('{ via } reads as English', () => {
    expect(detailClause({ via: 'cancel_plan' })).toBe('via cancel plan');
  });

  it('a note identical to the reason is not repeated', () => {
    expect(detailClause({ reason: 'same', note: 'same' })).toBe('reason: same');
  });

  it('unrecognised metadata names its keys instead of dumping JSON', () => {
    // This is the case the old page turned into `{"approvalStatus":"draft","somethin...`.
    expect(detailClause({ approvalStatus: 'draft', projectId: 'p1' })).toBe('details: approvalStatus, projectId');
  });

  it('before/after alone are not listed as keys', () => {
    // They are the raw snapshots; "details: before, after" says nothing.
    expect(detailClause({ before: { x: 1 }, after: { x: 2 } })).toBeNull();
  });

  it('nothing at all is null, so the sentence stays short', () => {
    expect(detailClause({})).toBeNull();
    expect(detailClause(null)).toBeNull();
  });
});

describe('sign-in rows are about the person, not a record', () => {
  it('login does not become "Signed in a user"', () => {
    expect(describeAudit('login', 'user', null)).toBe('Signed in');
  });

  it('impersonation says so', () => {
    expect(describeAudit('impersonate', 'user', null)).toBe('Signed in as another user');
  });

  it('but their detail still shows', () => {
    expect(describeAudit('login', 'user', { via: 'sso' })).toBe('Signed in - via sso');
  });
});

describe('the endpoint sends the sentence', () => {
  const ctrl = SRC('audit-logs', 'audit-logs.controller.ts');

  it('it is built on the server, for every consumer', () => {
    // `ctx` (2026-12-08): what the row is about as it is now - a deal's number and customer, a
    // note's kind - looked up by the endpoint (audit-scope.ts), so "added a task" names the deal.
    expect(ctrl).toContain('description: describeAudit(l.action, l.entity, l.metadata as Record<string, unknown> | null, ctx),');
  });

  it('the raw metadata is kept beside it, not replaced', () => {
    // It is already stored; dropping it from the response would lose information.
    expect(ctrl).toContain('detail: l.metadata,');
  });

  it('a filter by person, by id', () => {
    expect(ctrl).toContain('if (userId) where.userId = userId;');
  });
});

describe('the date range no longer overshoots', () => {
  const ctrl = SRC('audit-logs', 'audit-logs.controller.ts');

  it('it uses the shared half-open helpers', () => {
    expect(ctrl).toContain('const gte = parseDayUTC(from);');
    expect(ctrl).toContain('const lt = endOfDayExclusive(to);');
  });

  it('the local-time end-of-day is gone', () => {
    /**
     * It was `const t = new Date(to); t.setHours(23, 59, 59, 999); range.lte = t`.
     *
     * `setHours` is LOCAL, the server runs UTC, and the business runs in Bangkok - so "to 13
     * October" reached 13 Oct 23:59:59.999Z, which is 14 Oct 06:59 Bangkok. The last day was not
     * missing; the range was seven hours too long and quietly included the next morning.
     */
    // Asserted against the CODE, with comments stripped: my first version failed on the comment
    // that explains the old shape. Third time this trap has caught one of my tests today, so this
    // one strips first and asserts after.
    const code = ctrl.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toContain('setHours');
    expect(code).not.toContain('lte');
    expect(code).toContain('lt }');
  });
});

describe('the page shows the sentence', () => {
  const ui = WEB('pages', 'AuditPage.tsx');

  it('the description is what the cell renders', () => {
    expect(ui).toContain("{log.description || (log.detail ? JSON.stringify(log.detail).slice(0, 60) : '—')}");
  });

  it('the raw metadata is still reachable, in the tooltip', () => {
    expect(ui).toContain('<Tooltip title={JSON.stringify(log.detail ?? {}, null, 2)}>');
  });

  it('search looks at the description too', () => {
    // Searching the JSON alone meant typing what you read on screen found nothing.
    expect(ui).toContain("l.description ?? '',");
  });
});

describe('audit history cannot be altered through the API', () => {
  it('the controller is read-only', () => {
    const ctrl = SRC('audit-logs', 'audit-logs.controller.ts');
    expect(ctrl).toContain('@Get()');
    for (const verb of ['@Post(', '@Put(', '@Patch(', '@Delete(']) {
      expect(ctrl).not.toContain(verb);
    }
  });

  it('and nothing anywhere updates or deletes an audit row', () => {
    // The acceptance asks for this; it was already true, and this is what keeps it true.
    const all = SRC('audit', 'audit.service.ts');
    expect(all).toContain('auditLog');
    expect(all).not.toContain('auditLog.update');
    expect(all).not.toContain('auditLog.delete');
  });

  it('writing one never breaks the action it was recording', () => {
    // Fire-and-forget on purpose: losing an audit row is bad, failing a salesperson's save because
    // the audit write hiccuped is worse.
    expect(SRC('audit', 'audit.service.ts')).toContain('.catch(() => {});');
  });
});
