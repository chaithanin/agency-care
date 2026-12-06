import * as ExcelJS from 'exceljs';
import { tableRows } from '../agency-sales/mango-sales-report.parse';

/**
 * Reads a commission report exported from Mango (owner, 2026-12-05: "in all agency need to show the
 * commission amount, connected to the Mango report, to collect and pull the data history, and
 * collect day by day" - and, asked how the data should come in: "Export then import").
 *
 * No sample of the export was available when this was written, so nothing here assumes its exact
 * layout. What it does assume:
 *
 *  - It is a table with one heading row: Mango's own ".xls" (an HTML page holding a <table>, like
 *    its sales report), a real .xlsx, or a CSV. A heading cell spanning several columns with their
 *    names in the row below (Mango's "Project / plot / room" heading) is read the way the sales
 *    report reader reads it.
 *  - Each row that carries a commission amount is one commission line, with a date and the agent it
 *    is for (Mango's agent code, its name, or both).
 *
 * Columns are found by name. The names Mango is likely to print, English and Thai, are tried first
 * (`guessMapping`); the person importing sees what was picked and can pick other columns, and the
 * choice is remembered for the next import. A row with an amount that cannot be read - no date, a
 * date or amount that is not one - is never quietly dropped: it is listed, with its amount, and the
 * import says how much was left out.
 */

export class CommissionFileError extends Error {}

export const FIELDS = ['date', 'amount', 'agentCode', 'agentName', 'project', 'unit', 'customer', 'ref', 'note'] as const;
export type Field = (typeof FIELDS)[number];
/** Which heading each field is read from. */
export type Mapping = Partial<Record<Field, string>>;

export const FIELD_LABEL: Record<Field, string> = {
  date: 'Date',
  amount: 'Commission amount',
  agentCode: 'Agent code',
  agentName: 'Agent / agency name',
  project: 'Project',
  unit: 'Unit / room',
  customer: 'Customer',
  ref: 'Document / booking no.',
  note: 'Note',
};

/** A table as read from the file: every row, every cell as text. */
export type Grid = string[][];

export type CommissionRow = {
  /** The row's line in the file (1-based), for messages. */
  line: number;
  /** yyyy-mm-dd */
  date: string;
  /** satang, so a sum is exact */
  amountSatang: number;
  agentCode: string | null;
  agentName: string | null;
  project: string | null;
  unit: string | null;
  customer: string | null;
  ref: string | null;
  note: string | null;
};

export type SkippedRow = { line: number; why: string; amountSatang: number | null; text: string };

export type ParsedCommission = {
  headers: string[];
  mapping: Mapping;
  rows: CommissionRow[];
  skipped: SkippedRow[];
  from: string | null;
  to: string | null;
  totalSatang: number;
  /** The file's own grand total, when it prints one. */
  fileTotalSatang: number | null;
};

// ─── reading the file ─────────────────────────────────────────────────────────

const isXlsx = (b: Buffer) => b.length >= 2 && b[0] === 0x50 && b[1] === 0x4b; // "PK": a zip

/** Mango's HTML ".xls": rows as text, a spanning heading laid out with its names from the row below. */
export function gridFromHtml(html: string): Grid {
  const rows = tableRows(html);
  return rows.map((r) => r.flatMap((c) => [c.text, ...Array(Math.max(0, c.colspan - 1)).fill('')]));
}

/** Where the spanning headings are, so `headersAt` can take their names from the row below. */
function spansFromHtml(html: string): Array<Array<{ text: string; colspan: number }>> {
  return tableRows(html);
}

function cellToText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return String(Math.round(v * 1e6) / 1e6);
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as Array<{ text: string }>).map((t) => t.text).join('');
    if ('result' in o) return cellToText(o.result as ExcelJS.CellValue);
    if ('text' in o) return String(o.text ?? '');
    if ('error' in o) return '';
  }
  return String(v);
}

export async function gridFromXlsx(buf: Buffer): Promise<Grid> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new CommissionFileError('The file could not be opened as an Excel workbook.');
  }
  // the sheet with the most rows: an export may come with a cover sheet
  const sheet = [...wb.worksheets].sort((a, b) => b.actualRowCount - a.actualRowCount)[0];
  if (!sheet) throw new CommissionFileError('The workbook has no sheets.');
  const grid: Grid = [];
  sheet.eachRow({ includeEmpty: true }, (row, n) => {
    const cells: string[] = [];
    const vals = row.values as ExcelJS.CellValue[]; // 1-based
    for (let i = 1; i < vals.length; i++) cells.push(cellToText(vals[i]).replace(/\s+/g, ' ').trim());
    grid[n - 1] = cells;
  });
  for (let i = 0; i < grid.length; i++) if (!grid[i]) grid[i] = [];
  return grid;
}

