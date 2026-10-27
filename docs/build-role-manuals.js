/**
 * Generates the role manuals — one book per audience, from the application itself.
 *
 * Run from the repository root:  node docs/build-role-manuals.js
 *
 *   manual-1-system.html   System overview: the access model and every menu group
 *   manual-2-admin.html    Administrator
 *   manual-3-manager.html  Manager & Closer
 *   manual-4-sales.html    Sales
 *   manual-6-staff.html    HR & Marketing
 *
 * ── Why these are generated (owner, 2026-10-27: "เขียนเล่ม role ใหม่ด้วย") ──────────────────────
 *
 * The hand-written editions were last touched on 2026-07-15. By the time anybody looked, 757
 * commits had landed and nothing inside the books could show it: a reader could only discover the
 * gap by looking for a page and not finding it. Rewriting them by hand would buy another three
 * months and then repeat.
 *
 * So these read the menu out of `web/src/components/Layout.tsx` — the same source the Module
 * Reference uses — and take each destination's description from `docs/module-data.js`, shared with
 * that book. Two consequences worth stating:
 *
 *   · A page added to a role's menu appears in that role's manual on the next run. It cannot be
 *     silently missing, and `api/test/web/role-manuals.spec.ts` fails if the books are stale.
 *   · The books cannot disagree with each other or with the Module Reference about what a page is
 *     for, because there is one copy of that sentence.
 *
 * What they deliberately do NOT contain is step-by-step instruction ("click here, then there").
 * That is `manual-howto-stepbystep.html`, it is written by hand because it has to be, and it is
 * linked from each book rather than duplicated into it.
 *
 * ── Language ───────────────────────────────────────────────────────────────────────────────────
 *
 * English, like the application and like the Module Reference. The 2026-07 editions were Thai; the
 * app's UI is English-only by the owner's decision, and a manual in a different language from the
 * screen it describes makes the reader translate every label back.
 */
const fs = require('fs');
const path = require('path');
const { GROUPS, OTHER } = require('./module-data');

const DOCS = __dirname;
const LAYOUT = fs.readFileSync(path.join(DOCS, '..', 'web', 'src', 'components', 'Layout.tsx'), 'utf8');
const I18N = fs.readFileSync(path.join(DOCS, '..', 'web', 'src', 'i18n.tsx'), 'utf8');

/** The manuals share one stylesheet; take it from the English edition, as manual 5 does. */
const SIBLING = fs.readFileSync(path.join(DOCS, 'manual-combined-en.html'), 'utf8');
const STYLE = SIBLING.slice(SIBLING.indexOf('<style>'), SIBLING.indexOf('</style>') + 8);

// ── reading the menu ───────────────────────────────────────────────────────────────────────────

/**
 * English for a `t('nav.x')` label.
 *
 * i18n.tsx holds Thai first and English second, so the LAST match for a key is the English one.
 * Taking the first would put Thai labels in an English book.
 */
function english(key) {
  const hits = [...I18N.matchAll(new RegExp(`'${key.replace('.', '\\.')}': '([^']*)'`, 'g'))];
  return hits.length ? hits[hits.length - 1][1] : key;
}

/**
 * Pull `{ to: '…', label: …, … }` objects out of a slice of the menu.
 *
 * Brace-balanced rather than `[^}]*`, because several entries carry a nested object — `sx={{ color:
 * '#06C755' }}` on LINE Rich Menu. A non-nesting match stops at the first `}` and loses everything
 * after it on that line, which is how a first draft of this reported 5 admin-only entries instead
 * of 6. The missing one was Audit's neighbour: exactly the sort of error that would have published
 * a manual telling closers they can reach a page they cannot.
 */
function items(src) {
  const out = [];
  const re = /\{ to: '([^']+)',/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 0;
    let end = m.index;
    for (let i = m.index; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const body = src.slice(m.index, end);
    const lab = /label: t\('([^']+)'\)/.exec(body) || /label: '([^']*)'/.exec(body);
    out.push({
      to: m[1],
      label: body.includes("label: t('") ? english(lab[1]) : (lab ? lab[1] : m[1]),
      adminOnly: /adminOnly: true/.test(body),
    });
    re.lastIndex = end;
  }
  return out;
}

