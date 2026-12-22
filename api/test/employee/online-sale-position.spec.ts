import * as fs from 'fs';
import * as path from 'path';
import {
  SELLING_POSITIONS, FIELD_VISIT_POSITIONS, ASSIGNER_POSITIONS,
  isSellingPosition, isFieldVisitPosition, isAssignerPosition,
} from '../../src/common/positions';
import { TRAINED_POSITIONS } from '../../src/training-test/training.rules';

/**
 * Online Sale (owner, 2026-10-27): "Position เพิ่ม online sale และให้สิทธิ์ที่เกี่ยวข้อง
 * และสามารถ assign customer หรือ agency ให้ sale อื่นได้".
 *
 * Adding a value to an enum is the easy half. `['sales', 'closer']` was written out by hand in
 * twenty places, so a position that is not added to those lists exists on the employee form and
 * nowhere else — invisible in every report, skipped by every notification. The last describe below
 * is the ratchet that stops the next new position repeating it.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const SRC = repo('api', 'src');

describe('what the position means', () => {
  it('sells', () => {
    expect([...SELLING_POSITIONS]).toContain('online_sale');
    expect(isSellingPosition('online_sale')).toBe(true);
  });

  it('does NOT do field visits', () => {
    // enrolling them would hand them a visit quota they cannot meet, nag them hourly for missing
    // it, and drag every team visit average down with a guaranteed zero
    expect([...FIELD_VISIT_POSITIONS]).not.toContain('online_sale');
    expect(isFieldVisitPosition('online_sale')).toBe(false);
  });

  it('may hand work to another salesperson', () => {
    expect([...ASSIGNER_POSITIONS]).toEqual(['online_sale']);
    expect(isAssignerPosition('online_sale')).toBe(true);
  });

  it('and no other position gains that right by accident', () => {
    for (const p of ['sales', 'closer', 'agency_support', 'agency_support_manager', 'businessman', '', null, undefined]) {
      expect(isAssignerPosition(p)).toBe(false);
    }
  });

  it('gets the training material too (owner, 2026-10-27)', () => {
    // I added online_sale here on my own reasoning first, and two tests refused it — correctly.
    // Training access had been specified separately and was the owner's call, not a corollary of
    // adding a position. Asked directly, the answer was yes. The client keeps a matching list,
    // held in step by api/test/web/training-access.spec.ts.
    expect([...TRAINED_POSITIONS]).toEqual(['sales', 'closer', 'online_sale']);
  });

  it('the two sets still agree about everyone else', () => {
    // the sweep replaced 20 hardcoded lists with these two; if a refactor ever drops `closer` from
    // one of them, a whole position silently leaves the reports
    for (const p of ['sales', 'closer']) {
      expect(isSellingPosition(p)).toBe(true);
      expect(isFieldVisitPosition(p)).toBe(true);
    }
  });
});

describe('the value exists where it has to exist', () => {
  it('in the Prisma enum', () => {
    const schema = fs.readFileSync(repo('api', 'prisma', 'schema.prisma'), 'utf8');
    const block = schema.slice(schema.indexOf('enum EmployeePosition'));
    expect(block.slice(0, block.indexOf('}'))).toMatch(/\bonline_sale\b/);
  });

  it('and in a boot migration, idempotently', () => {
    // an enum VALUE cannot be expressed as CREATE/ALTER TABLE, and every instance runs this on boot
    const svc = fs.readFileSync(repo('api', 'src', 'prisma', 'prisma.service.ts'), 'utf8');
    expect(svc).toMatch(/ALTER TYPE "EmployeePosition" ADD VALUE IF NOT EXISTS 'online_sale'/);
  });

  it('and on the employee form', () => {
    const page = fs.readFileSync(repo('web', 'src', 'pages', 'EmployeesPage.tsx'), 'utf8');
    expect(page).toMatch(/value: 'online_sale', label: 'Online Sale'/);
  });
});

describe('assigning an agency to somebody else', () => {
  const ctl = fs.readFileSync(path.join(SRC, 'assignment', 'assignment.controller.ts'), 'utf8');
  const svc = fs.readFileSync(path.join(SRC, 'assignment', 'assignment.service.ts'), 'utf8');

  it('admits a salesperson at the guard ONLY where the code checks the position', () => {
    // This is the dangerous half of the change: @Roles cannot see `position`, so the write routes
    // had to admit `sales`/`staff` to let an Online Sale reach them. That is safe only because
    // assertCanAssign runs first. A route that is widened and NOT checked is an open door, so the
    // two must appear together — once per widened route.
    const widened = [...ctl.matchAll(/@Roles\((?=[^)]*'sales')[^)]*\)\s*\n\s*@(Post|Delete|Put)\(/g)];
    const checks = [...ctl.matchAll(/await this\.service\.assertCanAssign\(user\)/g)];
    expect(widened.length).toBeGreaterThan(0);
    expect(checks).toHaveLength(widened.length);
  });

  it('keeps the roles that could already do it', () => {
    // the failure this guards: replacing the role check with the new position check would lock
    // closers out of the screen they use every day
    expect(svc).toMatch(/\['admin', 'closer', 'manager', 'super_admin'\]\.includes\(user\.role \?\? ''\)/);
  });

  it('refuses everyone else with a reason, rather than silently doing nothing', () => {
    expect(svc).toMatch(/throw new ForbiddenException\(/);
    expect(svc).toMatch(/Only Online Sale, Closer or an administrator/);
  });

  it('leaves the bulk Excel import to administrators', () => {
    // deliberately NOT widened: a spreadsheet that reassigns the whole book is not a day-to-day act
    const bulk = ctl.slice(ctl.indexOf("@Post('bulk')") - 200, ctl.indexOf("@Post('bulk')"));
    expect(bulk).not.toMatch(/'sales'/);
  });
});

describe('assigning a customer to somebody else', () => {
  const svc = fs.readFileSync(path.join(SRC, 'customer-lead', 'customer-lead.service.ts'), 'utf8');

  it('an Online Sale may edit a customer they do not own yet', () => {
    expect(svc).toMatch(/isAssignerPosition\(emp\?\.position\)/);
  });

  it('checked on POSITION, not role — they hold role `sales` like anybody else', () => {
    const at = svc.indexOf('isAssignerPosition(emp?.position)');
    expect(at).toBeGreaterThan(-1);
    expect(svc.slice(0, at)).toMatch(/select: \{ position: true \}/);
  });

  // Owner, 2026-12-10: Online Sale sees everybody only on the Online Leads page — so the right to
  // edit a customer they do not own is for ONLINE leads only.
  it('and only for an online lead', () => {
    const at = svc.indexOf('isAssignerPosition(emp?.position)');
    expect(svc.slice(Math.max(0, at - 400), at)).toMatch(/lead\.leadType === 'online'/);
  });
});

describe('the ratchet: no new position may be stranded again', () => {
  it('nothing filters employees by a hand-written position list', () => {
    // Every `position: { in: [...] }` must name one of the shared sets. This is what makes adding
    // the NEXT position a one-line change instead of another twenty-site sweep — and what stops
    // this one quietly regressing the moment somebody copies an old query.
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!e.name.endsWith('.ts') || e.name.includes('.spec.')) continue;
        if (p.endsWith(path.join('common', 'positions.ts'))) continue;   // the sets live here
        const text = fs.readFileSync(p, 'utf8');
        // Only a LITERAL list of position names is an offender. `in: roles` / `in: filterValue`
        // are audiences the user picked at runtime — there is nothing to keep in step there, and
        // forbidding them would be a guard that fires on correct code until somebody switches it
        // off. A first draft of this test did exactly that and flagged three.
        for (const m of text.matchAll(/position:\s*\{\s*in:\s*\[\s*('[^']+'[^\]]*)\]/g)) {
          offenders.push(`${path.relative(SRC, p)} → [${m[1].replace(/\s+/g, ' ')}]`);
        }
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});
