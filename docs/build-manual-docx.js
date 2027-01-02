/**
 * Generates docs/Agency-Care-Manual.docx — every book in one Word file.
 *
 * Run from the repository root:  node docs/build-manual-docx.js
 * `docx` is installed globally on this machine, so:  NODE_PATH="$(npm root -g)" node docs/...
 *
 * ── Why it is generated rather than converted (owner, 2026-10-27: "ขอรวมทุกเล่มเป็น docx") ──────
 *
 * The obvious route would be to convert the five HTML books. There is no pandoc and no LibreOffice
 * on this machine, and converting HTML would in any case produce a document whose headings are
 * `<h2>` tags rather than Word headings — so no navigation pane, no table of contents, and tables
 * that reflow badly.
 *
 * So this builds the Word file from the SAME two data modules the HTML books use:
 *
 *   docs/module-data.js   what every screen is for (shared with the Module Reference)
 *   docs/menu-data.js     the three menus, read out of Layout.tsx with one brace-balanced parser
 *
 * which means the Word edition cannot say something different from the HTML edition, and both move
 * when the menu moves.
 *
 * Six parts, in reading order: the system overview, one part per audience, then the full module
 * reference as the back-of-book index.
 */
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, TableOfContents,
  HeadingLevel, AlignmentType, WidthType, ShadingType, BorderStyle, LevelFormat, PageBreak,
  Header, Footer, PageNumber,
} = require('docx');
const { GROUPS, OTHER, ADDRESS_ONLY } = require('./module-data');
const { managerGroups, closerGroups, managerOnlyGroups, salesNav, staffNav, ADMIN_ONLY, COUNT } = require('./menu-data');

const OUT = path.join(__dirname, 'Agency-Care-Manual.docx');

// ── US Letter, 1in margins. docx-js defaults to A4, which is not what these print on. ──────────
const PAGE = { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } };
const CONTENT_W = 9360;                 // 12240 - 2x1440
const COLS = [2300, 5260, 1800];        // sums to CONTENT_W, enforced by a test

// ── the descriptions are HTML; Word wants text ─────────────────────────────────────────────────

/**
 * Strip the markup and decode the entities the HTML books rely on.
 *
 * The shared descriptions legitimately contain `<b>`, `&amp;`, `&apos;` and `&deg;` because their
 * first consumer is a web page. Passing them to Word unchanged prints the tags, which is how a
 * generated document starts looking machine-made.
 */
function text(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#8217;|&rsquo;/g, '’')
    .replace(/&deg;/g, '°')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** path -> { desc, access }, from the one list both editions read. */
const BY_PATH = new Map();
for (const [, , , rows] of GROUPS) {
  for (const [, p, desc, access] of rows) if (!BY_PATH.has(p)) BY_PATH.set(p, { desc, access: access || '' });
}
for (const [, rows] of OTHER) {
  for (const [, p, desc] of rows) if (!BY_PATH.has(p)) BY_PATH.set(p, { desc, access: '' });
}
for (const [, p, desc, access] of ADDRESS_ONLY[2]) if (!BY_PATH.has(p)) BY_PATH.set(p, { desc, access: access || '' });
const BLURB = new Map(GROUPS.map(([label, , blurb]) => [label, blurb]));

// ── building blocks ────────────────────────────────────────────────────────────────────────────

const B = { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' };
const BORDERS = { top: B, bottom: B, left: B, right: B };
const MARGINS = { top: 80, bottom: 80, left: 120, right: 120 };

const para = (t, opts = {}) => new Paragraph({ children: [new TextRun({ text: t, ...opts.run })], ...opts.p });

const cell = (children, i, opts = {}) => new TableCell({
  borders: BORDERS,
  width: { size: COLS[i], type: WidthType.DXA },
  margins: MARGINS,
  ...(opts.fill ? { shading: { fill: opts.fill, type: ShadingType.CLEAR } } : {}),
  children,
});

function screenTable(rows) {
  const head = new TableRow({
    tableHeader: true,
    children: ['Screen', 'What it is for', 'Access'].map((h, i) => cell(
      [para(h, { run: { bold: true, color: 'FFFFFF', size: 18 } })], i, { fill: '1E3A5F' },
    )),
  });
  const body = rows.map(({ label, to, adminOnly }) => {
    const hit = BY_PATH.get(to);
    const access = [adminOnly ? 'Administrator only' : '', hit?.access || ''].filter(Boolean).join(' · ');
    return new TableRow({
      children: [
        cell([
          // through text() as well as the description: the LABELS carry HTML entities too
          // ("Rules &amp; Regulations"), and Word printed them literally until this was added
          para(text(label), { run: { bold: true, size: 18 } }),
          para(to, { run: { size: 16, color: '6B7280', font: 'Consolas' } }),
        ], 0),
        cell([para(text(hit?.desc) || 'See the step-by-step book.', { run: { size: 18 } })], 1),
        cell([para(access || '—', { run: { size: 18 } })], 2),
      ],
    });
  });
  return new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: COLS,
    rows: [head, ...body],
  });
}

