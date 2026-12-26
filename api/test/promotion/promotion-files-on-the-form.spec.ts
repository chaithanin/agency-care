import { readFileSync } from 'fs';
import { join } from 'path';
import { ATTACHABLE, isAttachable } from '../../src/attachments/attachments.rules';
import { INTERNAL_ENTITIES, isCustomerDocument } from '../../src/attachments/retention.rules';

/**
 * Files on a promotion and on a set of terms, reachable where people actually are (owner,
 * 2026-11-17: "when we create new promotion add option to addatched photo or file", and the same
 * on the New terms dialog).
 *
 * ── The mistake this file exists to stop happening a third time ─────────────
 *
 * Promotions have been attachable since 2026-10-02 through the SHARED attachments module. I
 * missed that on 2026-10-13 by searching for "attachment" inside `src/agency-promotion/` only,
 * wrote it down in promotion-in-history-fr15.spec.ts — and on 2026-11-17 did exactly the same
 * thing again, building a second mechanism (a JSON column, an upload route, a second component)
 * before that older test failed and said so. The duplicate was deleted, not shipped.
 *
 * What the owner was really pointing at was narrower and real:
 *
 *   the FORM     the files were reachable only from the promotion's detail page, so the screen
 *                somebody is filling in gave no sign a file could be kept with it
 *   the TERMS    a reusable set of terms was not attachable at all — `promotion_template` is the
 *                set of OFFERS; the set of terms beside it on the same page had no entry
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const FORM = WEB('pages', 'AgencyPromotionFormPage.tsx');
const TERMS = WEB('components', 'PromotionTermsTemplates.tsx');
const SHARED = WEB('components', 'Attachments.tsx');

describe('there is still exactly one way to attach a file to a promotion', () => {
  it('the promotion module has no attachment mechanism of its own', () => {
    // The assertion from the FR15 spec, repeated here beside the change that nearly broke it.
    const svc = SRC('agency-promotion', 'agency-promotion.service.ts');
    const ctrl = SRC('agency-promotion', 'agency-promotion.controller.ts');
    const dto = SRC('agency-promotion', 'dto.ts');
    for (const src of [svc, ctrl, dto]) {
      expect(src).not.toContain('attachment');
      expect(src).not.toContain('Attachment');
    }
  });

  it('neither promotion table grew a column for files', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    for (const model of ['AgencyPromotion', 'PromotionTermsTemplate']) {
      const i = schema.indexOf(`model ${model} {`);
      expect(i).toBeGreaterThan(-1);
      const body = schema.slice(i, schema.indexOf('\n}', i));
      expect(body).not.toMatch(/attachments\s+Json/);
    }
  });

  it('both screens use the shared component, not a second one', () => {
    expect(FORM).toContain("import Attachments from '../components/Attachments';");
    expect(TERMS).toContain("import Attachments from './Attachments';");
  });
});

describe('the form says where the files are', () => {
  it('an existing promotion has them on the form itself', () => {
    expect(FORM).toContain('<Attachments entity="agency_promotion" id={id} label="Files" dense />');
    expect(FORM).toContain('{isEdit && id ? (');
  });

  it('a new one takes files before it is saved, and sends them once it is (owner, 2026-12-15)', () => {
    // "Save as a draft first" read as "cannot attach file", and a promotion issued to several
    // agencies never reached a page with Files at all. The files wait in the shared
    // PendingAttachments picker and go through the same shared attachments route afterwards -
    // still one way to attach a file (see promotion-files.spec.ts in test/web).
    expect(FORM).not.toContain('Save as a draft first.');
    expect(FORM).toContain("import PendingAttachments, { uploadPending } from '../components/PendingAttachments';");
    expect(FORM).toContain("uploadPending('agency_promotion', data.id, pendingFiles)");
  });

  it('and saving a new one really does land on the page that has them', () => {
    // The hint is only true while this is: if the form ever navigates somewhere else after a
    // create, the sentence above becomes a lie.
    // in place of the form, so Back from the promotion does not reopen the empty form (2026-12-26)
    expect(FORM).toContain('navigate(`/agency-care/promotions/${data.id}`, { replace: true });');
    const detail = WEB('pages', 'AgencyPromotionDetailPage.tsx');
    expect(detail).toContain('<Attachments entity="agency_promotion" id={promo.id}');
  });
});

describe('a set of terms can carry files now', () => {
  it('it is on the whitelist, as its own kind', () => {
    expect(isAttachable('promotion_terms_template')).toBe(true);
    // Control: the offers template is a different kind and was always there. Reusing its name for
    // terms would have mixed two records' files under one key.
    expect(isAttachable('promotion_template')).toBe(true);
    expect(ATTACHABLE.filter((e) => e.startsWith('promotion_'))).toEqual(['promotion_template', 'promotion_terms_template']);
  });

  it('the web type agrees with the server list', () => {
    // The comment in Attachments.tsx says a name added in one place and not the other "simply
    // fails, which is the safe direction" — but failing is still failing, so both are checked.
    for (const e of ATTACHABLE) expect(SHARED).toContain(`'${e}'`);
  });

  it('it is an internal record with no customer-retention clock', () => {
    // A set of terms is company wording, not a customer's papers. Landing in the PDPA sweep would
    // start proposing the deletion of the company's own policy pages.
    expect(isCustomerDocument('promotion_terms_template')).toBe(false);
    expect(INTERNAL_ENTITIES).toContain('promotion_terms_template');
  });

  it('only a manager may touch them, by the rule the other promotion records already use', () => {
    // No per-entity branch was added: it falls through to the final refusal, which is the right
    // answer for master data that belongs to nobody in particular.
    const svc = SRC('attachments', 'attachments.service.ts');
    expect(svc).toContain("throw new ForbiddenException('Only a manager can work with files on this record');");
    expect(svc).not.toContain("entity === 'promotion_terms_template'");
  });

  it('the dialog shows them once the set is saved, and takes them before (owner, 2026-12-15)', () => {
    expect(TERMS).toContain('<Attachments entity="promotion_terms_template" id={editing.id} label="Photos and files" dense />');
    expect(TERMS).toContain('{editing?.id ? (');
    // A new set takes files in the shared picker and sends them through the shared route once it
    // has an id - still one way to attach a file, as on a new promotion.
    expect(TERMS).not.toContain('Save the terms first, then reopen them to attach photos and files.');
    expect(TERMS).toContain("import PendingAttachments, { uploadPending } from './PendingAttachments';");
    expect(TERMS).toContain("uploadPending('promotion_terms_template', created.id, pendingFiles)");
  });

  it('a NEW set is not mistaken for a saved one', () => {
    // "New terms" opens the dialog with `editing = { id: '' }`. `editing ? …` would be truthy and
    // mount the uploader against an empty id; `editing?.id` is the test that is actually right.
    expect(TERMS).toContain("setEditing({ id: '', name: '', body: '', isDefault: false, isActive: true, updatedAt: '' })");
    expect(TERMS).not.toContain('{editing ? (\n              <Attachments entity="promotion_terms_template"');
  });
});
