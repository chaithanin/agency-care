/**
 * FR25 — agency-related expenses.
 *
 * The claim already carried who, when, how much, a receipt (and a shared file box of up to twenty
 * more) and a decision. What it could not say was which agency the money was spent on, what it was
 * for, whose cost it is, in what currency, and who was supposed to decide it.
 *
 * The requirement leaves three things open — what Draft does to the existing flow, what counts as a
 * required attachment, and what "the agreed revision rule" is. Nobody has answered, so each
 * assumption is written at the top of `expenses.rules.ts` and pinned here. An answer then changes a
 * line and fails a named test, rather than quietly contradicting a design.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  EXPENSE_DECISION_ACTIONS, EXPENSE_STATUSES, canReviseDecided, decisionError, editError, isRevision,
  parseCurrency, receiptRequiredFor, submitError,
} from '../../src/expenses/expenses.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const SERVICE = SRC('expenses', 'expenses.service.ts');
const CONTROLLER = SRC('expenses', 'expenses.controller.ts');
const DTO = SRC('expenses', 'expenses.dto.ts');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
const MIGRATION = SRC('prisma', 'prisma.service.ts');
const PAGE = WEB('pages', 'ExpensePage.tsx');

const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

const OWNER = { role: 'sales', ownerEmployeeId: 'e-anna', userEmployeeId: 'e-anna' };

describe('the five things the claim could not say', () => {
  it('are columns on the record', () => {
    for (const f of ['agencyId', 'purpose', 'departmentId', 'currency', 'approverId']) {
      expect(SCHEMA).toContain(f);
    }
  });

  it('with no foreign key, so a removed agency cannot take a financial record with it', () => {
    const model = SCHEMA.slice(SCHEMA.indexOf('model ExpenseReport'), SCHEMA.indexOf('model ExpenseDecision'));
    expect(model).toContain('agencyId     String?   @map("agency_id")');
    expect(model).not.toMatch(/agency\s+Agency\s+@relation/);
  });

  it('and are indexed, because the point of them is filtering a report by agency', () => {
    for (const idx of ['@@index([agencyId])', '@@index([departmentId])', '@@index([approverId])']) {
      expect(SCHEMA).toContain(idx);
    }
  });

  it('the list filters on all three and resolves their names', () => {
    expect(CONTROLLER).toContain("@Query('agencyId')");
    expect(SERVICE).toContain('agencyName:');
    expect(SERVICE).toContain('departmentName:');
    expect(SERVICE).toContain('approverName:');
  });

  it('a name that no longer exists comes back null, not blank', () => {
    expect(SERVICE).toContain('aMap.get(r.agencyId) ?? null');
    expect(PAGE).toContain('agencyName ?? ');
  });

  it('currency defaults to THB, so existing baht rows stay truthful', () => {
    expect(parseCurrency(undefined)).toEqual({ value: 'THB' });
    expect(parseCurrency('')).toEqual({ value: 'THB' });
    expect(parseCurrency('usd')).toEqual({ value: 'USD' });
    expect(parseCurrency('dollars').error).toBeTruthy();
    expect(MIGRATION).toContain(`"currency" TEXT NOT NULL DEFAULT 'THB'`);
  });

  it('and ฿ is printed only for baht', () => {
    expect(SERVICE).toContain("c === 'THB' ? `฿${n}` : `${n} ${c}`");
  });
});

describe('assumption 1 — draft is new, pending still means submitted', () => {
  it('draft joins the statuses; pending keeps its meaning', () => {
    expect(EXPENSE_STATUSES).toEqual(['draft', 'pending', 'approved', 'rejected']);
  });

  it('a claim raised without asking for a draft still goes straight to an approver', () => {
    // changing this would silently stop every expense staff file today from reaching anybody
    expect(stripCommentLines(SERVICE)).toContain("status: draft ? 'draft' : 'pending'");
    expect(stripCommentLines(SERVICE)).toContain('const draft = dto.draft === true');
  });

  it('a draft notifies nobody', () => {
    const i = SERVICE.indexOf('if (draft) return expense;');
    expect(i).toBeGreaterThan(-1);
    expect(SERVICE.indexOf('notifySubmitted', i)).toBeGreaterThan(i);
  });

  it('existing rows are backfilled as submitted, so the history is not a lie', () => {
    expect(MIGRATION).toContain(`UPDATE "expense_reports" SET "submitted_at" = "created_at" WHERE "submitted_at" IS NULL AND "status" <> 'draft'`);
  });

  it('the status still cannot be set through the request', () => {
    expect(DTO).toContain('`status` is deliberately absent');
    expect(DTO).not.toMatch(/^\s*@IsOptional\(\)[^\n]*status\?/m);
  });
});

describe('assumption 2 — evidence is required to submit, not to save', () => {
  it('a draft with nothing attached cannot be submitted', () => {
    expect(submitError({ ...OWNER, status: 'draft', attachments: 0, category: 'other' }))
      .toMatch(/Attach the receipt/);
  });

  it('one attachment is enough, from the receipt field or the file box', () => {
    expect(submitError({ ...OWNER, status: 'draft', attachments: 1, category: 'other' })).toBeNull();
    expect(SERVICE).toContain("entity: 'expense', entityId: expenseId");
    expect(SERVICE).toContain('(receiptUrl ? 1 : 0)');
  });

  it('and the categories that may skip it are configurable without a release', () => {
    expect(receiptRequiredFor('fuel', {})).toBe(true);
    expect(receiptRequiredFor('fuel', { EXPENSE_RECEIPT_OPTIONAL_CATEGORIES: 'fuel, food' })).toBe(false);
    expect(receiptRequiredFor('other', { EXPENSE_RECEIPT_OPTIONAL_CATEGORIES: 'fuel, food' })).toBe(true);
    expect(submitError({
      ...OWNER, status: 'draft', attachments: 0, category: 'fuel',
      env: { EXPENSE_RECEIPT_OPTIONAL_CATEGORIES: 'fuel' },
    })).toBeNull();
  });

  it('saving a draft is never refused for a missing receipt', () => {
    // the figure usually exists before the photo does; refusing the save sends people back to paper
    expect(editError('sales', 'e-anna', 'e-anna', 'draft')).toBeNull();
  });

  it('submitting twice is refused, and so is submitting a decided claim', () => {
    expect(submitError({ ...OWNER, status: 'pending', attachments: 1 })).toMatch(/already been submitted/);
    expect(submitError({ ...OWNER, status: 'approved', attachments: 1 })).toMatch(/already approved/);
  });

  it('and only the owner or a manager may submit', () => {
    expect(submitError({ role: 'sales', ownerEmployeeId: 'e-bob', userEmployeeId: 'e-anna', status: 'draft', attachments: 1 }))
      .toMatch(/only submit your own/);
    expect(submitError({ role: 'manager', ownerEmployeeId: 'e-bob', userEmployeeId: 'e-anna', status: 'draft', attachments: 1 }))
      .toBeNull();
  });
});

describe('assumption 3 — a decided claim is locked, and a revision is recorded', () => {
  it('nobody but an admin or super admin may change a decided claim', () => {
    expect(canReviseDecided('admin')).toBe(true);
    expect(canReviseDecided('super_admin')).toBe(true);
    for (const r of ['manager', 'closer', 'sales']) expect(canReviseDecided(r)).toBe(false);
    expect(editError('manager', 'e-anna', 'e-mgr', 'approved')).toMatch(/can no longer be changed/);
    expect(editError('admin', 'e-anna', 'e-admin', 'approved')).toBeNull();
  });

  it('a draft or a pending claim stays editable by its owner', () => {
    expect(editError('sales', 'e-anna', 'e-anna', 'draft')).toBeNull();
    expect(editError('sales', 'e-anna', 'e-anna', 'pending')).toBeNull();
    expect(editError('sales', 'e-bob', 'e-anna', 'pending')).toMatch(/only change your own/);
  });

  it('an edit after a decision is a revision', () => {
    expect(isRevision('approved')).toBe(true);
    expect(isRevision('rejected')).toBe(true);
    expect(isRevision('pending')).toBe(false);
    expect(isRevision('draft')).toBe(false);
  });

  it('and it is written to the history with the amount as it then stood', () => {
    expect(SERVICE).toContain("'revise'");
    expect(SERVICE).toContain('Changed after being ${before.status}');
    expect(SCHEMA).toContain('amountAt    Decimal?      @map("amount_at")');
  });
});

describe('the approval history survives edits', () => {
  it('it is its own table, not fields that the next decision overwrites', () => {
    expect(SCHEMA).toContain('model ExpenseDecision');
    expect(MIGRATION).toContain('CREATE TABLE IF NOT EXISTS "expense_decisions"');
  });

  it('with one row per submit, decision and revision', () => {
    expect(EXPENSE_DECISION_ACTIONS).toEqual(['submit', 'approve', 'reject', 'revise']);
    for (const call of ["'submit'", "'revise'"]) expect(SERVICE).toContain(`logDecision(`);
    expect(SERVICE).toContain('await this.logDecision(id, action, actor.userId');
  });

  it('and a logging failure never costs the decision it describes', () => {
    expect(SERVICE).toContain('await this.db.expenseDecision?.create(');
    expect(SERVICE).toContain('.catch(() => undefined)');
  });

  it('readable by the owner or a manager, nobody else', () => {
    expect(SERVICE).toContain("if (!isExpenseManager(actor.role) && !mine) throw new ForbiddenException('Not your expense')");
    expect(CONTROLLER).toContain("@Get(':id/history')");
  });
});

describe('approver permissions', () => {
  it('a named approver is the one who decides', () => {
    expect(decisionError('manager', 'pending', 'approve', { approverId: 'u-boss', userId: 'u-mgr' }))
      .toMatch(/assigned to another approver/);
    expect(decisionError('manager', 'pending', 'approve', { approverId: 'u-mgr', userId: 'u-mgr' }))
      .toBeNull();
  });

  it('an admin may still step in, because somebody has to when they are away', () => {
    expect(decisionError('admin', 'pending', 'approve', { approverId: 'u-boss', userId: 'u-admin' }))
      .toBeNull();
  });

  it('with nobody named, any manager decides — exactly as before', () => {
    expect(decisionError('manager', 'pending', 'approve', { approverId: null, userId: 'u-mgr' })).toBeNull();
    expect(decisionError('sales', 'pending', 'approve')).toMatch(/Only a manager/);
  });

  it('a draft cannot be approved before it is submitted', () => {
    expect(decisionError('manager', 'draft', 'approve')).toMatch(/still a draft/);
  });

  it('and the named approver is the one told, not every manager', () => {
    // 2026-12-01: through the rank rule - the named approver while they may decide it, else the
    // top tier minus the claimant (test/expenses/approver-rank.spec.ts drives it)
    expect(SERVICE).toContain('claimApprovers(expense, { pool, parties, senderId: actorUserId })');
  });

  it('the role comes from the permanent role, never the role switcher', () => {
    // this read `activeRole ?? role`, so who could approve depended on a dropdown in the profile menu
    expect(CONTROLLER).toContain('role: req.user.role ?? ');
    // `activeRole` may still be named in the request's TYPE — the request does carry it. What it
    // must not do is decide anything, so the check is on the actor, not on the whole file.
    const actor = CONTROLLER.slice(CONTROLLER.indexOf('const actorOf'), CONTROLLER.indexOf('@Controller'));
    expect(actor).not.toContain('activeRole ??');
    expect(PAGE).not.toContain('activeRole ?? user?.role');
  });
});

describe('the page', () => {
  it('offers the five new fields', () => {
    for (const f of ['agencyId', 'purpose', 'departmentId', 'currency', 'approverId']) {
      expect(PAGE).toContain(f);
    }
  });

  it('uses the pickers that already exist rather than new endpoints', () => {
    expect(PAGE).toContain('/agencies/options');
    expect(PAGE).toContain('/users/options');
  });

  it('has Save as draft beside Submit, and a Submit action on a draft row', () => {
    expect(PAGE).toContain('Save as draft');
    expect(PAGE).toContain('/submit');
  });

  it('and shows the approval history', () => {
    expect(PAGE).toContain('/history');
  });
});