// Headings go through text() too — group labels such as "Requests &amp; Documents" come from the
// same HTML-first list, and an entity in a heading also lands in the table of contents.
const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text(t))], pageBreakBefore: true });
const h2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text(t))] });
const lead = (t) => para(text(t), { run: { italics: true, color: '4B5563', size: 20 }, p: { spacing: { after: 160 } } });
const bullet = (t) => new Paragraph({ numbering: { reference: 'dots', level: 0 }, children: [new TextRun({ text: text(t), size: 20 })] });

/** The access model: the same four facts every book needs, and the thing most often got wrong. */
const ACCESS_MODEL = [
  h2('How access is decided'),
  bullet('Role is permanent and is what the server decides every permission from: manager, super_admin, admin, closer, sales, hr, marketing, staff, read_only, agency_user.'),
  bullet('Active role is the role switcher - a view, set per session. It never grants anything the permanent role does not already have, and the server ignores it.'),
  bullet('Position is a different field again: Sales, Closer, Online Sale, Agency Support, Agency Support Manager, Businessman. It decides who appears in which report and who may hand work to somebody else - not what the API allows.'),
  bullet('agency_user is an account outside the company. It reaches none of the internal menu.'),
  bullet('Exporting, printing, downloading files and copying data out are for Admin and Super admin accounts only (since 2027-01-01), managers included. Everyone else sees no Export, Print, Download or Copy buttons and opens files on screen only; typing and pasting into a form box still work.'),
  para('A permission question is answered by the permanent role. "It works for me when I switch roles" is the single most common false explanation of a 403 in this application.',
    { run: { size: 18, color: '6B7280' }, p: { spacing: { before: 120, after: 160 } } }),
];

// ── the document ───────────────────────────────────────────────────────────────────────────────

const grouped = new Set(managerGroups.flatMap((g) => g.items.map((i) => i.to)));
const onlyOn = (nav) => [...new Map(nav.filter((i) => !grouped.has(i.to)).map((i) => [i.to, i])).values()];

