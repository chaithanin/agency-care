import { readFileSync } from 'fs';
import { join } from 'path';
import { EMPTY_START, dialogPayload, initialStart, startPayload } from '../../../web/src/utils/workflowStart';

/**
 * The shared Create Workflow dialog (agency, customer, appointment and deal pages, SellerCard) starts
 * a workflow with the Workflow page's fields, pre-filled from where it is opened (owner, 2026-11-18).
 *
 * The pre-fill rule and the request body are plain functions (web/src/utils/workflowStart.ts) and are
 * run here; the wiring of each page is read from its source.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const STAFF = [{ id: 'e-ann', name: 'Ann' }, { id: 'e-bob', name: 'Bob' }];

describe('pre-filled from where it is opened', () => {
  it('agency page: the agency is what it is for AND the agency taking part', () => {
    const f = initialStart({ entityType: 'agency', entityId: 'ag-1', entityName: 'Sunrise', agencyId: 'ag-1' });
    expect(f).toMatchObject({ name: 'Sunrise', subjectType: 'agency', subject: { id: 'ag-1', name: 'Sunrise' }, agency: null, staff: [] });
    expect(dialogPayload({ ...f, staff: STAFF }, { entityType: 'agency', entityId: 'ag-1' }))
      .toEqual({ name: 'Sunrise', entityType: 'agency', entityId: 'ag-1', assigneeIds: ['e-ann', 'e-bob'], agencyId: 'ag-1' });
  });

  it('customer page: the customer (a lead id) is what it is for; the customer\'s agency takes part', () => {
    const ctx = { entityType: 'customer', entityId: 'lead-1', entityName: 'Mr Lee', agencyId: 'ag-2', agencyName: 'Bay Homes' };
    const f = initialStart(ctx);
    expect(f).toMatchObject({ subjectType: 'customer', subject: { id: 'lead-1', name: 'Mr Lee' }, agency: { id: 'ag-2', name: 'Bay Homes' } });
    expect(dialogPayload({ ...f, staff: STAFF }, ctx)).toMatchObject({ entityType: 'customer', entityId: 'lead-1', agencyId: 'ag-2' });
    // a customer with no agency: none taking part
    expect(initialStart({ entityType: 'customer', entityId: 'lead-1', entityName: 'Mr Lee' }).agency).toBeNull();
  });

  it('SellerCard: the staff member (an EMPLOYEE id) is what it is for', () => {
    const f = initialStart({ entityType: 'employee', entityId: 'e-cat', entityName: 'Cat' });
    expect(f).toMatchObject({ subjectType: 'employee', subject: { id: 'e-cat', name: 'Cat' }, agency: null });
    expect(dialogPayload({ ...f, staff: STAFF }, { entityType: 'employee', entityId: 'e-cat' })).toMatchObject({ entityType: 'employee', entityId: 'e-cat' });
  });

  it('employee with NO id (the old SellerCard bug) pre-fills no subject rather than a subject with no id', () => {
    expect(initialStart({ entityType: 'employee', entityName: 'Cat' })).toMatchObject({ subjectType: '', subject: null });
  });

  it('appointment and deal pages: the record\'s agency takes part and the workflow stays linked to the record', () => {
    for (const entityType of ['appointment', 'deal']) {
      const ctx = { entityType, entityId: 'rec-1', entityName: 'Rec', agencyId: 'ag-5', agencyName: 'Coast' };
      const f = initialStart(ctx);
      expect(f).toMatchObject({ subjectType: '', subject: null, agency: { id: 'ag-5', name: 'Coast' } });
      expect(dialogPayload({ ...f, staff: STAFF }, ctx)).toEqual({ name: 'Rec', entityType, entityId: 'rec-1', assigneeIds: ['e-ann', 'e-bob'], agencyId: 'ag-5' });
      // the person may still choose a customer as what it is for: then that wins
      const chosen = { ...f, staff: STAFF, subjectType: 'customer' as const, subject: { id: 'lead-9', name: 'X' } };
      expect(dialogPayload(chosen, ctx)).toMatchObject({ entityType: 'customer', entityId: 'lead-9', agencyId: 'ag-5' });
    }
  });

  it('the Workflow page body is unchanged: no subject is "general"', () => {
    expect(startPayload({ ...EMPTY_START, staff: STAFF })).toEqual({ name: undefined, entityType: 'general', entityId: undefined, assigneeIds: ['e-ann', 'e-bob'], agencyId: undefined });
  });
});

describe('the dialog and its callers', () => {
  const dialog = WEB('components', 'CreateWorkflowDialog.tsx');

  it('uses the Workflow page\'s start fields, pre-filled, and posts to the same endpoint', () => {
    expect(dialog).toContain('<WorkflowStartFields value={start} onChange={setStart}');
    expect(dialog).toContain('useState<StartForm>(() => initialStart(ctx))');
    expect(dialog).toMatch(/api\.post\('\/workflows\/instances', \{\s*templateId: tplId,\s*\.\.\.dialogPayload\(/);
    // the old main-assignee field no longer gates starting a workflow: tagged staff do
    expect(dialog).toContain('disabled={busy || !tplId || !start.staff.length}');
    expect(dialog).not.toContain('disabled={busy || !tplId || !assignee}');
  });

  it('every caller still opens it, with what it is opened from', () => {
    expect(WEB('components', 'AgencyCard.tsx')).toMatch(/entityType="agency" entityId=\{agencyId\}/);
    expect(WEB('pages', 'AgenciesPage.tsx')).toMatch(/entityType="agency"\s+entityId=\{workflowFor\.id\}/);
    expect(WEB('pages', 'CustomerDetailPage.tsx')).toMatch(/entityType="customer" entityId=\{c\.id\}/);
    expect(WEB('pages', 'AppointmentPage.tsx')).toMatch(/entityType="appointment"\s+entityId=\{detail\.id\}/);
    expect(WEB('pages', 'VenioDealPage.tsx')).toMatch(/entityType="deal"\s+entityId=\{wfDeal\.no\}/);
  });

  it('SellerCard passes the staff member\'s EMPLOYEE id', () => {
    expect(WEB('components', 'SellerCard.tsx')).toContain('entityType="employee" entityId={employeeId}');
  });
});

describe('Workflow page: template buttons for management only', () => {
  const page = WEB('pages', 'WorkflowsPage.tsx');
  it('decides by either role with can(user, ADMIN_ROLES)', () => {
    expect(page).toContain("import { ADMIN_ROLES, can } from '../auth/roleAccess'");
    expect(page).toContain('const canManageTemplates = can(user, ADMIN_ROLES)');
  });
  it('hides Create Template and both Save-as-template buttons behind it; Run stays for everyone', () => {
    expect(page).toMatch(/\{canManageTemplates && \(\s*<Button variant="contained" startIcon=\{<AddIcon \/>\}[^\n]*Create Template/);
    expect(page).toMatch(/\{canManageTemplates && \(\s*<Box>\s*<Button size="small" startIcon=\{<SaveAsIcon \/>\}/);
    expect(page).toMatch(/\{canManageTemplates && \(\s*<Tooltip title="Save these steps as a template/);
    expect(page).toMatch(/<Button variant="outlined" startIcon=\{<PlayArrowIcon \/>\}[^\n]*>Run<\/Button>/);
    expect(page).not.toMatch(/canManageTemplates && \([^)]*PlayArrowIcon/);
  });
});
