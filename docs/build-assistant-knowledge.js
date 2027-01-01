/**
 * Generates api/src/assistant/knowledge.generated.ts — what the employee assistant knows.
 *
 * Run from the repository root:  node docs/build-assistant-knowledge.js
 *
 * ## Why a generated TypeScript file and not the manuals themselves
 *
 * `docs/` is in `.dockerignore`, so the API container has no manuals to read at runtime. Shipping
 * them would mean un-ignoring 300 KB of HTML built for a browser. Instead the same two data modules
 * the books are built from are rendered here into plain text and committed inside `api/src`, where
 * the service can import it with no file I/O and no deployment surprise.
 *
 * One source, three outputs: the Module Reference, the role manuals, and this. A screen described
 * once appears in all three, and `api/test/assistant/knowledge-fresh.spec.ts` fails if this file
 * drifts from the data.
 *
 * ## What goes in, and what deliberately does not
 *
 * In: every screen, what it is for, who may reach it, and the access model. That is the question an
 * employee actually asks — "where do I do X", "why can't I see Y".
 *
 * Not in: anything about customers, deals, agencies or people. The assistant has no access to
 * business data by construction, so there is nothing here that could leak it.
 */
const fs = require('fs');
const path = require('path');
const { GROUPS, OTHER, ADDRESS_ONLY } = require('./module-data');
const { managerGroups, salesNav, staffNav, ADMIN_ONLY, COUNT } = require('./menu-data');

// The committed file by default. A path argument writes somewhere else instead: the freshness test
// renders to a temporary file and compares, so it never rewrites a source file that other test
// workers are reading at the same moment (2026-11-30).
const DEFAULT_OUT = path.join(__dirname, '..', 'api', 'src', 'assistant', 'knowledge.generated.ts');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_OUT;

/** The descriptions are written for a web page; the model wants sentences. */
const text = (html) => String(html ?? '')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;|&#8217;|&rsquo;/g, '’').replace(/&deg;/g, '°')
  .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Which menus can reach a path — the answer to "why can't I see it". */
const reach = (p) => {
  const where = [];
  if (managerGroups.some((g) => g.items.some((i) => i.to === p && !i.adminOnly))) where.push('managers and closers');
  if (ADMIN_ONLY.some((i) => i.to === p)) where.push('administrators only');
  if (salesNav.some((i) => i.to === p)) where.push('sales');
  if (staffNav.some((i) => i.to === p)) where.push('HR and marketing');
  return where.length ? where.join(', ') : 'not on any menu';
};

const lines = [];
lines.push('# Agency Care — what each screen is for');
lines.push('');
lines.push(`The application has ${COUNT.MANAGER} screens on the grouped menu (${COUNT.CLOSER} of them visible to a closer), `
  + `${salesNav.length} on the sales menu and ${staffNav.length} on the HR and marketing menu.`);
lines.push('');
lines.push('## How access is decided');
lines.push('- Role is permanent and is what the server decides every permission from: manager, super_admin, admin, closer, sales, hr, marketing, staff, read_only, agency_user.');
lines.push('- Active role is the role switcher. It is a view only, set per session, and never grants anything the permanent role does not already have. "It works when I switch roles" is not a real explanation of a refusal.');
lines.push('- Position is a separate field: Sales, Closer, Online Sale, Agency Support, Agency Support Manager, Businessman. It decides who appears in which report and who may hand work to someone else, not what the API allows.');
lines.push('- agency_user is an account outside the company and reaches none of the internal menu.');
lines.push('- Exporting, printing, downloading files and copying data out are for Admin and Super admin accounts only (since 2027-01-01), whatever a screen below says about Export, Print or Download; managers included. Everyone else sees no Export, Print, Download or Copy buttons, cannot highlight and copy page text, and opens files on screen only. Typing and pasting into a form box still work.');
lines.push('');

for (const [label, , blurb, rows] of GROUPS) {
  lines.push(`## ${text(label)}`);
  if (blurb) lines.push(text(blurb));
  for (const [name, p, desc, access] of rows) {
    const bits = [`**${text(name)}** (${p})`, text(desc) || '(no description)'];
    const who = access ? `${text(access)}. On the menu for: ${reach(p)}.` : `On the menu for: ${reach(p)}.`;
    lines.push(`- ${bits.join(' — ')} ${who}`);
  }
  lines.push('');
}
for (const [label, rows] of OTHER) {
  lines.push(`## ${text(label)}`);
  for (const [name, p, desc] of rows) {
    lines.push(`- **${text(name)}** (${p}) — ${text(desc)} On the menu for: ${reach(p)}.`);
  }
  lines.push('');
}
// Screens on no menu (owner, 2026-11-28). Asked where one is, the answer is "type its address",
// and for the old addresses, which page and tab it opens - not a menu path that does not exist.
{
  const [label, blurb, rows] = ADDRESS_ONLY;
  lines.push(`## ${text(label)}`);
  if (blurb) lines.push(text(blurb));
  for (const [name, p, desc, access] of rows) {
    lines.push(`- **${text(name)}** (${p}) — ${text(desc)} Who can open it: ${text(access)}. On the menu for: ${reach(p)}; open it by typing the address.`);
  }
  lines.push('');
}

const body = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
const header = `/* eslint-disable */
/**
 * GENERATED by docs/build-assistant-knowledge.js — do not edit by hand.
 *
 * Regenerate with:  node docs/build-assistant-knowledge.js
 * api/test/assistant/knowledge-fresh.spec.ts fails if this drifts from docs/module-data.js.
 */
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT,
  `${header}\nexport const KNOWLEDGE = ${JSON.stringify(body)};\n`
  + `\n/** Rough token count, for the cost note and the context-size guard. */\n`
  + `export const KNOWLEDGE_TOKENS = ${Math.round(body.length / 4)};\n`, 'utf8');

console.log(`wrote ${OUT} — ${body.length} chars, ~${Math.round(body.length / 4)} tokens, `
  + `${GROUPS.reduce((n, g) => n + g[3].length, 0) + OTHER.reduce((n, g) => n + g[1].length, 0)} on a menu, `
  + `${ADDRESS_ONLY[2].length} opened by address only`);
