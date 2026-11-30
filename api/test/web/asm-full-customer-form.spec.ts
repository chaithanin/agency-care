import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Agency Support Manager sees the full customer form, like the Sales Manager (owner, 2026-11-30).
 *
 * Both hold the system role `manager`, so every API gate and menu already treated them alike. The one
 * place that did not was this form: it showed the short Agency Support form to anybody whose staff
 * record said `agency_support_manager`, hiding Funnel Stage, Lead Qualification and Grouping.
 */
const FORM = readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'CustomerFormDialog.tsx'), 'utf8');

describe('the customer form', () => {
  it('no longer reads the staff position to decide the short form', () => {
    expect(FORM).not.toMatch(/employee\?\.position === 'agency_support_manager'/);
  });

  it('still shows the short form to the Agency Support roles, including a deliberate role switch', () => {
    expect(FORM).toContain("const isAgencySupport = ['agency_support', 'agency_support_manager'].includes(_role);");
    expect(FORM).toContain("const _role = effectiveRole(user, '');");
  });

  it('the fields it hides are still behind that one flag', () => {
    expect((FORM.match(/\{!isAgencySupport && \(/g) ?? []).length).toBe(3);
  });
});