function between(from, to) {
  const a = LAYOUT.indexOf(from);
  if (a < 0) throw new Error(`Layout.tsx no longer contains ${from} — the generator must be updated`);
  const b = to ? LAYOUT.indexOf(to, a) : LAYOUT.length;
  return LAYOUT.slice(a, b);
}

const MG = between('const managerGroups = [', 'const salesNav');
const managerGroups = (() => {
  const heads = [...MG.matchAll(/\{ key: '([^']+)', label: '([^']+)', items: \[/g)];
  return heads.map((h, i) => ({
    key: h[1],
    label: h[2],
    items: items(MG.slice(h.index + h[0].length, i + 1 < heads.length ? heads[i + 1].index : MG.length)),
  }));
})();
const salesNav = items(between('const salesNav = [', 'const staffNav'));
const staffNav = items(between('const staffNav = [', 'const navItems'));

// ── descriptions, shared with the Module Reference ─────────────────────────────────────────────

/** path → { desc, access } from the one list both books read. */
const BY_PATH = new Map();
for (const [, , , rows] of GROUPS) {
  for (const [, p, desc, access] of rows) if (!BY_PATH.has(p)) BY_PATH.set(p, { desc, access: access || '' });
}
for (const [, rows] of OTHER) {
  for (const [, p, desc] of rows) if (!BY_PATH.has(p)) BY_PATH.set(p, { desc, access: '' });
}
/** Group blurbs, keyed by the group label, so a book can introduce a section in the same words. */
const BLURB = new Map(GROUPS.map(([label, , blurb]) => [label, blurb]));

const esc = (s) => String(s ?? '').replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;');

/** Every menu path with no description — printed at the end of a run instead of quietly skipped. */
const undescribed = new Set();
function describe(p) {
  const hit = BY_PATH.get(p);
  if (!hit || !hit.desc) { undescribed.add(p); return ''; }
  return hit.desc;
}

// ── rendering ──────────────────────────────────────────────────────────────────────────────────

function table(rows) {
  const body = rows.map(({ label, to, adminOnly }) => {
    const d = describe(to);
    const acc = BY_PATH.get(to)?.access || '';
    const notes = [adminOnly ? 'Administrator only' : '', acc].filter(Boolean).join(' · ');
    return `<tr><td><b>${esc(label)}</b><br><code>${esc(to)}</code></td>`
      + `<td>${d ? esc(d) : '<span class="badge">see the step-by-step book</span>'}</td>`
      + `<td>${esc(notes) || '—'}</td></tr>`;
  }).join('\n');
  return `<table class="tbl"><thead><tr><th style="width:22%">Screen</th><th>What it is for</th>`
    + `<th style="width:18%">Access</th></tr></thead><tbody>\n${body}\n</tbody></table>`;
}

function section(num, title, sub, html) {
  return `<section><div class="wrap">
  <h2><span class="num">${String(num).padStart(2, '0')}</span>${esc(title)}</h2>
  ${sub ? `<p class="section-sub">${esc(sub)}</p>` : ''}
  ${html}
</div></section>`;
}

function page({ file, title, h1, lead, body, counted }) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agency Care — ${esc(title)}</title>
${STYLE}
</head>
<body>
<header><div class="wrap">
  <h1>${esc(h1)}</h1>
  <p>${esc(lead)}</p>
</div></header>

${section(0, 'How to read this book', 'Generated from the application, so it cannot describe a screen the app does not have.', `
  <div class="card"><ul class="tick">
    <li>Every screen below is one this role's own menu can reach — read out of the menu itself, not from a list kept by hand.</li>
    <li><b>What it is for</b> is the same sentence the Module Reference uses, taken from what the page states on screen. One copy, so the books cannot disagree.</li>
    <li><b>Access</b> names a restriction tighter than this role's own. Nothing here grants anything; the server decides.</li>
    <li>Step-by-step instructions are not repeated here — they live in the step-by-step book, which is written by hand because it has to be.</li>
  </ul></div>
  <div class="note">Paths are the real routes. Regenerate with <code>node docs/build-role-manuals.js</code> after changing the menu.</div>
`)}

${body}

<footer><div class="wrap">
  Agency Care — ${esc(title)} · ${counted} screens · generated from the application menu on ${new Date().toISOString().slice(0, 10)}.
</div></footer>
</body>
</html>
`;
  fs.writeFileSync(path.join(DOCS, file), html, 'utf8');
  return { file, counted };
}

// ── the five books ─────────────────────────────────────────────────────────────────────────────

/**
 * The administrator-only screens, deduplicated by path.
 *
 * Commission is reachable from two groups — Sales and Requests & Documents — and is marked
 * administrator-only in both, so a flat list prints it twice and reads as two different screens.
 * The per-group tables below keep both entries, which is correct there: the menu really does offer
 * it in two places, and the Module Reference says so too.
 */
const ADMIN_ONLY = [...new Map(
  managerGroups.flatMap((g) => g.items.filter((i) => i.adminOnly)).map((i) => [i.to, i]),
).values()];

/**
 * Screen counts, computed once because the books must agree.
 *
 * `CLOSER` is counted by FILTERING the menu, not by subtracting `ADMIN_ONLY.length`. Commission is
 * administrator-only in two groups, so it is one screen but two menu entries: subtracting the
 * deduplicated list said 73 in Book 1 while Book 3 counted its own tables and said 72. Two
 * generated books disagreeing by one is worse than a hand-written mistake, because the reader has
 * no reason to doubt either.
 */
const COUNT = {
  MANAGER: managerGroups.reduce((n, g) => n + g.items.length, 0),
  CLOSER: managerGroups.reduce((n, g) => n + g.items.filter((i) => !i.adminOnly).length, 0),
};

/** The access model, in one place, because all five books need it and it is the thing most often got wrong. */
const ACCESS_MODEL = `
  <div class="card"><ul class="tick">
    <li><b>Role</b> is permanent and is what the server decides every permission from: <code>manager</code>, <code>super_admin</code>, <code>admin</code>, <code>closer</code>, <code>sales</code>, <code>hr</code>, <code>marketing</code>, <code>staff</code>, <code>read_only</code>, <code>agency_user</code>.</li>
    <li><b>Active role</b> is the role switcher — a <i>view</i>, set per session. It never grants anything the permanent role does not already have, and the server ignores it.</li>
    <li><b>Position</b> is a different field again: Sales, Closer, Online Sale, Agency Support, Agency Support Manager, Businessman. It decides who appears in which report and who may hand work to somebody else — not what the API allows.</li>
    <li><b>agency_user</b> is an account outside the company. It reaches none of the internal menu.</li>
  </ul></div>
  <div class="note">A permission question is answered by the permanent role. "It works for me when I switch roles" is the single most common false explanation of a 403 in this application.</div>
`;

const books = [];

// 1 — system overview: every group, for everyone
books.push(page({
  file: 'manual-1-system.html',
  title: 'Book 1 — System Overview',
  h1: 'System Overview',
  lead: 'What Agency Care contains, who may see which part of it, and where every number comes from.',
  counted: COUNT.MANAGER + salesNav.length + staffNav.length,
  body: [
    section(1, 'Who sees what', 'Three different menus, chosen by role.', `
      <table class="tbl"><thead><tr><th>Audience</th><th>Menu</th><th>Screens</th></tr></thead><tbody>
      <tr><td><b>Administrator</b><br><code>admin · super_admin · manager</code></td><td>The grouped menu, including every administrator-only screen</td><td>${COUNT.MANAGER}</td></tr>
      <tr><td><b>Closer</b><br><code>closer</code></td><td>The same grouped menu, without the ${ADMIN_ONLY.length} administrator-only screens</td><td>${COUNT.CLOSER}</td></tr>
      <tr><td><b>Sales</b><br><code>sales · staff</code></td><td>A flat menu of the screens a seller works in</td><td>${salesNav.length}</td></tr>
      <tr><td><b>HR &amp; Marketing</b><br><code>hr · marketing</code></td><td>A flat menu of their own</td><td>${staffNav.length}</td></tr>
      </tbody></table>
      ${ACCESS_MODEL}
    `),
    ...managerGroups.map((g, i) => section(i + 2, g.label, BLURB.get(g.label) || '', table(g.items))),
    // The flat menus carry a few destinations the grouped menu does not, so a book that listed only
    // the groups would be missing them while its own table counted them. The test caught exactly
    // that: /my-visits and /management/my-tasks exist on the sales menu and nowhere else.
    ...(() => {
      const grouped = new Set(managerGroups.flatMap((g) => g.items.map((i) => i.to)));
      const only = (nav) => [...new Map(nav.filter((i) => !grouped.has(i.to)).map((i) => [i.to, i])).values()];
      const extras = [
        ['Sales menu only', 'Screens the grouped menu does not offer.', only(salesNav)],
        ['HR & Marketing menu only', 'Screens on the staff menu alone.', only(staffNav)],
      ].filter(([, , rows]) => rows.length);
      return extras.map(([t, s, rows], i) => section(managerGroups.length + 2 + i, t, s, table(rows)));
    })(),
  ].join('\n\n'),
}));

// 2 — administrator
books.push(page({
  file: 'manual-2-admin.html',
  title: 'Book 2 — Administrator',
  h1: 'For the Administrator',
  lead: 'Every screen an administrator can reach, including the ones nobody else can.',
  counted: COUNT.MANAGER,
  body: [
    section(1, 'Yours alone', `${ADMIN_ONLY.length} screens no other role reaches.`, table(ADMIN_ONLY)),
    section(2, 'The access model', 'What you are granting when you change somebody’s role.', ACCESS_MODEL),
    ...managerGroups.map((g, i) => section(i + 3, g.label, BLURB.get(g.label) || '', table(g.items))),
  ].join('\n\n'),
}));

// 3 — manager & closer
books.push(page({
  file: 'manual-3-manager.html',
  title: 'Book 3 — Manager & Closer',
  h1: 'For the Manager and Closer',
  lead: 'The grouped menu as a closer sees it. Administrator-only screens are listed at the end so you know what you are being refused rather than guessing.',
  counted: COUNT.CLOSER,
  body: [
    section(1, 'The access model', 'Why a page you can see may still refuse you.', ACCESS_MODEL),
    ...managerGroups
      .map((g) => ({ ...g, items: g.items.filter((i) => !i.adminOnly) }))
      .filter((g) => g.items.length)
      .map((g, i) => section(i + 2, g.label, BLURB.get(g.label) || '', table(g.items))),
    section(99, 'Not available to you', 'Administrator only. Listed so a refusal is never a mystery.', table(ADMIN_ONLY)),
  ].join('\n\n'),
}));

// 4 — sales
books.push(page({
  file: 'manual-4-sales.html',
  title: 'Book 4 — Sales',
  h1: 'For Sales',
  lead: 'Your menu, in the order it appears on your screen.',
  counted: salesNav.length,
  body: [
    section(1, 'Your menu', `${salesNav.length} screens, in menu order.`, table(salesNav)),
    section(2, 'What decides what you see', 'Your own records, and your team’s.', ACCESS_MODEL),
  ].join('\n\n'),
}));

// 6 — HR & marketing: an audience with its own menu and, until now, no manual at all
books.push(page({
  file: 'manual-6-staff.html',
  title: 'Book 6 — HR & Marketing',
  h1: 'For HR and Marketing',
  lead: 'Accounts with role hr or marketing get a menu of their own. It had no manual before this one.',
  counted: staffNav.length,
  body: [
    section(1, 'Your menu', `${staffNav.length} screens, in menu order.`, table(staffNav)),
    section(2, 'What decides what you see', 'Your role, and the department that grants the rest.', ACCESS_MODEL),
  ].join('\n\n'),
}));

for (const b of books) console.log(`wrote docs/${b.file} — ${b.counted} screens`);
console.log(`menus read: manager ${managerGroups.length} groups / ${COUNT.MANAGER} screens`
  + ` (${ADMIN_ONLY.length} administrator-only screens, closer sees ${COUNT.CLOSER}),`
  + ` sales ${salesNav.length}, staff ${staffNav.length}`);
if (undescribed.size) {
  console.log(`\nMENU PATHS WITH NO DESCRIPTION (${undescribed.size}) — add them to docs/module-data.js:`);
  for (const p of [...undescribed].sort()) console.log('  ' + p);
}