/** CSV with a comma, semicolon or tab between cells, and "quoted" cells. */
export function gridFromCsv(text: string): Grid {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const grid: Grid = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); grid.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); grid.push(row); }
  return grid;
}

/** The file as rows of text, and (for Mango's HTML) the spanning headings. */
export async function readGrid(buf: Buffer): Promise<{ grid: Grid; spans: Array<Array<{ text: string; colspan: number }>> | null }> {
  if (!buf?.length) throw new CommissionFileError('Choose the commission report exported from Mango.');
  if (isXlsx(buf)) return { grid: await gridFromXlsx(buf), spans: null };
  const text = buf.toString('utf8').replace(/^﻿/, '');
  if (/<table\b/i.test(text)) return { grid: gridFromHtml(text), spans: spansFromHtml(text) };
  if (/^\s*<|\u0000/.test(text)) throw new CommissionFileError('This file is not a table. Upload the report exactly as Mango exported it (.xls), or an .xlsx or .csv.');
  return { grid: gridFromCsv(text), spans: null };
}

// ─── finding the columns ──────────────────────────────────────────────────────

/**
 * A heading reduced to letters and digits, lower case: "Sale Code (Agent)" -> "salecodeagent".
 * Marks are kept (\p{M}): Thai writes its vowels and tone marks as combining marks, and without
 * them "วันที่" would not be "วันที่".
 */
export const key = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}%]/gu, '');

const has = (k: string, words: string[]) => words.some((w) => k.includes(w));

/**
 * The Thai words a Mango report (or a person) prints in headings, totals and dates - matched as
 * data, never shown to anyone. Kept in ONE literal, split here, so the English-only guard
 * (test/i18n/no-thai-literals.spec.ts) lists it once with its reason.
 */
const TH: Record<string, string[]> = Object.fromEntries(
  'rate=อัตรา,เปอร์เซ็น;commission=คอม,ค่านายหน้า;sum=ยอด,จำนวน,บาท,สุทธิ;amountExact=จำนวนเงิน,ยอดเงิน,ยอดจ่าย;date=วันที่,วัน;paid=จ่าย,อนุมัติ;transfer=โอน;contract=สัญญา;book=จอง;notDate=หมดอายุ,เกิด;agentCode=รหัสตัวแทน,รหัสนายหน้า,รหัสเอเจน;code=รหัส;agent=ตัวแทน,นายหน้า,เอเจน;agentName=ชื่อตัวแทน,ชื่อนายหน้า;project=โครงการ;original=เดิม;status=สถานะ;type=ประเภท;unit=ห้อง,แปลง;customer=ลูกค้า,ผู้ซื้อ;share=สัดส่วน;rowNo=ลำดับ;ref=เลขที่,ใบ;note=หมายเหตุ,รายละเอียด;months=ม.ค.,ก.พ.,มี.ค.,เม.ย.,พ.ค.,มิ.ย.,ก.ค.,ส.ค.,ก.ย.,ต.ค.,พ.ย.,ธ.ค.;total=รวมทั้งสิ้น,รวมทั้งหมด,ยอดรวม,รวม;grand=ทั้งสิ้น,ทั้งหมด;currency=บาท'
    .split(';')
    .map((g) => { const [k, v] = g.split('='); return [k, v.split(',')]; }),
);

/**
 * How well a heading fits a field: 0 not at all, higher is better. Exact names Mango prints in its
 * other reports score highest; then words in English or Thai.
 */
