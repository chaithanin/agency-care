/**
 * Generates docs/manual-5-modules.html — the Module Reference.
 *
 * Run from the repository root:  node docs/build-module-reference.js
 *
 * Descriptions are taken from what each page says about itself on screen, so the
 * reference cannot describe behaviour the app does not have. Entries with no
 * verified line carry the path and the access rule only and point at the role
 * manual that covers them, rather than inventing prose.
 *
 * The menu is the index of what has to be documented, and
 * api/test/web/manual-covers-the-menu.spec.ts enforces that: add a destination to
 * web/src/components/Layout.tsx, add it here, and re-run this script.
 */
const fs = require('fs');
const path = require('path');

/** The manuals share one stylesheet; take it from the English edition. */
const SIBLING = fs.readFileSync(path.join(__dirname, 'manual-combined-en.html'), 'utf8');
const STYLE = SIBLING.slice(SIBLING.indexOf('<style>'), SIBLING.indexOf('</style>') + 8);

const OUT = path.join(__dirname, 'manual-5-modules.html');

const { GROUPS, OTHER, ADDRESS_ONLY } = require('./module-data');

const esc = (s) => s.replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;');

let toc = '';
let body = '';
let n = 0;
let verified = 0;
let total = 0;

for (const [title, key, rule, items] of GROUPS) {
  n += 1;
  toc += `<a href="#g-${key}">${title}</a>\n`;
  body += `<section id="g-${key}">\n  <div class="wrap">\n`;
  body += `    <h2><span class="num">${String(n).padStart(2, '0')}</span>${title}</h2>\n`;
  if (rule) body += `    <p class="section-sub">${rule}</p>\n`;
  body += `    <div class="tbl-scroll"><table>\n      <thead><tr><th>Menu item</th><th>Path</th><th>What it is for</th><th>Access</th></tr></thead>\n      <tbody>\n`;
  for (const [label, to, d, a] of items) {
    total += 1;
    if (d) verified += 1;
    const desc = d || '<span class="badge">see the role manual</span>';
    const acc = a ? `<span class="chip c-admin">${a}</span>` : '—';
    body += `        <tr><td><b>${label}</b></td><td><code>${esc(to)}</code></td><td>${esc(desc)}</td><td>${acc}</td></tr>\n`;
  }
  body += `      </tbody>\n    </table></div>\n  </div>\n</section>\n`;
}

n += 1;
toc += `<a href="#g-other">Sales &amp; Staff menus</a>\n`;
body += `<section id="g-other">\n  <div class="wrap">\n    <h2><span class="num">${String(n).padStart(2, '0')}</span>Sales &amp; Staff menus</h2>\n`;
body += `    <p class="section-sub">Sales and staff accounts get a flat menu rather than the grouped one above. These are the destinations that appear only there; everything else on those menus is listed in the groups above and is the same page.</p>\n`;
for (const [heading, items] of OTHER) {
  body += `    <h3>${heading}</h3>\n    <div class="tbl-scroll"><table>\n      <thead><tr><th>Menu item</th><th>Path</th><th>What it is for</th></tr></thead>\n      <tbody>\n`;
  for (const [label, to, d] of items) {
    total += 1;
    if (d) verified += 1;
    body += `        <tr><td><b>${label}</b></td><td><code>${esc(to)}</code></td><td>${esc(d)}</td></tr>\n`;
  }
  body += `      </tbody>\n    </table></div>\n`;
}
body += `  </div>\n</section>\n`;

// Screens on no menu (owner, 2026-11-28): documented, not added to a menu, not deleted.
{
  const [title, rule, items] = ADDRESS_ONLY;
  n += 1;
  toc += `<a href="#g-address">${title}</a>\n`;
  body += `<section id="g-address">\n  <div class="wrap">\n    <h2><span class="num">${String(n).padStart(2, '0')}</span>${title}</h2>\n`;
  body += `    <p class="section-sub">${rule}</p>\n`;
  body += `    <div class="tbl-scroll"><table>\n      <thead><tr><th>Screen</th><th>Path</th><th>What it is for</th><th>Who can open it</th></tr></thead>\n      <tbody>\n`;
  for (const [label, to, d, a] of items) {
    total += 1;
    if (d) verified += 1;
    body += `        <tr><td><b>${label}</b></td><td><code>${esc(to)}</code></td><td>${esc(d)}</td><td>${esc(a || '—')}</td></tr>\n`;
  }
  body += `      </tbody>\n    </table></div>\n  </div>\n</section>\n`;
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agency Care — Module Reference</title>
${STYLE}
</head>
<body>
<header class="top">
  <div class="wrap">
    <p class="eyebrow">Agency Care · User Manual</p>
    <h1>Agency Care — Module Reference</h1>
    <p class="lede">Every destination in the application menu, in the order the menu puts them: what each one is for, the path it lives at, and who can reach it. This book is the map; the four role manuals are the walkthroughs.</p>
    <div class="meta-row">
      <span><b>Product:</b> Agency Care</span>
      <span><b>Audience:</b> All roles</span>
      <span><b>Destinations:</b> ${total}</span>
      <span><b>Groups:</b> ${GROUPS.length}</span>
      <span><b>Version:</b> 1.0 EN</span>
    </div>
  </div>
</header>

<nav class="toc"><div class="wrap">
${toc}</div></nav>

<section>
  <div class="wrap">
    <h2><span class="num">00</span>How to read this book</h2>
    <p class="section-sub">The menu is the application\u2019s own structure, so this reference follows it exactly rather than inventing a second one.</p>
    <div class="card">
      <ul class="tick">
        <li><b>Groups</b> match the collapsible sections of the manager menu. Sales and staff accounts see a flat menu instead \u2014 its own destinations are in the last section.</li>
        <li><b>Access</b> names a restriction tighter than the group\u2019s own rule. A group rule such as <i>Support Manager and above</i> applies to every row in it.</li>
        <li><b>What it is for</b> is taken from what the page itself states on screen. Where a row reads <span class="badge">see the role manual</span>, that page is already covered in the Administrator, Manager or Sales manual and is not re-described here.</li>
        <li>Several destinations are <b>the same page reached from two places</b> \u2014 Commission under both Sales and Reports, for instance. The table says so where that is the case.</li>
        <li><b>Opened by address only</b>, the last section, lists the screens that are on no menu at all: what each one opens, and who can open it.</li>
      </ul>
    </div>
    <div class="note">Paths are the real routes. A path that carries a query string, such as <code>/people/master?tab=zones</code>, opens one page on a particular tab.</div>
  </div>
</section>

${body}
<footer><div class="wrap">
  Agency Care — Module Reference · ${total} destinations across ${GROUPS.length} menu groups · generated from the application menu.
</div></footer>
</body>
</html>
`;

fs.writeFileSync(OUT, html, 'utf8');
console.log(`wrote ${OUT} — ${total} destinations, ${verified} with a verified description`);
