import { readFileSync } from 'fs';
import { join } from 'path';
import {
  activeTypes, agencyContactDefault, contactText, matchesTypeFilter, requestTypeLabel, telHref, typeFilterOptions,
} from '../../../web/src/utils/agencyRequests';
import { agencyContactDefault as serverDefault } from '../../src/agency-requests/agency-request-types.rules';

/**
 * Agency Requests on the screen (owner, 2026-12-15: "more categories; the opened date; urgent /
 * normal; custom types; details; the contact person and phone").
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the helpers', () => {
  it('a row is called by its type, else by its kind', () => {
    expect(requestTypeLabel({ kind: 'support', typeName: 'Signboard' })).toBe('Signboard');
    expect(requestTypeLabel({ kind: 'support', typeName: '  ' })).toBe('General support');
    expect(requestTypeLabel({ kind: 'advertising', typeName: null })).not.toBe('');
  });

  it('the contact as one line, and a phone as something to tap', () => {
    expect(contactText({ contactName: 'Khun Nok', contactPhone: '081 234 5678' })).toBe('Khun Nok · 081 234 5678');
    expect(contactText({ contactName: ' ', contactPhone: null })).toBe('');
    expect(telHref('+66 81-234-5678')).toBe('tel:+66812345678');
    expect(telHref('081 234 5678')).toBe('tel:0812345678');
    expect(telHref('call the owner')).toBeNull();
  });

  it('the form starts the contact the same way the server does', () => {
    for (const a of [
      { contactName: 'Nok', managerName: 'Mgr', phone: '0812' },
      { contactName: '', managerName: 'Mgr', ownerName: 'Own' },
      { ownerName: 'Own', phone: ' 038 ' },
      {},
    ]) {
      const web = agencyContactDefault(a);
      const api = serverDefault(a);
      expect([web.name || null, web.phone || null]).toEqual([api.name, api.phone?.trim() || null]);
    }
  });

  it('the Type filter: everything, each kind, then each type in use or on a row', () => {
    const opts = typeFilterOptions(
      [{ typeId: 'old', typeName: 'Old type' }, { typeId: null, typeName: null }],
      [{ id: 'sign', name: 'Signboard', active: true }, { id: 'gone', name: 'Gone', active: false }],
    );
    expect(opts[0]).toEqual({ value: '', label: 'All types' });
    expect(opts.map((o) => o.value)).toEqual(expect.arrayContaining(['kind:support', 'kind:approval', 'type:sign', 'type:old']));
    expect(opts.map((o) => o.value)).not.toContain('type:gone');
    expect(matchesTypeFilter({ kind: 'support', typeId: 'sign' }, '')).toBe(true);
    expect(matchesTypeFilter({ kind: 'support', typeId: 'sign' }, 'kind:support')).toBe(true);
    expect(matchesTypeFilter({ kind: 'team', typeId: null }, 'kind:support')).toBe(false);
    expect(matchesTypeFilter({ kind: 'support', typeId: 'sign' }, 'type:sign')).toBe(true);
    expect(matchesTypeFilter({ kind: 'support', typeId: null }, 'type:sign')).toBe(false);
  });

  it('the form offers only the types in use, by name', () => {
    expect(activeTypes([
      { name: 'b', active: true }, { name: 'A', active: true }, { name: 'z', active: false },
    ]).map((t) => t.name)).toEqual(['A', 'b']);
  });
});

describe('the pages', () => {
  it('the All list: the type, the day opened, the details and the contact; a Type filter', () => {
    const page = WEB('pages', 'AgencyRequestsPage.tsx');
    // Stage beside Type since 2026-12-28: where it stands is on screen without scrolling
    expect(page).toContain("const COLS = ['Type', 'Stage', 'Request', 'Agency', 'Opened', 'Asked by', 'Must answer', 'Age', 'Urgency'];");
    expect(page).toContain('label={requestTypeLabel(r)}');
    expect(page).toContain('{formatDate(r.createdAt)}');
    expect(page).toContain('rows = loadedRows.filter((r) => matchesTypeFilter(r, typeFilter))');
    expect(page).toMatch(/contactText\(r\) && \(/);
  });

  it('All opens on every request, open and closed, as Team Requests does (owner, 2026-12-28: "it must to show all request")', () => {
    const page = WEB('pages', 'AgencyRequestsPage.tsx');
    expect(page).toContain("usePageState<StatusFilter>('requestsAll.status', 'all')");
    // the cells follow the columns: the type, then where it stands
    const typeCell = page.indexOf('label={requestTypeLabel(r)}');
    const stageCell = page.indexOf('label={r.stageLabel}');
    const requestCell = page.indexOf("{r.requestNo || r.what || '—'}");
    expect(typeCell).toBeGreaterThan(0);
    expect(stageCell).toBeGreaterThan(typeCell);
    expect(requestCell).toBeGreaterThan(stageCell);
  });

  it('only a manager is offered the Request types button - the server decides it', () => {
    const page = WEB('pages', 'AgencyRequestsPage.tsx');
    expect(page).toContain('setCanManageTypes(!!d.canManage)');
    expect(page).toMatch(/\{canManageTypes && \(\s*<Button[^\n]*onClick=\{\(\) => setTypesOpen\(true\)\}>Request types<\/Button>/);
    const dialog = WEB('components', 'agency', 'RequestTypesDialog.tsx');
    expect(dialog).toContain('agencyRequestsApi.addType(');
    expect(dialog).toContain('agencyRequestsApi.setTypeRetired(');
    // retired, never deleted
    expect(dialog).not.toMatch(/\.delete\(/);
  });

  it('the request form: a type and a contact only for General Request Support', () => {
    const form = WEB('components', 'RequestHelpDialog.tsx');
    expect(form).toContain('const typed = category === SUPPORT_CATEGORY;');
    expect(form).toMatch(/\.\.\.\(typed \? \{\s*requestTypeId: requestTypeId \|\| undefined,/);
    expect(form).toContain('agencyContactDefault(r.data)');
    expect(form).toContain('label="Contact person"');
    expect(form).toContain('label="Contact phone"');
  });

  it('the General Request Support tab and the request itself show them too', () => {
    const panel = WEB('pages', 'GeneralSupportPanel.tsx');
    expect(panel).toContain("'Priority', 'Status', 'Opened'];");
    expect(panel).toContain('label={r.requestTypeName}');
    const detail = WEB('pages', 'HelpRequestsPage.tsx');
    expect(detail).toContain("{detail.requestTypeName ? ` · ${detail.requestTypeName}` : ''}");
    expect(detail).toContain('<b>Contact:</b>');
    const drawer = WEB('components', 'agency', 'RequestActivity.tsx');
    expect(drawer).toContain('<Fact label="Opened">');
    expect(drawer).toContain("r.contactFrom === 'agency' ? 'Contact (from the agency record)' : 'Contact'");
  });
});
