import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Uploading an agency's paperwork from its own Documents tab (owner, 2026-11-17: "make premision
 * to upload the agency dbd and document of their licence to here").
 *
 * Nothing on the server had to change, and it is worth writing down why rather than leaving the
 * next reader to re-derive it: `POST /agency-onboarding/:agencyId/documents/:docKey` has always
 * accepted an upload, and `recordUpload` calls `ensureRow`, so a file can be collected before
 * anybody has started the onboarding — which is exactly the state this tab reports at the top.
 * The only thing missing was the button.
 *
 * Who may upload stays the server's decision (`assertCan(actor, 'uploadDocument')`), the same rule
 * the Onboarding screen goes through. A second rule in the tab is how a page starts offering
 * something the server then refuses.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const TAB = WEB('components', 'agency', 'AgencyDocumentsTab.tsx');
const SVC = API('agency-onboarding', 'agency-onboarding.service.ts');
const CTRL = API('agency-onboarding', 'agency-onboarding.controller.ts');

describe('the tab can now collect a file', () => {
  it('posts to the onboarding document route', () => {
    expect(TAB).toContain('api.post(`/agency-onboarding/${agencyId}/documents/${doc.key}`, fd)');
    expect(TAB).toContain("fd.append('file', file)");
  });

  it('offers Upload on an empty row and Replace on a filled one', () => {
    expect(TAB).toContain("{d.hasFile ? 'Replace' : 'Upload'}");
    // Paired: Open is still there, so the tab did not trade reading for writing.
    expect(TAB).toContain('onClick={() => open(d)}>Open</Button>');
  });

  it('reloads afterwards rather than patching the row in place', () => {
    // An upload clears any previous verification. A row left showing "Verified" over a file that
    // has just been replaced is worse than a moment of loading.
    const i = TAB.indexOf('const upload = async');
    const body = TAB.slice(i, i + 900);
    expect(body).toContain('load();');
  });

  it('shows the server\'s refusal instead of deciding for itself who may upload', () => {
    const i = TAB.indexOf('const upload = async');
    const body = TAB.slice(i, i + 900);
    expect(body).toContain('setErr(errMsg(e))');
    // Control: the tab does NOT carry its own role list for this.
    expect(TAB).not.toMatch(/const canUpload\s*=/);
  });

  it('clears the input so the same file can be chosen twice', () => {
    // Without this, picking the identical file after a failure fires no change event and the
    // button silently does nothing.
    expect(TAB).toContain("e.target.value = ''");
  });
});

describe('why the server needed no change', () => {
  it('the upload route exists and takes a file', () => {
    expect(CTRL).toContain("@Post(':agencyId/documents/:docKey')");
    expect(CTRL).toContain("FileInterceptor('file'");
  });

  it('and it creates the onboarding row itself when there is none', () => {
    // This is the whole reason the tab can collect paperwork for an agency whose onboarding has
    // not been started — the state the tab reports at the top.
    const i = SVC.indexOf('async recordUpload(');
    expect(i).toBeGreaterThan(-1);
    const body = SVC.slice(i, i + 700);
    expect(body).toContain('await this.ensureRow(agencyId, actor);');
  });

  it('the file goes to the private bucket, not a public URL', () => {
    // Identity papers and bank books. A public URL for these would be a worse bug than the one
    // being fixed.
    expect(CTRL).toContain("this.storage.savePrivate(file, 'agency-onboarding')");
    expect(CTRL).not.toContain("this.storage.save(file, 'agency-onboarding')");
  });

  it('permission is checked on the server for every upload', () => {
    const i = SVC.indexOf('async recordUpload(');
    const body = SVC.slice(i, i + 700);
    expect(body).toContain("assertCan(actor, 'uploadDocument'");
  });
});
