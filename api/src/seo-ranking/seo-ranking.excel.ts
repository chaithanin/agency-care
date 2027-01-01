/**
 * The SEO report as an Excel file, laid out like the owner's template: two header rows (the groups,
 * then the columns with the two weeks' dates), one row per URL, Number and Keyword spanning a
 * keyword's rows, and the template's colours. The PDF draws the same sheet (toSheet).
 */
import ExcelJS from 'exceljs';
import { TONE_FILL, type Sheet, type SheetCell } from './seo-ranking.rules';

const HEADER_FILL = '595959';
const GROUP_FILL: Record<'green' | 'amber', string> = { green: '548235', amber: 'FFC000' };
const thin = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } };
const BORDER = { top: thin, left: thin, bottom: thin, right: thin };
const fill = (rgb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${rgb}` } });

/** A cell's value: a number where the text is one (so the file can be sorted and summed), else the text. */
export function cellValue(c: SheetCell): string | number | ExcelJS.CellHyperlinkValue {
  if (c.link) return { text: c.text, hyperlink: c.link };
  return /^-?\d+(\.\d+)?$/.test(c.text) ? Number(c.text) : c.text;
}

export const HEADER_ROWS = 4; // title, dates line, groups, columns

export async function toXlsx(sheet: Sheet): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Agency Care';
  const ws = wb.addWorksheet('Keywords Ranking', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: HEADER_ROWS }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const width = sheet.columns.length;
  ws.columns = sheet.columns.map((c) => ({ key: c.key, width: c.width }));

  ws.getCell(1, 1).value = sheet.title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.mergeCells(1, 1, 1, width);
  ws.getCell(2, 1).value = sheet.subtitle;
  ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF595959' } };
  ws.mergeCells(2, 1, 2, width);

  // row 3: the groups, merged across the columns they head
  let col = 1;
  for (const g of sheet.groups) {
    const cell = ws.getCell(3, col);
    cell.value = g.label;
    if (g.span > 1) ws.mergeCells(3, col, 3, col + g.span - 1);
    for (let i = 0; i < g.span; i++) {
      const c = ws.getCell(3, col + i);
      c.fill = fill(g.tone ? GROUP_FILL[g.tone] : HEADER_FILL);
      c.font = { bold: true, color: { argb: g.tone === 'amber' ? 'FF000000' : 'FFFFFFFF' } };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
      c.border = BORDER;
    }
    col += g.span;
  }
  // row 4: the columns
  sheet.columns.forEach((c, i) => {
    const cell = ws.getCell(4, i + 1);
    cell.value = c.label;
    cell.fill = fill(c.tone ? GROUP_FILL[c.tone] : HEADER_FILL);
    cell.font = { bold: true, color: { argb: c.tone === 'amber' ? 'FF000000' : 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BORDER;
  });
  ws.getRow(4).height = 64;

  let row = HEADER_ROWS + 1;
  for (const b of sheet.blocks) {
    const first = row;
    for (const cells of b.rows) {
      ws.getCell(row, 1).value = b.number;
      ws.getCell(row, 2).value = b.keyword;
      cells.forEach((c, i) => {
        const cell = ws.getCell(row, i + 3);
        cell.value = cellValue(c);
        if (c.tone) {
          cell.fill = fill(TONE_FILL[c.tone]);
          if (c.tone === 'red') cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          if (c.tone === 'muted') cell.font = { color: { argb: 'FF7F7F7F' } };
        }
        if (c.link) cell.font = { color: { argb: 'FF1F4E9F' }, underline: true };
      });
      for (let i = 1; i <= width; i++) {
        const cell = ws.getCell(row, i);
        cell.border = BORDER;
        cell.alignment = { vertical: 'middle', horizontal: i === 2 || i === 10 ? 'left' : 'center', wrapText: i === 2 };
      }
      row += 1;
    }
    if (row - 1 > first) {
      ws.mergeCells(first, 1, row - 1, 1);
      ws.mergeCells(first, 2, row - 1, 2);
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
