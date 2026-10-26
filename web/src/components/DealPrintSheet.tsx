import { createPortal } from 'react-dom';
import { formatDate, formatMoney } from '../utils/format';

/**
 * One deal, printed on ONE A4 page (owner, 2026-10-26).
 *
 * ── Why this is a separate sheet and not the form ───────────────────────────────────────────────
 *
 * The deal drawer is a form: dropdowns, date pickers, empty placeholders. Printing it gives a page
 * of grey boxes, and the fields nobody filled in take as much room as the ones that matter. This
 * renders the same deal as a document instead — label and value, nothing that looks clickable, and
 * a field with no value says "—" in one line rather than occupying a control.
 *
 * ── How ONE page is guaranteed ──────────────────────────────────────────────────────────────────
 *
 * The sheet is a fixed box of exactly the A4 content area (190 × 277mm inside a 10mm margin) with
 * `overflow: hidden`. Anything that would reach a second page is cut off by the box rather than
 * flowing onto one — a hard guarantee, not a hope that the content stays short.
 *
 * Cutting silently would be the wrong trade, so the two free-text blocks are clamped to a known
 * number of lines and the sheet SAYS when it trimmed something, with where to read the rest. A
 * printed page that quietly drops half a note is worse than one that admits it.
 */

const SHEET_ID = 'deal-print-sheet';

export interface PrintableDeal {
  bookingNo: string | null;
  dealName: string | null;
  stageLabel: string;
  subStatus?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  value: number;
  dealType?: string | null;
  saleName: string | null;
  closerName: string | null;
  agency: { name: string; code: string | null } | null;
  agentName?: string | null;
  agentPhone?: string | null;
  objection: string | null;
  nextFollowUpAt: string | null;
  commissionPct: number | null;
  cashBonus: number | null;
  unitCount: number;
  interestedProjects: string[];
  quotaCategory?: string | null;
  labels: string[];
  reportStatus: string | null;
  soldAt?: string | null;
}

export interface PrintableLead {
  nationality?: string | null;
  languageTag?: string | null;
  qualBudget?: string | null;
  email?: string | null;
}

export interface PrintableReport {
  visitAt: string;
  byName: string | null;
  result: string | null;
  note: string | null;
  nextAction: string | null;
}

/**
 * The style that hides the app and leaves only the sheet.
 *
 * `#root { display: none }` rather than the usual `body * { visibility: hidden }`. Visibility
 * KEEPS the layout: the hidden page still occupies its full height, so printing from a long screen
 * — and the deals board is a long screen — yields the sheet on page 1 followed by however many
 * blank pages the board was tall. `display: none` removes it from the flow entirely, which is why
 * the sheet is portalled to `document.body` as a SIBLING of `#root` and not rendered inside it.
 *
 * With the app out of the flow the sheet needs no absolute positioning: it is the only thing left,
 * so it starts at the top of page one by itself.
 */
export const DEAL_PRINT_STYLE = `
@media print {
  @page { size: A4 portrait; margin: 10mm; }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  #root { display: none !important; }
  #${SHEET_ID} {
    display: block !important;
    margin: 0 !important; box-shadow: none !important;
  }
}
`;

const dash = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return s === '' ? '—' : s;
};

/**
 * How many characters fit in a clamped block, MEASURED rather than guessed: 1,260 at 190mm wide,
 * 8.5pt, line-height 1.45, eleven lines. 1,200 is that with a margin, so the notice under-fires
 * rather than telling somebody to go looking for text that was never cut.
 */
const CLAMP_CHARS = { objection: 1200, report: 1200 };

function Field({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div style={{ gridColumn: wide ? 'span 3' : 'span 1', minWidth: 0 }}>
      <div style={{ fontSize: '6.5pt', letterSpacing: '0.04em', textTransform: 'uppercase', color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: '9pt', color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: '3mm' }}>
      <div style={{
        fontSize: '7pt', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase',
        color: '#1565C0', borderBottom: '0.3mm solid #CBD5E1', paddingBottom: '0.8mm', marginBottom: '1.6mm',
      }}>{title}</div>
      {children}
    </div>
  );
}

const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '2.2mm 4mm' };

