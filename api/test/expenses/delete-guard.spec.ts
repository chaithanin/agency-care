import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExpensesService } from '../../src/expenses/expenses.service';
import { editError } from '../../src/expenses/expenses.rules';

/**
 * Deleting an expense was the one route in this feature with no rules at all.
 *
 * `DELETE /expenses/:id` called `prisma.expenseReport.delete` straight from the controller — no
 * actor, no ownership check, no status check — on a controller whose only guard is `JwtAuthGuard`.
 * Beside it, `update` has always refused to let a seller touch their own claim once it was decided.
 * So the weaker of two rules decided the stronger question: you could not CHANGE an approved claim,
 * and could DESTROY it, along with its approval history (`ExpenseDecision` cascades).
 *
 * The two things worth testing here are the two that bite:
 *   - someone else's claim cannot be deleted by a seller, and
 *   - a DECIDED claim cannot be deleted by anyone, because there is nothing left to write the
 *     revision on.
 *
 * Both are checked against the shared `editError`, so this also pins that `remove` and `update`
 * answer "who may touch this" with the same function rather than two drifting copies.
 */

const SRC = join(__dirname, '..', '..', 'src', 'expenses');

type Row = { id: string; employeeId: string | null; status: string };

function svcWith(row: Row | null) {
  const del = jest.fn().mockResolvedValue(row);
  const db = {
    expenseReport: {
      findUnique: jest.fn().mockResolvedValue(row),
      delete: del,
    },
  };
  const svc = new ExpensesService(db as never, { emit: jest.fn() } as never);
  return { svc, del, db };
}

const seller = { userId: 'u1', employeeId: 'e1', role: 'sales' };
const otherSeller = { userId: 'u2', employeeId: 'e2', role: 'sales' };
const manager = { userId: 'u3', employeeId: 'e3', role: 'manager' };
const admin = { userId: 'u4', employeeId: 'e4', role: 'admin' };

describe('deleting an expense', () => {
  it('a seller may delete their OWN draft', async () => {
    const { svc, del } = svcWith({ id: 'x', employeeId: 'e1', status: 'draft' });
    await expect(svc.remove(seller as never, 'x')).resolves.toBeDefined();
    expect(del).toHaveBeenCalledWith({ where: { id: 'x' } });
  });

  it('A SELLER CANNOT DELETE SOMEBODY ELSE’S', async () => {
    const { svc, del } = svcWith({ id: 'x', employeeId: 'e1', status: 'draft' });
    await expect(svc.remove(otherSeller as never, 'x')).rejects.toThrow(ForbiddenException);
    expect(del).not.toHaveBeenCalled();
  });

  /*
    Which rule refuses which case matters, and break-testing showed my first names overstated it.
    Removing the decided-status rule left these two still passing, because `editError` refuses them
    anyway: neither a seller nor a manager is in EXPENSE_REVISION_ROLES, so for them "approved"
    is already out of reach. They are worth keeping as the behaviour users will meet — but named
    for the rule that actually does the work.
  */
  it('its owner cannot delete it once approved (the shared edit rule refuses that)', async () => {
    const { svc, del } = svcWith({ id: 'x', employeeId: 'e1', status: 'approved' });
    await expect(svc.remove(seller as never, 'x')).rejects.toThrow(ForbiddenException);
    expect(del).not.toHaveBeenCalled();
    expect(editError('sales', 'e1', 'e1', 'approved')).not.toBeNull();  // which rule it was
  });

  it('nor can a manager, once it is rejected (same rule)', async () => {
    const { svc, del } = svcWith({ id: 'x', employeeId: 'e1', status: 'rejected' });
    await expect(svc.remove(manager as never, 'x')).rejects.toThrow(ForbiddenException);
    expect(del).not.toHaveBeenCalled();
    expect(editError('manager', 'e1', 'e3', 'rejected')).not.toBeNull();
  });

  it('AND NOT AN ADMIN EITHER — the one case the new rule exists for', async () => {
    /*
      This is the test that holds the decided-status rule up. `editError` LETS an admin change a
      decided claim — `update` turns that into a logged revision so an approved amount cannot move
      without a trace. A delete has no row left to write the trace on, so it is refused.

      Break-tested: with the status check removed from `remove`, this is the only one of the three
      that fails. The other two pass either way, which is why they are named for the other rule.
    */
    const { svc, del } = svcWith({ id: 'x', employeeId: 'e1', status: 'approved' });
    await expect(svc.remove(admin as never, 'x')).rejects.toThrow(ForbiddenException);
    expect(del).not.toHaveBeenCalled();
    // CONTROL — the ownership rule would have let the admin through, so the refusal above is the
    // status rule doing it and not a false pass from the wrong guard.
    expect(editError('admin', 'e1', 'e4', 'approved')).toBeNull();
  });

  it('a manager may delete a seller’s claim while it is still open', async () => {
    const { svc, del } = svcWith({ id: 'x', employeeId: 'e1', status: 'submitted' });
    await expect(svc.remove(manager as never, 'x')).resolves.toBeDefined();
    expect(del).toHaveBeenCalled();
  });

  it('an id that does not exist is a 404, not a silent success', async () => {
    const { svc, del } = svcWith(null);
    await expect(svc.remove(admin as never, 'nope')).rejects.toThrow(NotFoundException);
    expect(del).not.toHaveBeenCalled();
  });
});

describe('the controller no longer reaches past the service', () => {
  const controller = readFileSync(join(SRC, 'expenses.controller.ts'), 'utf8');
  const code = controller.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  it('the delete goes through the service', () => {
    // Not a regex over the parameter list: the decorators contain their own brackets, so `[^)]*`
    // stops inside `@Param('id')` and the guard fails on a handler that is perfectly correct.
    expect(code).toContain('return this.svc.remove(actorOf(req), id)');
    expect(code).not.toContain('expenseReport.delete');
  });

  it('and the controller holds no database handle at all', () => {
    // It had one for exactly one reason: this delete. A controller with a Prisma client is how the
    // next raw query gets written where no rule can see it.
    expect(code).not.toContain('PrismaService');
    expect(code).not.toContain('this.db');
  });

  it('CONTROL — the scan is reading the real file', () => {
    expect(code).toContain("@Controller('expenses')");
    expect(code).toContain('ExpensesService');
  });
});
