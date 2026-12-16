import * as fs from 'fs';
import * as path from 'path';
import { AGENCY_APPROVER_ROLES } from '../../src/agency/agency-approval.rules';

/**
 * A workflow with four endpoints, real consequences and no way in.
 *
 * `submit-approval` → `approval-queue` → `approve` | `reject-approval` have existed on the server
 * since they were written, each one audited. Approving does substantial work: the agency moves to
 * the onboarding stage, four onboarding tasks are created for its seller, a welcome email goes to
 * the agency, and the seller gets a LINE greeting.
 *
 * Not one of the four had a caller anywhere in `web/src`. And `Agency.approvalStatus` defaults to
 * `active`, so nothing could ever be `pending_approval` — the queue was empty by construction and
 * those four onboarding tasks were never created for anybody, ever.
 *
 * Note what this does NOT do: the default is left at `active`. Putting every new agency behind a
 * manager is a policy change and the owner's call, not a side effect of building the screen.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const CONTROLLER = fs.readFileSync(api('agency', 'agency.controller.ts'), 'utf8');
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
const CLIENT = fs.readFileSync(web('api', 'agencyApproval.ts'), 'utf8');
const PAGE = fs.readFileSync(web('pages', 'AgencyApprovalsPage.tsx'), 'utf8');
const ROLE_ACCESS = fs.readFileSync(web('auth', 'roleAccess.ts'), 'utf8');
const DIALOG = fs.readFileSync(web('components', 'AgencyInfoDialog.tsx'), 'utf8');
const APP = fs.readFileSync(web('App.tsx'), 'utf8');
const LAYOUT = fs.readFileSync(web('components', 'Layout.tsx'), 'utf8');
const MANUAL = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'manual-5-modules.html'), 'utf8');

describe('every endpoint of the workflow now has a caller', () => {
  it('a seller can put an agency forward', () => {
    expect(CONTROLLER).toMatch(/@Patch\(':id\/submit-approval'\)/);
    expect(CLIENT).toMatch(/submit-approval/);
    expect(DIALOG).toMatch(/agencyApproval\.submit\(agencyId\)/);
  });

  it('the queue can be read', () => {
    expect(CLIENT).toMatch(/'\/agencies\/approval-queue'/);
    // all three lists in one read, for the numbers on the tabs - through the combined list since
    // 2026-12-10, which gives every row who asked, who must answer, its age and urgency, and keeps
    // the queue's rule: the agencies in the caller's sight
    // (#40, 2026-12-16: with the From–To chosen above the tabs, sent along when there are any)
    expect(PAGE).toContain("agencyRequestsApi.list({ kind: 'approval', status: 'all', ...JSON.parse(daysKey) })");
    const svc = fs.readFileSync(api('agency-requests', 'agency-requests.service.ts'), 'utf8');
    expect(svc).toContain("and.push({ OR: [{ id: { in: [...viewer.agencyIds] } }");
  });

  it('and a decision can be made either way', () => {
    expect(PAGE).toMatch(/agencyApproval\.approve\(row\.id\)/);
    expect(PAGE).toMatch(/agencyApproval\.reject\(row\.id, reason \|\| undefined\)/);
  });
});

describe('it is reachable without knowing the URL', () => {
  it('routed', () => {
    expect(APP).toMatch(/path="\/agency-approvals"/);
  });

  it('in the Agency menu, at the same path the route uses', () => {
    expect(LAYOUT).toMatch(/\{ to: '\/agency-approvals', label: 'Agency Approvals'/);
  });

  it('and documented, because the menu is the index of what must be', () => {
    expect(MANUAL).toContain('<code>/agency-approvals</code>');
  });
});

describe('what approving actually does is said before it is done', () => {
  it('the confirmation names every consequence, including the email to the agency', () => {
    const block = PAGE.slice(PAGE.indexOf('const approve ='), PAGE.indexOf('const sendBack ='));
    for (const effect of ['onboarding stage', 'four', 'welcome email', 'LINE greeting']) {
      expect(block).toContain(effect);
    }
  });

  it('sending back asks for a reason the seller will read', () => {
    expect(PAGE).toMatch(/required/);
    expect(PAGE).toMatch(/The seller sees this reason/);
  });

  it('deciding is limited to the roles the server allows', () => {
    // The routes read the shared rule (agency-approval.rules.ts, 2026-11-28), which the page mirrors.
    const approve = CONTROLLER.slice(CONTROLLER.indexOf("@Patch(':id/approve')"), CONTROLLER.indexOf("@Patch(':id/approve')") + 120);
    expect(approve).toMatch(/@Roles\(\.\.\.AGENCY_APPROVER_ROLES\)/);
    // A manager decides too since 2026-12-03 (confirmed by the requester before the change).
    expect([...AGENCY_APPROVER_ROLES]).toEqual(['admin', 'super_admin', 'manager']);
    // The page names the web's shared list rather than spelling the roles out, so the two cannot
    // drift apart by somebody editing one spelling: that list must BE the server's three roles.
    expect(PAGE).toMatch(/const canDecide = can\(user, ADMIN_ROLES\)/);
    const shared = /export const ADMIN_ROLES = \[([^\]]+)\] as const;/.exec(ROLE_ACCESS);
    expect(shared).not.toBeNull();
    const webRoles = shared![1].split(',').map((r) => r.trim().replace(/'/g, '')).sort();
    expect(webRoles).toEqual([...AGENCY_APPROVER_ROLES].sort());
  });

  it('and somebody who may only watch is told so, not shown dead buttons', () => {
    expect(PAGE).toMatch(/You can see this queue, but approving and sending back are for a manager or an administrator/);
    expect(PAGE).toMatch(/\{canDecide && tab !== 'approved' &&/);
  });
});

describe('what this deliberately leaves alone', () => {
  it('new agencies are still active by default, not held for approval', () => {
    // flipping this puts every new agency behind a manager — a policy change, not a wiring fix
    expect(SCHEMA).toMatch(/approvalStatus\s+String\s+@default\("active"\)/);
  });

  it('the submit button is only offered where there is something to submit', () => {
    expect(DIALOG).toMatch(/\['draft', 'pending_approval'\]\.includes\(String\(data\?\.approvalStatus \?\? ''\)\)/);
  });
});
