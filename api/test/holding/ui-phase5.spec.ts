/**
 * Holding Unit Management, phase 5 — the reports dialog and the refund panel (spec sections 7, 11).
 *
 * Like the phase 2 page spec, these are read from source rather than rendered. Three promises are
 * worth pinning, because each is easy to break by accident and expensive to notice:
 *
 *   · the reports show figures the SERVER computed. A report that quietly did its own arithmetic
 *     would one day disagree with the list it was opened from and nobody could say which was right;
 *   · a rate that had nothing to divide by renders as a dash, not as 0%. A seller with no holdings
 *     has no conversion rate, and printing 0% turns "unknown" into "failed";
 *   · the refund panel reads the terms SNAPSHOT (`refundableAtRequest`), never the holding's current
 *     flag, and says out loud the asymmetry the server enforces: a refundable holding is not held
 *     up by the customer meeting.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const PAGE = WEB('pages', 'HoldingUnitsPage.tsx');
const REPORTS = WEB('components', 'HoldingReports.tsx');
const PANEL = WEB('components', 'HoldingRefundPanel.tsx');
const API = WEB('api', 'holdings.ts');

const RULES = readFileSync(join(__dirname, '..', '..', 'src', 'holding', 'refund.rules.ts'), 'utf8');

/** Comments are prose, not behaviour; several earlier assertions matched their own comment. */
const stripCommentLines = (src: string) => src
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  })
  .join('\n');

describe('both are reachable from the page', () => {
  it('the reports dialog is opened by a button on the page', () => {
    expect(PAGE).toContain('<HoldingReports open={reportsOpen}');
    expect(PAGE).toContain('setReportsOpen(true)');
  });

  it('and it inherits the list’s project filter, so the two cannot answer different questions', () => {
    expect(PAGE).toContain('project={q.project}');
  });

  it('the refund panel is mounted on the record, for everyone', () => {
    // not only on a holding that already has a request: recording the request IS one of the steps
    expect(PAGE).toContain('<HoldingRefundPanel holdingId={open.id}');
  });

  it('the panel is told whether this user is a manager, from the permanent role', () => {
    expect(PAGE).toContain('isManager={isManager}');
    const i = PAGE.indexOf('isManager =');
    expect(PAGE.slice(i, i + 120)).toContain('user?.role');
    expect(PAGE.slice(i, i + 120)).not.toContain('activeRole');
  });
});

describe('the reports render the server’s figures', () => {
  const body = stripCommentLines(REPORTS);

  it('every tab comes from one list of report names, shared with the API module', () => {
    expect(REPORTS).toContain("import { REPORT_NAMES, ReportName, holdings } from '../api/holdings'");
    expect(body).toContain('REPORT_NAMES.map(');
    expect(API).toContain("export const REPORT_NAMES = ['overview', 'seller', 'closer', 'agency', 'refund', 'expiry'] as const");
  });

  it('the six names match the server’s own list', () => {
    const server = readFileSync(join(__dirname, '..', '..', 'src', 'holding', 'reports.rules.ts'), 'utf8');
    for (const n of ['overview', 'seller', 'closer', 'agency', 'refund', 'expiry']) {
      expect(server).toContain(`'${n}'`);
      expect(API).toContain(`'${n}'`);
    }
  });

  it('does no arithmetic of its own', () => {
    // no summing, averaging or rate-building in the browser; the server already did it
    expect(body).not.toContain('reduce(');
    expect(body).not.toMatch(/\/\s*rows\.length/);
    expect(body).not.toMatch(/\*\s*100/);
  });

  it('asks the server for the report it is showing', () => {
    expect(body).toContain('holdings.report(tab');
  });
});

describe('a missing denominator shows as a dash, not as zero', () => {
  const body = stripCommentLines(REPORTS);

  it('null and undefined render as an em dash', () => {
    expect(body).toMatch(/if \(v === null \|\| v === undefined[^)]*\) return '—'/);
  });

  it('the dash is explained on screen rather than left as a mystery', () => {
    expect(REPORTS).toContain('nothing to divide by');
    expect(REPORTS).toContain('not the same as 0%');
  });

  it('and the server really does return null for an empty denominator', () => {
    const server = readFileSync(join(__dirname, '..', '..', 'src', 'holding', 'reports.rules.ts'), 'utf8');
    expect(server).toMatch(/function rate\([^)]*\)[^{]*\{\s*if \(!whole\) return null;/);
  });
});

describe('the refund panel reads the snapshot, never the live flag', () => {
  const body = stripCommentLines(PANEL);

  it('shows the terms as they were when the customer asked', () => {
    expect(body).toContain('r.refundableAtRequest');
  });

  it('never reads the holding’s current refundable flag', () => {
    // editing the holding later must not change what the customer was promised
    expect(body).not.toMatch(/\.refundable\b(?!AtRequest)/);
  });

  it('and the API type says why', () => {
    expect(API).toContain('never re-read from the holding');
  });
});

describe('the panel tells the same story the server enforces', () => {
  it('the server does not let the meeting block an approval on refundable terms', () => {
    // refund.rules.ts: meetingBlocks(...) returns false when the terms are refundable and the
    // decision is an approval — this is the one asymmetry of section 7
    expect(RULES).toMatch(/refundable[\s\S]{0,200}'approve'[\s\S]{0,200}false|'approve'[\s\S]{0,200}refundable[\s\S]{0,200}false/);
  });

  it('and the panel says so on a refundable request', () => {
    expect(PANEL).toContain('not held up by the');
    expect(PANEL).toContain('customer meeting');
  });

  it('while a non-refundable one is told to talk to the customer first', () => {
    expect(PANEL).toContain('non-refundable');
    expect(PANEL).toContain('before deciding');
  });
});

describe('the five steps of section 7 are all offered', () => {
  it('request, review, meeting, outcome, payment', () => {
    for (const call of ['requestRefund', 'reviewRefund', 'refundMeeting', 'resolveRefund', 'completeRefund']) {
      expect(PANEL).toContain(`holdings.${call}(`);
    }
  });

  it('the outcomes offered are the server’s own list, not a second copy', () => {
    expect(PANEL).toContain("import { HoldingRefund, RESOLUTIONS, holdings } from '../api/holdings'");
    expect(PANEL).toContain('RESOLUTIONS.map(');
    const server = stripCommentLines(RULES);
    for (const r of ['customer_keeps_holding', 'refund_approved', 'refund_rejected', 'escalated']) {
      expect(server).toContain(`'${r}'`);
      expect(API).toContain(`'${r}'`);
    }
  });

  it('only a manager is shown the decision steps', () => {
    for (const label of ['Start review', 'Record the outcome', 'Record the payment']) {
      const i = PANEL.indexOf(label);
      expect(i).toBeGreaterThan(-1);
      expect(PANEL.slice(0, i)).toContain('isManager && (');
    }
  });

  it('recording a payment asks for all four parts of the record', () => {
    // a date with no reference is a claim, not a record
    for (const f of ['paidAt', 'method', 'reference', 'proofUrl']) expect(PANEL).toContain(`form.${f}`);
  });
});

describe('both use the shared toolkit rather than their own', () => {
  it('the reports use the shared CSV export and load error', () => {
    expect(REPORTS).toContain("import { exportCsv }");
    expect(REPORTS).toContain('<LoadError');
  });

  it('and both surface a failure instead of showing an empty list', () => {
    expect(PANEL).toContain('setError(errMsg(e))');
    expect(REPORTS).toContain('setError(errMsg(e))');
  });
});