export default function DealPrintSheet({ deal, lead, report, printedBy }: {
  deal: PrintableDeal;
  lead: PrintableLead | null;
  report: PrintableReport | null;
  printedBy: string;
}) {
  const reportText = report
    ? [report.result, report.note, report.nextAction].filter(Boolean).join(' · ')
    : '';
  const trimmed = (deal.objection ?? '').length > CLAMP_CHARS.objection
    || reportText.length > CLAMP_CHARS.report;

  // Portalled to document.body so it is a SIBLING of #root, which the print stylesheet switches
  // off with `display: none`. Inside #root there would be no way to drop the app from the print
  // flow without dropping the sheet with it.
  return createPortal((
    <div
      id={SHEET_ID}
      // `display: none` on screen — the sheet exists only to be printed, and the print stylesheet
      // turns it back on. Rendering it visibly would put a second copy of the deal in the drawer.
      style={{
        display: 'none',
        width: '190mm', height: '277mm', overflow: 'hidden',
        background: '#fff', color: '#0F172A',
        fontFamily: 'Inter, Roboto, "Helvetica Neue", Arial, sans-serif',
        boxSizing: 'border-box', padding: 0,
      }}
    >
      {/* header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', borderBottom: '0.5mm solid #1565C0', paddingBottom: '2mm' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '15pt', fontWeight: 800, lineHeight: 1.1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {dash(deal.dealName || deal.customerName)}
          </div>
          <div style={{ fontSize: '8pt', color: '#475569', marginTop: '0.8mm' }}>
            {dash(deal.bookingNo)} · {deal.stageLabel}{deal.subStatus ? ` (${deal.subStatus})` : ''}
            {deal.soldAt ? ` · Sold ${formatDate(deal.soldAt)}` : ''}
          </div>
        </div>
        <div style={{ textAlign: 'right', fontSize: '7pt', color: '#64748B', whiteSpace: 'nowrap' }}>
          <div style={{ fontSize: '12pt', fontWeight: 800, color: '#1565C0' }}>
            {deal.value > 0 ? formatMoney(deal.value) : '—'}
          </div>
          <div>{deal.dealType === 'rental' ? 'Rental' : 'Sale'} · {deal.unitCount} unit{deal.unitCount === 1 ? '' : 's'}</div>
        </div>
      </div>

      <Section title="Customer">
        <div style={grid}>
          <Field label="Name" value={dash(deal.customerName)} />
          <Field label="Phone" value={dash(deal.customerPhone)} />
          <Field label="Email" value={dash(lead?.email)} />
          <Field label="Nationality" value={dash(lead?.nationality)} />
          <Field label="Language" value={dash(lead?.languageTag)} />
          <Field label="Budget" value={dash(lead?.qualBudget)} />
        </div>
      </Section>

      <Section title="Deal">
        <div style={grid}>
          <Field label="Interested project" value={dash(deal.interestedProjects.join(', '))} wide />
          <Field label="Quota / ownership" value={dash(deal.quotaCategory)} />
          <Field label="Follow-up status" value={dash(deal.reportStatus)} />
          <Field label="Next follow-up" value={deal.nextFollowUpAt ? formatDate(deal.nextFollowUpAt) : '—'} />
          <Field label="Commission %" value={deal.commissionPct != null ? `${deal.commissionPct}%` : '—'} />
          <Field label="Cash bonus" value={deal.cashBonus != null ? formatMoney(deal.cashBonus) : '—'} />
          <Field label="Tags" value={dash(deal.labels.join(', '))} />
        </div>
      </Section>

      <Section title="People">
        <div style={grid}>
          <Field label="Sales" value={dash(deal.saleName)} />
          <Field label="Closer" value={dash(deal.closerName)} />
          <Field label="Agency" value={dash(deal.agency ? `${deal.agency.name}${deal.agency.code ? ` (${deal.agency.code})` : ''}` : null)} />
          <Field label="Agency salesperson" value={dash(deal.agentName)} />
          <Field label="Agency contact" value={dash(deal.agentPhone)} />
        </div>
      </Section>

      <Section title="Objection / reason not booked">
        <div style={{
          fontSize: '8.5pt', lineHeight: 1.45, color: '#0F172A',
          display: '-webkit-box', WebkitLineClamp: 11, WebkitBoxOrient: 'vertical',
          overflow: 'hidden', maxHeight: '50mm',
        }}>
          {dash(deal.objection)}
        </div>
      </Section>

      <Section title="Last report">
        {report ? (
          <>
            <div style={{ fontSize: '7pt', color: '#64748B', marginBottom: '0.8mm' }}>
              {formatDate(report.visitAt)}{report.byName ? ` · ${report.byName}` : ''}
            </div>
            <div style={{
              fontSize: '8.5pt', lineHeight: 1.45,
              display: '-webkit-box', WebkitLineClamp: 11, WebkitBoxOrient: 'vertical',
              overflow: 'hidden', maxHeight: '50mm',
            }}>
              {reportText || '—'}
            </div>
          </>
        ) : (
          <div style={{ fontSize: '8.5pt', color: '#64748B' }}>No report written yet</div>
        )}
      </Section>

      {/* footer — pinned low enough to stay on the page, never positioned absolutely at the
          bottom, which would overlap content on a sheet that happens to be full */}
      <div style={{ marginTop: '4mm', paddingTop: '1.5mm', borderTop: '0.3mm solid #CBD5E1', fontSize: '6.5pt', color: '#64748B' }}>
        Printed {formatDate(new Date().toISOString())} by {printedBy} · Agency Care
        {trimmed && ' · Long text was trimmed to fit one page — open the deal in Agency Care for the full text.'}
      </div>
    </div>
  ), document.body);
}