export function fieldScore(field: Field, heading: string): number {
  const k = key(heading);
  if (!k) return 0;
  const isRate = has(k, ['%', 'rate', 'percent', ...TH.rate]);
  switch (field) {
    case 'amount':
      if (isRate) return 0;
      if (has(k, ['commission', 'brokerage', ...TH.commission])) return has(k, ['amount', 'baht', 'net', 'total', ...TH.sum]) ? 9 : 8;
      if (['amount', 'netamount', ...TH.amountExact].includes(k)) return 4;
      return 0;
    case 'date':
      if (!has(k, ['date', ...TH.date])) return 0;
      if (has(k, ['commission', 'pay', 'paid', 'approve', ...TH.commission, ...TH.paid])) return 9;
      if (has(k, ['transfer', ...TH.transfer])) return 7;
      if (has(k, ['contract', ...TH.contract])) return 6;
      if (has(k, ['book', ...TH.book])) return 5;
      if (has(k, ['expire', 'due', 'birth', ...TH.notDate])) return 1;
      return 4;
    case 'agentCode':
      if (k === 'salecodeagent') return 10;
      if (has(k, ['agentcode', 'agencycode', 'brokercode', ...TH.agentCode])) return 9;
      if (has(k, ['code', ...TH.code]) && has(k, ['agent', 'agency', 'broker', ...TH.agent])) return 8;
      return 0;
    case 'agentName':
      if (k === 'saleagent') return 10;
      if (has(k, ['code', 'commission', ...TH.code, ...TH.commission])) return 0;
      if (has(k, ['agentname', 'agencyname', 'brokername', ...TH.agentName])) return 9;
      if (has(k, ['agent', 'agency', 'broker', ...TH.agent])) return 7;
      return 0;
    case 'project':
      if (k === 'project' || TH.project.includes(k)) return 9;
      return has(k, ['project', ...TH.project]) && !has(k, ['code', ...TH.code]) ? 6 : 0;
    case 'unit':
      if (has(k, ['original', 'status', 'type', ...TH.original, ...TH.status, ...TH.type])) return 0;
      if (k === 'unitroom') return 10;
      return has(k, ['unit', 'room', ...TH.unit]) ? 7 : 0;
    case 'customer':
      if (has(k, ['type', 'code', ...TH.type, ...TH.share, ...TH.code])) return 0;
      return k === 'customername' ? 10 : has(k, ['customer', 'buyer', ...TH.customer]) ? 7 : 0;
    case 'ref':
      if (k === 'no' || TH.rowNo.includes(k)) return 0;
      return has(k, ['bookingno', 'documentno', 'docno', 'receiptno', 'invoice', 'reference', 'ref', ...TH.ref]) ? 7 : 0;
    case 'note':
      return has(k, ['remark', 'note', 'description', 'detail', ...TH.note]) ? 7 : 0;
  }
}

/** The best heading for each field, no heading used twice, strongest fits first. */
export function guessMapping(headers: string[]): Mapping {
  const pairs: Array<{ field: Field; heading: string; score: number }> = [];
  for (const f of FIELDS) for (const h of headers) {
    const s = fieldScore(f, h);
    if (s > 0) pairs.push({ field: f, heading: h, score: s });
  }
  pairs.sort((a, b) => b.score - a.score || FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field));
  const out: Mapping = {};
  const used = new Set<string>();
  for (const p of pairs) {
    if (out[p.field] || used.has(p.heading)) continue;
    out[p.field] = p.heading;
    used.add(p.heading);
  }
  return out;
}

/** What is still missing before the file can be read: a date, an amount, and the agent somehow. */
export function mappingProblem(m: Mapping, headers: string[]): string | null {
  const missing: string[] = [];
  if (!m.date) missing.push(FIELD_LABEL.date);
  if (!m.amount) missing.push(FIELD_LABEL.amount);
  if (!m.agentCode && !m.agentName) missing.push(`${FIELD_LABEL.agentCode} or ${FIELD_LABEL.agentName}`);
  if (missing.length) return `Choose the column for: ${missing.join(', ')}.`;
  const unknown = FIELDS.filter((f) => m[f] && !headers.includes(m[f] as string));
  if (unknown.length) return `This file has no column "${m[unknown[0]]}" (${FIELD_LABEL[unknown[0]]}). Choose it again.`;
  const picked = FIELDS.map((f) => m[f]).filter(Boolean) as string[];
  const twice = picked.find((h, i) => picked.indexOf(h) !== i);
  if (twice) return `"${twice}" is chosen for two things. Each column can be one thing.`;
  return null;
}

/**
 * The heading row: the first of the top 40 rows that names a commission amount and a date - or,
 * when columns were chosen by hand, the first row holding all of the chosen names.
 */
export function findHeaderRow(grid: Grid, chosen?: Mapping, spans: Array<Array<{ text: string; colspan: number }>> | null = null): number {
  const top = grid.slice(0, 40);
  if (chosen && Object.values(chosen).some(Boolean)) {
    const want = (Object.values(chosen).filter(Boolean) as string[]).map(key);
    const at = top.findIndex((r, i) => {
      const keys = new Set(headersAt(grid, i, spans).names.map(key));
      return want.every((w) => keys.has(w));
    });
    if (at >= 0) return at;
  }
  return top.findIndex((r) => r.some((c) => fieldScore('amount', c) >= 8) && r.some((c) => fieldScore('date', c) > 0));
}

/**
 * The column names at a heading row. A cell spanning n columns takes the n names in the row below
 * when that row is a sub-heading (shorter, and no dates or amounts in it) - Mango's "Project /
 * plot / room recommended" over "Project | Area / Building | Unit/Room". Blank or repeated names
 * are numbered so every column has its own name.
 */
