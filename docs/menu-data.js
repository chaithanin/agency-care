/**
 * The application's three menus, read out of Layout.tsx - the one reader both manual generators use.
 *
 * Split out on 2026-10-27 when the combined .docx was added, so the Word edition and the HTML books
 * read the SAME menus with the SAME parser. A second copy of the brace-balanced reader below would
 * drift, and the first thing to drift would be which screens an administrator alone can reach.
 */
const fs = require('fs');
const path = require('path');

const DOCS = __dirname;
const LAYOUT = fs.readFileSync(path.join(DOCS, '..', 'web', 'src', 'components', 'Layout.tsx'), 'utf8');
const I18N = fs.readFileSync(path.join(DOCS, '..', 'web', 'src', 'i18n.tsx'), 'utf8');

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

module.exports = { managerGroups, salesNav, staffNav, ADMIN_ONLY, COUNT, english };
