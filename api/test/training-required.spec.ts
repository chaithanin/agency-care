import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CONTENT_OWNER_POSITIONS, CONTENT_OWNER_ROLES, TRAINED_AND_OWNER_OVERLAP, TRAINED_POSITIONS,
  canOwnContent, mustBeTrained,
} from '../src/training-test/training.rules';

/**
 * Who must be trained, and who owns the material (owner, 2026-10-07).
 *
 * Asked as question A8 and answered plainly: "sale closer ต้องอบรม / ใครดูแลเนื้อหา สูงกว่า 2
 * ตำแหน่งนี้" — Sales and Closer must take the training; the content belongs to whoever is above
 * those two.
 *
 * "Above those two" is read as a UNION of role and position on purpose. This app keeps rank in two
 * places that disagree: `User.role` is the permission level and `Employee.position` is the job. A
 * department head can hold role `sales` — the role-vs-activeRole trap this codebase has hit before
 * — so checking only the role locks a real manager out of their own material, and checking only the
 * position locks out an admin who has no employee record at all.
 *
 * Before this, every guard was `['super_admin','admin','manager'].includes(role)`: position was not
 * consulted anywhere, and there was no notion of who was REQUIRED to be trained — only assignments
 * a manager had remembered to create, which is precisely what cannot find the people nobody
 * remembered.
 */

const SERVICE = readFileSync(join(__dirname, '..', 'src', 'training-test', 'training-test.service.ts'), 'utf8');

describe('who must be trained', () => {
  it('Sales, Closer and Online Sale, exactly as the owner said', () => {
    // Sales and Closer: the owner, 2026-10-07. Online Sale: the owner, 2026-10-27, asked directly
    // when the position was added — this test refused it the first time precisely because it had
    // not been asked, which is what the "exactly as the owner said" in its old name was for.
    expect([...TRAINED_POSITIONS]).toEqual(['sales', 'closer', 'online_sale']);
    expect(mustBeTrained('sales')).toBe(true);
    expect(mustBeTrained('closer')).toBe(true);
    expect(mustBeTrained('online_sale')).toBe(true);
  });

  it('nobody else is dragged in', () => {
    for (const p of ['agency_support', 'agency_support_manager', 'businessman']) {
      expect(mustBeTrained(p)).toBe(false);
    }
  });

  it('a missing position is not a trained position', () => {
    // `position` is a required enum in the schema, but a half-built employee row must not silently
    // become someone who owes every course.
    for (const p of [null, undefined, '']) expect(mustBeTrained(p)).toBe(false);
  });
});

describe('who owns the content', () => {
  it('the management positions above Sales and Closer', () => {
    for (const position of CONTENT_OWNER_POSITIONS) {
      expect(canOwnContent({ role: 'sales', position })).toBe(true);
    }
  });

  it('and the management roles, even with no employee record', () => {
    for (const role of CONTENT_OWNER_ROLES) {
      expect(canOwnContent({ role, position: null })).toBe(true);
    }
  });

  it('a plain Sales or Closer may not, by either half', () => {
    for (const position of TRAINED_POSITIONS) {
      expect(canOwnContent({ role: 'sales', position })).toBe(false);
      expect(canOwnContent({ role: 'closer', position })).toBe(false);
    }
  });

  it('nor may an external agency login, or a signed-in nobody', () => {
    expect(canOwnContent({ role: 'agency_user', position: 'sales' })).toBe(false);
    expect(canOwnContent({})).toBe(false);
  });

  it('the two lists never overlap', () => {
    // A Sales who may edit the course they are tested on could change the answer key.
    expect(TRAINED_AND_OWNER_OVERLAP).toEqual([]);
  });
});

describe('the guards actually use it', () => {
  it('no guard is left on the old role-only check', () => {
    expect(SERVICE).not.toContain('isManager');
  });

  it('creating, editing and assigning all go through one gate', () => {
    for (const what of ['create courses', 'edit courses', 'assign courses']) {
      expect(SERVICE).toContain(`assertContentOwner(actor, '${what}')`);
    }
  });

  it('the gate reads the position from the database rather than guessing it from the role', () => {
    expect(SERVICE).toContain("select: { position: true }");
    expect(SERVICE).toContain('canOwnContent({ role: actor.role, position })');
  });

  it('a failed position lookup refuses instead of waving through', () => {
    // This gate decides who may edit an answer key, so "could not tell" is a refusal. Contrast the
    // report gate in VisitService, where a failed count fails OPEN because it blocks someone's work.
    expect(SERVICE).toContain('.catch(() => null)');
    expect(SERVICE).toContain('position = emp?.position ?? null;');
  });
});

describe('the outstanding report', () => {
  it('is driven by position, not by what somebody remembered to assign', () => {
    expect(SERVICE).toContain('mustBeTrained(e.position)');
    expect(SERVICE).not.toContain('trainingAssignment.findMany({ where: { employeeId');
  });

  it('counts a course settled only on a PASSING attempt', () => {
    expect(SERVICE).toContain('where: { passed: true, employeeId:');
  });

  it('asks only about active courses and active staff', () => {
    expect(SERVICE).toContain('where: { isActive: true }, select: { id: true, title: true }');
    expect(SERVICE).toContain('where: { isActive: true },\n        select: { id: true, name: true, code: true, position: true },');
  });

  it('is read-only and guarded like the content itself', () => {
    expect(SERVICE).toContain("assertContentOwner(actor, 'see who still owes training')");
  });
});