export function headersAt(grid: Grid, at: number, spans: Array<Array<{ text: string; colspan: number }>> | null): { names: string[]; dataFrom: number } {
  let names: string[];
  let dataFrom = at + 1;
  const row = spans?.[at];
  const sub = spans?.[at + 1];
  const subIsHeading = !!sub && !!row && row.some((c) => c.colspan > 1)
    && sub.length < row.reduce((s, c) => s + c.colspan, 0)
    && sub.every((c) => !/^[\d,.\-/]+$/.test(c.text));
  if (row && subIsHeading) {
    const queue = sub.map((c) => c.text);
    names = [];
    for (const c of row) {
      if (c.colspan > 1) for (let i = 0; i < c.colspan; i++) names.push(queue.shift() || `${c.text} ${i + 1}`);
      else names.push(c.text);
    }
    dataFrom = at + 2;
  } else {
    names = [...(grid[at] ?? [])];
  }
  const seen = new Map<string, number>();
  names = names.map((n, i) => {
    const base = n.trim() || `Column ${i + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count > 1 ? `${base} (${count})` : base;
  });
  return { names, dataFrom };
}

// ─── reading the values ───────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  ...Object.fromEntries(TH.months.map((m, i) => [m, i + 1])),
};

function ymd(y: number, m: number, d: number): string | null {
  if (y >= 2400) y -= 543; // Buddhist year
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * A date as Mango or Excel writes it: 31/12/2026 (day first, as Mango does), 2026-12-31, 31-12-2026,
 * 31.12.2026, 31 Dec 2026, 31 ธ.ค. 2569; a time after it is ignored; a Buddhist year is converted.
 * Null when it is not a date.
 */
export function readDate(value: string): string | null {
  const v = value.trim().split(/\s+(?=\d{1,2}:\d{2})/)[0].replace(/T.*$/, '');
  if (!v) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3}[A-Za-z]*|[\p{Script=Thai}.]+)[\s-]+(\d{2}|\d{4})$/u.exec(v);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 3)] ?? MONTHS[m[2]];
    return mon ? ymd(+m[3], mon, +m[1]) : null;
  }
  return null;
}

/** Thousands commas, spaces, the baht sign and the word for baht, dropped before reading an amount. */
const CURRENCY = new RegExp(`[,\\s฿]|THB|${TH.currency.join('|')}`, 'gi');

/**
 * An amount in satang: "12,500.00", "฿12,500", "12500 บาท", "(1,000.00)" and "-1,000" are minus.
 * Null for a blank cell; NaN for text that is not an amount.
 */
export function readAmount(value: string): number | null {
  let v = value.replace(CURRENCY, '');
  if (!v || v === '-') return null;
  let minus = false;
  if (/^\(.*\)$/.test(v)) { minus = true; v = v.slice(1, -1); }
  if (v.startsWith('-')) { minus = !minus; v = v.slice(1); }
  if (!/^\d+(\.\d+)?$/.test(v)) return NaN;
  const n = Math.round(Number(v) * 100);
  return minus ? -n : n;
}

// English words end at a word boundary; Thai has no spaces between words, so it is matched as a prefix
const TOTAL_LINE = new RegExp(`^(?:(?:grand\\s*total|total|sum)\\b|(?:${TH.total.join('|')}))`, 'i');
const GRAND_TOTAL = new RegExp(`grand|${TH.grand.join('|')}`, 'i');
const blank = (s: string | undefined) => (s && s.trim() ? s.trim() : null);

/** Satang the rows may differ from the file's own total: half a satang of rounding per row. */
const tolerance = (rows: number) => Math.max(1, Math.ceil(rows / 2));

/**
 * The commission lines in a file, read with `mapping` - the columns the person chose, or the ones
 * guessed when none were. Throws only when the file cannot be read as a table at all; anything else
 * comes back as a problem to show (`mappingProblem`) or a skipped row.
 */
export async function parseCommissionFile(buf: Buffer, chosen?: Mapping): Promise<ParsedCommission & { problem: string | null }> {
  const { grid, spans } = await readGrid(buf);
  const want = (chosen ? Object.values(chosen).filter(Boolean) : []) as string[];
  // columns chosen before (remembered from the last import) are used when this file has them all;
  // a file laid out differently is read afresh rather than refused
  let at = -1;
  let useChosen = false;
  if (want.length) {
    const wantKeys = want.map(key);
    at = grid.slice(0, 40).findIndex((_, i) => {
      const keys = new Set(headersAt(grid, i, spans).names.map(key));
      return wantKeys.every((w) => keys.has(w));
    });
    useChosen = at >= 0;
  }
  if (at < 0) at = findHeaderRow(grid, undefined, spans);
  if (at < 0) {
    // nothing recognisable: offer the first row with some text as the heading, to choose columns from
    const first = grid.findIndex((r) => r.filter((c) => c.trim()).length >= 2);
    if (first < 0) throw new CommissionFileError('The file has no table in it.');
    const { names } = headersAt(grid, first, spans);
    const guess = guessMapping(names);
    return {
      headers: names, mapping: guess, rows: [], skipped: [], from: null, to: null, totalSatang: 0, fileTotalSatang: null,
      problem: mappingProblem(guess, names) ?? 'Check the columns below, then read the file with them.',
    };
  }
  const { names, dataFrom } = headersAt(grid, at, spans);
  const mapping: Mapping = useChosen
    ? Object.fromEntries(FIELDS.filter((f) => chosen?.[f]).map((f) => [f, names.find((n) => key(n) === key(chosen?.[f])) ?? chosen?.[f]]))
    : guessMapping(names);
  const problem = mappingProblem(mapping, names);
  if (problem) return { headers: names, mapping, rows: [], skipped: [], from: null, to: null, totalSatang: 0, fileTotalSatang: null, problem };

  const col = Object.fromEntries(FIELDS.map((f) => [f, mapping[f] ? names.indexOf(mapping[f] as string) : -1])) as Record<Field, number>;
  const rows: CommissionRow[] = [];
  const skipped: SkippedRow[] = [];
  let fileTotalSatang: number | null = null;

  for (let i = dataFrom; i < grid.length; i++) {
    const r = grid[i] ?? [];
    const get = (f: Field) => (col[f] >= 0 ? (r[col[f]] ?? '').trim() : '');
    const line = i + 1;
    const firstText = r.find((c) => c.trim())?.trim() ?? '';
    const rawAmount = get('amount');
    // a total line: starts with "Total" / "รวม" and has no date - so an agency called "Total
    // Property Co." on a dated line is still a commission line
    if (TOTAL_LINE.test(firstText) && !readDate(get('date'))) {
      // the file's own total: the grand total if it prints one, else the last total line
      const a = readAmount(rawAmount);
      if (a !== null && !Number.isNaN(a) && (GRAND_TOTAL.test(firstText) || fileTotalSatang === null)) fileTotalSatang = a;
      continue;
    }
    if (!rawAmount) continue; // a group heading, a blank line: not a commission line
    const amount = readAmount(rawAmount);
    const text = r.filter((c) => c.trim()).slice(0, 6).join(' · ').slice(0, 160);
    if (amount === null) continue;
    if (Number.isNaN(amount)) { skipped.push({ line, why: `the amount "${rawAmount}" is not a number`, amountSatang: null, text }); continue; }
    if (amount === 0) continue;
    const rawDate = get('date');
    const date = readDate(rawDate);
    if (!date) {
      skipped.push({ line, why: rawDate ? `the date "${rawDate}" is not a date` : 'no date', amountSatang: amount, text });
      continue;
    }
    rows.push({
      line, date, amountSatang: amount,
      agentCode: blank(get('agentCode')), agentName: blank(get('agentName')),
      project: blank(get('project')), unit: blank(get('unit')), customer: blank(get('customer')),
      ref: blank(get('ref')), note: blank(get('note')),
    });
  }

  const totalSatang = rows.reduce((s, x) => s + x.amountSatang, 0);
  const dates = rows.map((x) => x.date).sort();
  return {
    headers: names, mapping, rows, skipped,
    from: dates[0] ?? null, to: dates[dates.length - 1] ?? null,
    totalSatang, fileTotalSatang, problem: null,
  };
}

/**
 * Whether the file's own total agrees with the rows read - counting the skipped rows, which are in
 * the file's total too. A file cut short has rows missing and a total that no longer agrees.
 */
export function totalMismatch(p: Pick<ParsedCommission, 'rows' | 'skipped' | 'totalSatang' | 'fileTotalSatang'>): string | null {
  if (p.fileTotalSatang == null) return null;
  const all = p.totalSatang + p.skipped.reduce((s, x) => s + (x.amountSatang ?? 0), 0);
  if (Math.abs(all - p.fileTotalSatang) <= tolerance(p.rows.length + p.skipped.length)) return null;
  return `The rows add up to ${(all / 100).toFixed(2)} but the file's total says ${(p.fileTotalSatang / 100).toFixed(2)}. Rows may be missing - export the whole report again.`;
}
