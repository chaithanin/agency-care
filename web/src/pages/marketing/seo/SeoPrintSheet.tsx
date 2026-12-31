import { forwardRef, type CSSProperties } from 'react';
import { HEAD_BG, TONE_BG, pdfPages, safeDecode, type Sheet } from './seoRanking';

/**
 * The SEO report in the owner's template's layout, for the PDF: the server's sheet (the same one the
 * Excel file is written from), drawn as A4-landscape pages with the template's two header rows on
 * every page. Rendered off screen while the PDF is made; html2canvas draws the Thai keywords with the
 * browser's own fonts.
 */
const border = '1px solid #9E9E9E';
const th = (bg: string): CSSProperties => ({
  background: bg, color: bg === HEAD_BG.amber ? '#000' : '#fff', fontWeight: 700, border, padding: '4px 6px',
  textAlign: 'center', verticalAlign: 'middle', fontSize: 12, lineHeight: 1.25, overflowWrap: 'anywhere',
});
const td: CSSProperties = { border, padding: '3px 6px', textAlign: 'center', verticalAlign: 'middle', fontSize: 12, lineHeight: 1.3, fontStyle: 'italic' };

const SeoPrintSheet = forwardRef<HTMLDivElement, { sheet: Sheet }>(function SeoPrintSheet({ sheet }, ref) {
  const pages = pdfPages(sheet.blocks);
  const total = pages.length;
  // the Excel widths (characters), as shares of the page
  const sum = sheet.columns.reduce((n, c) => n + c.width, 0) || 1;
  return (
    <div ref={ref} style={{ position: 'fixed', left: -20000, top: 0, width: 1480, background: '#fff', color: '#000', fontFamily: 'Tahoma, "Noto Sans Thai", "Leelawadee UI", sans-serif' }} aria-hidden>
      {pages.map((blocks, p) => (
        <div key={p} data-seo-page style={{ padding: 16, background: '#fff' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>{sheet.title}</div>
              <div style={{ fontSize: 12, color: '#555' }}>{sheet.subtitle}</div>
            </div>
            <div style={{ fontSize: 11, color: '#777' }}>Page {p + 1} of {total}</div>
          </div>
          <table style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>
            <colgroup>{sheet.columns.map((c) => <col key={c.key} style={{ width: `${(c.width / sum) * 100}%` }} />)}</colgroup>
            <thead>
              <tr>{sheet.groups.map((g, i) => <th key={i} colSpan={g.span} style={th(g.tone ? HEAD_BG[g.tone] : HEAD_BG.plain)}>{g.label}</th>)}</tr>
              <tr>{sheet.columns.map((c) => <th key={c.key} style={{ ...th(c.tone ? HEAD_BG[c.tone] : HEAD_BG.plain), height: 64 }}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {blocks.flatMap((b) => b.rows.map((cells, i) => (
                <tr key={`${b.number}-${i}`} style={i === 0 ? { borderTop: '2px solid #000' } : undefined}>
                  {i === 0 && <td rowSpan={b.rows.length} style={td}>{b.number}</td>}
                  {i === 0 && <td rowSpan={b.rows.length} style={{ ...td, textAlign: 'center' }}>{b.keyword}</td>}
                  {cells.map((c, j) => (
                    <td key={j} style={{
                      ...td,
                      background: c.tone ? TONE_BG[c.tone] : undefined,
                      color: c.tone === 'red' ? '#fff' : c.tone === 'muted' ? '#666' : c.link ? '#1F4E9F' : undefined,
                      fontWeight: c.tone === 'red' ? 700 : undefined,
                      textAlign: c.link ? 'left' : 'center',
                      wordBreak: c.link ? 'break-all' : undefined,
                      fontSize: c.link ? 11 : 12,
                    }}>{c.link ? safeDecode(c.text) : c.text}</td>
                  ))}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
});

export default SeoPrintSheet;