const children = [
  // title page
  para('Agency Care', { run: { size: 56, bold: true, color: '1E3A5F' }, p: { alignment: AlignmentType.CENTER, spacing: { before: 2400, after: 120 } } }),
  para('User Manual - all books in one volume', { run: { size: 28, color: '4B5563' }, p: { alignment: AlignmentType.CENTER } }),
  para(`Generated from the application on ${new Date().toISOString().slice(0, 10)}`,
    { run: { size: 20, color: '6B7280' }, p: { alignment: AlignmentType.CENTER, spacing: { before: 400 } } }),
  para(`${COUNT.MANAGER} screens on the grouped menu · ${salesNav.length} on the sales menu · ${staffNav.length} on the HR & Marketing menu`,
    { run: { size: 20, color: '6B7280' }, p: { alignment: AlignmentType.CENTER } }),
  new Paragraph({ children: [new PageBreak()] }),

  h2('Contents'),
  new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),

  // Part 1 - system overview
  h1('Part 1 - System Overview'),
  lead('What Agency Care contains, who may see which part of it, and what every screen is for.'),
  h2('Who sees what'),
  new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: [2600, 4960, 1800],
    rows: [
      new TableRow({
        tableHeader: true,
        children: ['Audience', 'Menu', 'Screens'].map((h, i) => new TableCell({
          borders: BORDERS, width: { size: [2600, 4960, 1800][i], type: WidthType.DXA }, margins: MARGINS,
          shading: { fill: '1E3A5F', type: ShadingType.CLEAR },
          children: [para(h, { run: { bold: true, color: 'FFFFFF', size: 18 } })],
        })),
      }),
      ...[
        ['Administrator (admin, super_admin, manager)', 'The grouped menu, including every administrator-only screen', String(COUNT.MANAGER)],
        ['Closer (closer)', `The same grouped menu, without the ${ADMIN_ONLY.length} administrator-only screens and without the ${managerOnlyGroups.map((g) => g.label).join(', ')} groups`, String(COUNT.CLOSER)],
        ['Sales (sales, staff)', 'A flat menu of the screens a seller works in', String(salesNav.length)],
        ['HR & Marketing (hr, marketing)', 'A flat menu of their own', String(staffNav.length)],
      ].map((r) => new TableRow({
        children: r.map((v, i) => new TableCell({
          borders: BORDERS, width: { size: [2600, 4960, 1800][i], type: WidthType.DXA }, margins: MARGINS,
          children: [para(v, { run: { size: 18, bold: i === 0 } })],
        })),
      })),
    ],
  }),
  ...ACCESS_MODEL,
  ...managerGroups.flatMap((g) => [h2(g.label), ...(BLURB.get(g.label) ? [lead(BLURB.get(g.label))] : []), screenTable(g.items)]),
  ...(onlyOn(salesNav).length ? [h2('Sales menu only'), lead('Screens the grouped menu does not offer.'), screenTable(onlyOn(salesNav))] : []),
  ...(onlyOn(staffNav).length ? [h2('HR & Marketing menu only'), lead('Screens on the staff menu alone.'), screenTable(onlyOn(staffNav))] : []),

  // Part 2 - administrator
  h1('Part 2 - For the Administrator'),
  lead('Every screen an administrator can reach, including the ones nobody else can.'),
  h2(`Yours alone - ${ADMIN_ONLY.length} screens`),
  screenTable(ADMIN_ONLY),
  ...managerGroups.flatMap((g) => [h2(g.label), screenTable(g.items)]),

  // Part 3 - closer (a manager sees the administrator's menu, Part 2)
  h1('Part 3 - For the Closer'),
  lead('The grouped menu as a closer sees it. A manager sees the whole menu, administrator-only screens included: that is Part 2. What a closer does not see is listed at the end, so a refusal is never a mystery.'),
  ...closerGroups.flatMap((g) => [h2(g.label), screenTable(g.items)]),
  h2('Groups for managers'),
  lead(`Not in a closer's menu: ${managerOnlyGroups.map((g) => g.label).join(', ')}. Shown to managers and administrators, and to staff whose position is Agency Support Manager or Businessman.`),
  screenTable(managerOnlyGroups.flatMap((g) => g.items)),
  h2('Not available to you'),
  lead('Administrator only.'),
  screenTable(ADMIN_ONLY),

  // Part 4 - sales
  h1('Part 4 - For Sales'),
  lead('Your menu, in the order it appears on your screen.'),
  screenTable(salesNav),

  // Part 5 - HR & marketing
  h1('Part 5 - For HR and Marketing'),
  lead('Accounts with role hr or marketing get a menu of their own.'),
  screenTable(staffNav),

  // Part 6 - the full reference
  h1('Part 6 - Module Reference'),
  lead('Every destination in the application, by menu group. The back-of-book index.'),
  ...GROUPS.flatMap(([label, , blurb, rows]) => [
    h2(label),
    ...(blurb ? [lead(blurb)] : []),
    screenTable(rows.map(([l, to]) => ({ label: l, to, adminOnly: false }))),
  ]),
  ...OTHER.flatMap(([label, rows]) => [
    h2(label),
    screenTable(rows.map(([l, to]) => ({ label: l, to, adminOnly: false }))),
  ]),
  // screens on no menu (owner, 2026-11-28): documented, not added to a menu, not deleted
  h2(ADDRESS_ONLY[0]),
  lead(ADDRESS_ONLY[1]),
  screenTable(ADDRESS_ONLY[2].map(([l, to]) => ({ label: l, to, adminOnly: false }))),
];

const doc = new Document({
  styles: {
    default: { document: { run: { font: 'Arial', size: 22 } } },
    paragraphStyles: [
      {
        id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { size: 34, bold: true, font: 'Arial', color: '1E3A5F' },
        paragraph: { spacing: { before: 320, after: 200 }, outlineLevel: 0 },
      },
      {
        id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { size: 26, bold: true, font: 'Arial', color: '1E3A5F' },
        paragraph: { spacing: { before: 260, after: 140 }, outlineLevel: 1 },
      },
    ],
  },
  numbering: {
    config: [{
      reference: 'dots',
      levels: [{
        level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 720, hanging: 360 } } },
      }],
    }],
  },
  sections: [{
    properties: { page: PAGE },
    headers: { default: new Header({ children: [para('Agency Care - User Manual', { run: { size: 16, color: '9CA3AF' } })] }) },
    footers: {
      default: new Footer({
        children: [new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '9CA3AF' })],
        })],
      }),
    },
    children,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  const tables = children.filter((c) => c instanceof Table).length;
  console.log(`wrote ${OUT} - ${(buf.length / 1024).toFixed(0)} KB, ${tables} tables,`
    + ` ${children.filter((c) => c instanceof Paragraph).length} paragraphs`);
  console.log(`  parts: 6 · manager ${COUNT.MANAGER} / closer ${COUNT.CLOSER} / sales ${salesNav.length} / staff ${staffNav.length}`
    + ` · reference ${GROUPS.reduce((n, g) => n + g[3].length, 0) + OTHER.reduce((n, g) => n + g[1].length, 0)} destinations + ${ADDRESS_ONLY[2].length} by address only`);
  const bad = COLS.reduce((a, b) => a + b, 0) !== CONTENT_W;
  if (bad) { console.error('COLUMN WIDTHS DO NOT SUM TO THE CONTENT WIDTH'); process.exit(1); }
});
