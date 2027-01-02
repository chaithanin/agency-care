import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Every word the system shows or sends is English (owner, 2026-11-18) — screens, API messages, and
 * what goes out by LINE / Telegram / WhatsApp / WeCom / email / in-app notification.
 *
 * The sweep that day found Thai in string literals across 29 files of api/src, months after the
 * July English sweep: each one was added by a change that never asked the question. This test asks
 * it for every change: any string, template or regex literal in api/src that contains Thai fails,
 * unless it is on the list below with the reason it is data rather than the system's own words.
 *
 * Comments are not scanned — Thai comments are fine. Spec files are not scanned. The Thai baht sign
 * (U+0E3F) is a currency symbol, not Thai text, and is ignored. A literal that spells Thai with
 * \u escapes counts as Thai, so the check cannot be stepped around that way.
 */

const SRC = join(__dirname, '../../src');

/** Thai letters/marks/digits, without the baht sign. Built from char codes so this file is ASCII-safe. */
const THAI = new RegExp(
  '[' + String.fromCharCode(0x0e00) + '-' + String.fromCharCode(0x0e3e) +
  String.fromCharCode(0x0e40) + '-' + String.fromCharCode(0x0e7f) + ']',
);
const BS = String.fromCharCode(92);
/** \u0eXX or \u{eXX} written in source. */
const THAI_ESCAPE = new RegExp(BS + BS + 'u(0[eE][0-7][0-9a-fA-F]|' + BS + '{0*[eE][0-7][0-9a-fA-F]' + BS + '})');

interface Kept {
  /** Path under api/src, forward slashes. */
  file: string;
  /** A piece of the literal's text (after \u escapes are decoded) that identifies it. */
  snippet: string;
  /** How many literals in the file this entry covers (default 1). */
  count?: number;
  why: string;
}

/**
 * The Thai literals that stay, and why. Each is data that MATCHES Thai coming in (a user's typing,
 * Venio stage names, old database rows), a legal name, or a comment inside SQL — never words the
 * system says to anyone. Adding to this list needs the same kind of reason.
 */
