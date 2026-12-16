import { readFileSync } from 'fs';
import { join } from 'path';
import { STANDARD_PROMOTION_TERMS } from '../../src/agency-promotion/promotion.constants';

/**
 * The standard terms a promotion starts with (owner, 2026-10-30: "ต่อ terms-templates เลย").
 *
 * `defaultTerms()` has chosen the terms for every promotion ever created: the template marked
 * default, or `STANDARD_PROMOTION_TERMS` — five lines compiled into the application. Three
 * endpoints existed to manage those templates and **no screen had ever called one**, so the
 * fallback has been the answer every time, and changing the company's standard terms meant a code
 * change and a deploy.
 *
 * Second of the unreachable-endpoint list (swept 2026-10-26) to be wired up.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = readFileSync(repo('api', 'src', 'agency-promotion', 'agency-promotion.service.ts'), 'utf8');
const CONTROLLER = readFileSync(repo('api', 'src', 'agency-promotion', 'agency-promotion.controller.ts'), 'utf8');
const UI = readFileSync(repo('web', 'src', 'components', 'PromotionTermsTemplates.tsx'), 'utf8');
const PAGE = readFileSync(repo('web', 'src', 'pages', 'AgencyPromotionTemplatesPage.tsx'), 'utf8');

describe('the endpoints are reachable at last', () => {
  it('a screen calls all three', () => {
    expect(UI).toMatch(/api\.get<TermsTemplate\[\]>\('\/agency-promotions\/terms-templates'/);
    expect(UI).toMatch(/api\.post\('\/agency-promotions\/terms-templates'/);
    expect(UI).toMatch(/api\.put\(`\/agency-promotions\/terms-templates\/\$\{/);
  });

  it('and it is mounted where an Admin already manages promotion masters', () => {
    expect(PAGE).toMatch(/<PromotionTermsTemplates admin=\{admin\} \/>/);
  });
});

describe('the screen can say WHERE today’s terms come from', () => {
  it('the server distinguishes a template from the built-in set', () => {
    const method = SERVICE.slice(SERVICE.indexOf('async defaultTermsInfo'));
    expect(method.slice(0, 700)).toMatch(/source: 'template'/);
    expect(method.slice(0, 700)).toMatch(/source: 'standard'/);
    expect(method.slice(0, 700)).toMatch(/STANDARD_PROMOTION_TERMS/);
  });

  it('and `defaultTerms` still returns just the text, for the code that only needs that', () => {
    // it is used when a promotion is created; changing its shape would have been a wider edit
    expect(SERVICE).toMatch(/async defaultTerms\(\): Promise<string> \{\s*\n\s*return \(await this\.defaultTermsInfo\(\)\)\.body;/);
    expect(SERVICE).toMatch(/await this\.defaultTerms\(\)/);
  });

  it('the banner says which, in words, before it shows any text', () => {
    expect(UI).toMatch(/In force now: the terms built into the application/);
    expect(UI).toMatch(/compiled into Agency Care/);
  });

  it('the one existing caller still gets `body`, so nothing it does changes', () => {
    const form = readFileSync(repo('web', 'src', 'pages', 'AgencyPromotionFormPage.tsx'), 'utf8');
    expect(form).toMatch(/meta\/default-terms/);
    expect(form).toMatch(/r\.data\.body/);
  });
});

describe('archiving is not a one-way door', () => {
  it('the list can be asked for the archived ones', () => {
    // (2026-12-15: the caller is passed too, so an agency login never gets the archived ones)
    expect(SERVICE).toMatch(/async termsTemplates\(includeArchived = false, viewer: \{ external\?: boolean \} = \{\}\)/);
    expect(SERVICE).toMatch(/where: includeArchived \? \{\} : \{ isActive: true \}/);
    expect(CONTROLLER).toMatch(/termsTemplates\(@Query\('includeArchived'\) includeArchived: string \| undefined, @Req\(\) req: ReqUser\)/);
    expect(SERVICE).toContain('if (viewer.external) includeArchived = false;');
  });

  it('and the screen asks for them, because it is the only place one can be brought back', () => {
    expect(UI).toMatch(/params: \{ includeArchived: 'true' \}/);
    expect(UI).toMatch(/Restore/);
  });

  it('a promotion still only sees the active ones — the default is filtered on isActive', () => {
    const info = SERVICE.slice(SERVICE.indexOf('async defaultTermsInfo'));
    expect(info.slice(0, 500)).toMatch(/where: \{ isDefault: true, isActive: true \}/);
  });

  it('the default cannot be archived out from under the promotions that use it', () => {
    expect(UI).toMatch(/disabled=\{r\.isDefault\}/);
  });
});

describe('only one set can be the default', () => {
  it('saving one as default clears the others', () => {
    const save = SERVICE.slice(SERVICE.indexOf('async saveTermsTemplate'));
    expect(save.slice(0, 600)).toMatch(/updateMany\(\{\s*\n?\s*where: \{ isDefault: true \},\s*\n?\s*data: \{ isDefault: false \}/);
  });

  it('and the form warns before it happens, rather than after', () => {
    expect(UI).toMatch(/the one that holds it now will stop being it/);
  });
});

describe('only an Admin may change the company’s terms', () => {
  it('the server refuses anyone else', () => {
    const save = SERVICE.slice(SERVICE.indexOf('async saveTermsTemplate'));
    expect(save.slice(0, 200)).toMatch(/this\.assertCanManageMasters\(actor\)/);
    expect(SERVICE).toMatch(/Only an Admin can manage templates and the company standard terms/);
  });

  it('and the screen only draws the controls for one', () => {
    expect(UI).toMatch(/\{admin && \(/);
    expect(PAGE).toMatch(/admin=\{admin\}/);
  });
});

describe('the fallback everybody has been getting', () => {
  it('is five lines, so the screen is replacing something real', () => {
    expect(STANDARD_PROMOTION_TERMS.split('\n')).toHaveLength(5);
    expect(STANDARD_PROMOTION_TERMS).toMatch(/valid only for the dates stated above/);
  });
});