const KEPT: Kept[] = [
  // Agency names are typed in Thai; the geocoder strips the Thai company suffixes and keeps Thai letters.
  { file: 'agency-location/geocode.util.ts', snippet: 'limited|', why: 'strips Thai company suffixes (จำกัด / บริษัท) from agency names before geocoding' },
  { file: 'agency-location/geocode.util.ts', snippet: 'a-z0-9', why: 'character range that keeps Thai letters when normalising agency names' },
  // The company's registered Thai name, printed on the promotion letter (field companyNameTh, env-overridable).
  { file: 'agency-promotion/promotion.constants.ts', snippet: 'ชัยธานิน', why: 'legal company name in Thai (companyNameTh)' },
  // The assistant pre-filter reads the QUESTION; people ask in Thai.
  { file: 'assistant/assistant.rules.ts', snippet: 'deal|deals', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'customer|customers', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'agenc(y|ies)', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'commission|payment', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'visit|visits|appointment', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'employee|staff', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'how many', why: 'matches Thai words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'อากาศ', why: 'Thai off-topic words in a user question' },
  { file: 'assistant/assistant.rules.ts', snippet: 'screen|page', why: 'matches Thai words in a user question' },
  // Phone numbers are stored as typed: "02-123-4567 ต่อ 12" is an extension.
  { file: 'calling/agency-phone-match.rules.ts', snippet: 'extn', why: 'strips a Thai-written phone extension from a stored number' },
  // Budgets are typed as "3-5 ล้าน" / "บาท".
  { file: 'common/budget-bands.ts', snippet: 'thb|baht', why: 'parses Thai unit words in a typed budget' },
  { file: 'common/budget-bands.ts', snippet: 'm|ล้าน', why: 'parses the Thai word for million in a typed budget' },
  // Deal stages arrive from Venio / manual entry in Thai; normStage maps them to English keys.
  { file: 'insights/insights.service.ts', snippet: 'won|sold', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'rent|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'cancel.*hold', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'wait.*money', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'lost|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'cancel|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: '3rd|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: '2nd|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: '1st|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'pending|', why: 'matches Thai Venio/manual stage names' },
  { file: 'insights/insights.service.ts', snippet: 'open|new', why: 'matches Thai Venio/manual stage names' },
  // A keyword a person TYPES into the LINE chat; still accepted alongside "bind".
  { file: 'notification/line-webhook.controller.ts', snippet: 'ผูก', why: 'LINE keyword a user types to bind their account' },
  { file: 'inbox/inbox.rules.ts', snippet: 'ผูก', why: 'the same LINE keyword: a command to the bot is not kept as a chat message' },
  // Comments inside SQL text sent to Postgres — comments, not output.
  { file: 'omnichannel/omnichannel-rollup.service.ts', snippet: 'respondio_channels', why: 'SQL comment inside a query' },
  { file: 'omnichannel/omnichannel-rollup.service.ts', snippet: 'expression index', why: 'SQL comment inside a query' },
  // One-time translation of old in-app notification rows: the Thai is what is MATCHED, by exact text / LIKE.
  { file: 'prisma/prisma.service.ts', snippet: 'Report ค้างเกินกำหนด', why: 'old row text matched by the boot translation' },
  { file: 'prisma/prisma.service.ts', snippet: 'มี Report ค้าง', why: 'old row text matched by the boot translation' },
  { file: 'prisma/prisma.service.ts', snippet: 'ยังไม่ได้สร้างแผนวันนี้', why: 'old row text matched by the boot translation' },
  { file: 'prisma/prisma.service.ts', snippet: 'Sales ยังไม่สร้างแผนวันนี้', why: 'old row text matched by the boot translation' },
  { file: 'prisma/prisma.service.ts', snippet: 'เรื่องถูกส่งต่อผู้จัดการ', why: 'old row text matched by the boot translation' },
  { file: 'prisma/prisma.service.ts', snippet: 'ดีลที่ต้องดูแลวันนี้', why: 'old row text matched by the boot translation' },
  { file: 'prisma/prisma.service.ts', snippet: "Tomorrow''s plan incomplete", why: 'old row text matched by the boot translation (LIKE)' },
  { file: 'prisma/prisma.service.ts', snippet: 'Please schedule your plans.', why: 'old row text matched by the boot translation (LIKE)' },
  // saleMark classifies activity titles and key activities that staff type in Thai.
  { file: 'scheduling/scheduling.service.ts', snippet: 'call|โทร|line|phone', count: 2, why: 'matches Thai words in typed activity titles' },
  { file: 'scheduling/scheduling.service.ts', snippet: 'bring|', why: 'matches Thai words in typed activity titles' },
  { file: 'scheduling/scheduling.service.ts', snippet: 'visit us|', why: 'matches Thai words in typed activity titles' },
  // What old task rows say, for the exact-match translation in prisma.service.ts (ensureEnglishTaskTexts).
  { file: 'task/task-texts.ts', snippet: 'ติดตามผลหลังเข้าเยี่ยม', why: 'old task text matched by the boot translation' },
  { file: 'task/task-texts.ts', snippet: 'Agency นี้', why: 'old task text matched by the boot translation' },
  { file: 'task/task-texts.ts', snippet: 'ขั้นที่', why: 'old task text matched by the boot translation' },
  // Mango prints these column headings in Thai; the parser finds its columns by them (owner, 2026-11-20).
  { file: 'agency-sales/mango-sales-report.parse.ts', snippet: 'สัดส่วนลูกค้า(โควตา)', why: "Mango export column heading, matched as data" },
  { file: 'agency-sales/mango-sales-report.parse.ts', snippet: 'สถานะห้อง', why: "Mango export column heading, matched as data" },
  { file: 'agency-sales/mango-sales-report.parse.ts', snippet: 'จำนวนเงินทั้งหมด (จอง สัญญา ดาวน์ โอน)', why: "Mango export column heading, matched as data" },
  { file: 'sales-holding/sales-holding.rules.ts', snippet: 'ต่างชาติ|foreign', why: "Mango's buyer kind (ลูกค้าต่างชาติ) in its sales report, matched as data" },
  { file: 'sales-holding/sales-holding.rules.ts', snippet: 'บริษัท|company', why: "Mango's buyer kind (บริษัทไทย) in its sales report, matched as data" },
  { file: 'sales-holding/sales-holding.rules.ts', snippet: 'ไทย|thai', why: "Mango's buyer kind (ลูกค้าไทย) in its sales report, matched as data" },
  // Mango commission import (2026-12-05): the Thai words Mango prints in headings, totals and dates, in one literal.
  { file: 'mango-commission/mango-commission.parse.ts', snippet: 'rate=', why: 'Thai words in Mango report headings, total lines and month names, matched as data' },
  // The online-lead rules (2026-12-10) read which language a customer speaks from what is recorded and what they wrote.
  { file: 'online-sale/lead-rules.rules.ts', snippet: 'ไทย', count: 2, why: 'a nationality typed in Thai on a customer, matched as data' },
  { file: 'online-sale/lead-rules.rules.ts', snippet: 'ก-', why: 'the range of Thai letters, to see that a customer wrote in Thai' },
  // Purchased unit (2026-12-09): a customer's name is matched with its title taken off, and names are typed in Thai.
  { file: 'office-visit/old-customer.rules.ts', snippet: 'madam|dr|khun', why: 'strips Thai name titles (นาย / นาง / นางสาว / คุณ) from a customer name before matching it' },
  // Online follow-up (2026-12-09, 53.jpg): a customer's location is typed in Thai as often as in English.
  { file: 'deals/online-follow-up.rules.ts', snippet: 'pattaya|bangkok', why: 'matches Pattaya and Bangkok written in Thai in a customer location typed by staff, as data' },
  // SEO ranking report (owner, 2026-12-31): the Thai keywords of the owner's file are Google search queries, asked of Search Console as written.
  { file: 'seo-ranking/seo-ranking.rules.ts', snippet: 'ที่พัก พัทยา', why: "the owner's 34 Thai SEO keywords (search queries, seeded once into seo_keywords), matched against Google's data" },
];

export interface ThaiLiteral { line: number; text: string }

const REGEX_PREV = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_KW = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do']);

function decodeEscapes(s: string): string {
  return s
    .replace(new RegExp(BS + BS + 'u' + BS + '{([0-9a-fA-F]+)' + BS + '}', 'g'), (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(new RegExp(BS + BS + 'u([0-9a-fA-F]{4})', 'g'), (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function hasThai(lit: string): boolean {
  return THAI.test(lit) || THAI_ESCAPE.test(lit);
}

/**
 * The string, template and regex literals in a TypeScript source that contain Thai. Comments are
 * skipped. A template literal is reported piece by piece (the text between its ${} holes).
 */
export function thaiLiterals(src: string): ThaiLiteral[] {
  const out: ThaiLiteral[] = [];
  const n = src.length;
  const tmplStack: number[] = [];
  let i = 0;
  let line = 1;
  let brace = 0;
  let lastSig = '';
  let lastWord = '';

  while (i < n) {
    const c = src[i];
    const nx = src[i + 1];
    if (c === '/' && nx === '/') {
      const j = src.indexOf('\n', i);
      i = j < 0 ? n : j;
      continue;
    }
    if (c === '/' && nx === '*') {
      let j = src.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      for (let k = i; k < j; k++) if (src[k] === '\n') line++;
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === BS ? 2 : 1;
      if (src[j] === c) {
        const lit = src.slice(i, j + 1);
        if (hasThai(lit)) out.push({ line, text: lit });
        i = j + 1;
        lastSig = 'a';
        lastWord = '';
        continue;
      }
      i++;
      continue;
    }
    if (c === '`' || (c === '}' && tmplStack.length && tmplStack[tmplStack.length - 1] === brace)) {
      if (c === '}') {
        tmplStack.pop();
        brace--;
      }
      const startLine = line;
      let j = i + 1;
      while (j < n) {
        if (src[j] === BS) { j += 2; continue; }
        if (src[j] === '`') break;
        if (src[j] === '$' && src[j + 1] === '{') break;
        if (src[j] === '\n') line++;
        j++;
      }
      const lit = src.slice(i, j + 1);
      if (hasThai(lit)) out.push({ line: startLine, text: lit });
      if (src[j] === '$') {
        brace++;
        tmplStack.push(brace);
        i = j + 2;
        lastSig = '{';
      } else {
        i = j + 1;
        lastSig = 'a';
      }
      continue;
    }
    if (c === '/' && (lastSig === '' || REGEX_PREV.has(lastSig) || REGEX_KW.has(lastWord))) {
      let j = i + 1;
      let inClass = false;
      let ok = false;
      while (j < n && src[j] !== '\n') {
        const ch = src[j];
        if (ch === BS) { j += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { ok = true; break; }
        j++;
      }
      if (ok) {
        j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        const lit = src.slice(i, j);
        if (hasThai(lit)) out.push({ line, text: lit });
        i = j;
        lastSig = 'a';
        continue;
      }
    }
    if (c === '\n') line++;
    if (c === '{') brace++;
    else if (c === '}') brace--;
    if (!/\s/.test(c)) {
      if (/[A-Za-z0-9_$]/.test(c)) {
        lastWord = lastSig === 'w' ? lastWord + c : c;
        lastSig = 'w';
      } else {
        lastSig = c;
        lastWord = '';
      }
    }
    i++;
  }
  return out;
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (p.endsWith('.ts') && !p.endsWith('.spec.ts')) acc.push(p);
  }
  return acc;
}

describe('the literal scanner (control)', () => {
  const th = (s: string) => s; // readability only
  it('finds Thai in a string, a template piece, a regex and an escaped string', () => {
    const src = [
      "const a = 'สวัสดี';",
      'const b = `Hello ${name} ครับ`;',
      'const c = /ลูกค้า|customer/i.test(x);',
      "const d = '" + BS + "u0e2a" + BS + "u0e27';",
    ].join('\n');
    const found = thaiLiterals(src);
    expect(found.map((f) => f.line)).toEqual([1, 2, 3, 4]);
    expect(found[1].text).toContain(th('ครับ'));
  });

  it('ignores Thai comments, the baht sign, and plain English', () => {
    const src = [
      '// แสดงผลเป็นภาษาไทย',
      '/* หมายเหตุ */ const total = `฿${n}`;',
      "const ok = 'English only'; const ratio = a / b / c;",
    ].join('\n');
    expect(thaiLiterals(src)).toEqual([]);
  });
});

describe('api/src has no Thai string literals outside the kept list', () => {
  const found: { file: string; line: number; text: string }[] = [];
  for (const p of walk(SRC)) {
    const src = readFileSync(p, 'utf8');
    if (!THAI.test(src) && !THAI_ESCAPE.test(src)) continue;
    const file = relative(SRC, p).split(sep).join('/');
    for (const l of thaiLiterals(src)) found.push({ file, line: l.line, text: decodeEscapes(l.text) });
  }

  it('every Thai literal is on the kept list (translate it, or add it with the reason it is data)', () => {
    const used = new Map<Kept, number>();
    const unexpected: string[] = [];
    for (const f of found) {
      const k = KEPT.find((e) => e.file === f.file && f.text.includes(e.snippet));
      if (!k) unexpected.push(`${f.file}:${f.line} ${f.text.slice(0, 120)}`);
      else used.set(k, (used.get(k) ?? 0) + 1);
    }
    expect(unexpected).toEqual([]);

    // The list stays exact: an entry that no longer matches, or matches more literals than it says,
    // is one that would let a new one through.
    const off = KEPT.filter((k) => (used.get(k) ?? 0) !== (k.count ?? 1))
      .map((k) => `${k.file} "${k.snippet}": expected ${k.count ?? 1}, found ${used.get(k) ?? 0}`);
    expect(off).toEqual([]);
  });

  it('control: the scan of api/src does see the kept literals', () => {
    expect(found.length).toBe(KEPT.reduce((s, k) => s + (k.count ?? 1), 0));
  });
});
