// Renders the LINE rich menu images (staff.png, agency.png, default.png) from HTML with headless Chrome.
//
//   node api/assets/rich-menu/build.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe" [audience ...]
//
// Name audiences (staff, agency, default) to rebuild only those; an image rebuilt with nothing changed
// still gets new bytes, and the admin page then calls a published menu out of date.
//
// Dev-time only: the PNGs are committed and the API uploads them as-is. Labels and grid must
// match api/src/line-rich-menu/rich-menu.definitions.ts (tap areas: an optional full-width band on
// top, then an even grid).
// Icons are MUI "Rounded" icons read from web/node_modules, so no extra dependencies.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const iconsDir = join(here, '..', '..', '..', 'web', 'node_modules', '@mui', 'icons-material');
const chrome = process.argv[2] || process.env.CHROME;
if (!chrome || !existsSync(chrome)) {
  console.error('Pass the Chrome/Edge executable path as the first argument.');
  process.exit(1);
}

function icon(name) {
  const src = readFileSync(join(iconsDir, `${name}.js`), 'utf8');
  const paths = [...src.matchAll(/\bd:\s*"([^"]+)"/g)].map((m) => m[1]);
  const circles = [...src.matchAll(/"circle",\s*\{\s*cx:\s*"([\d.]+)",\s*cy:\s*"([\d.]+)",\s*r:\s*"([\d.]+)"/g)];
  if (!paths.length && !circles.length) throw new Error(`no geometry in ${name}`);
  return paths.map((d) => `<path d="${d}"/>`).join('') + circles.map((c) => `<circle cx="${c[1]}" cy="${c[2]}" r="${c[3]}"/>`).join('');
}

// ── the menus (order = row-major, same as rich-menu.definitions.ts) ──────────────
const MENUS = {
  staff: {
    w: 2500, h: 1686, cols: 3, rows: 2, layout: 'stack',
    tiles: [
      ['TodayRounded', 'My Day', "Today's plan & visits"],
      ['TaskAltRounded', 'Tasks', 'Your to-do list'],
      ['FactCheckRounded', 'Approvals', 'Waiting for you'],
      ['RequestQuoteRounded', 'Price List', 'Units & prices'],
      ['LocalOfferRounded', 'Promotions', 'Active campaigns'],
      ['CampaignRounded', 'News', 'Company updates'],
    ],
  },
  agency: {
    w: 2500, h: 1686, cols: 2, rows: 2, layout: 'stack',
    tiles: [
      ['LocalOfferRounded', 'My Promotions', 'Offers for your agency'],
      ['ApartmentRounded', 'Available Units', 'Live count by project'],
      ['SupportAgentRounded', 'Contact My Sales', 'Your GTG sales contact'],
      ['HelpOutlineRounded', 'Help', 'How this menu works'],
    ],
  },
  default: {
    w: 2500, h: 1250, cols: 2, rows: 1, layout: 'stack', compact: true,
    // 2026-12-12: the Events band (topBand: 407 in rich-menu.definitions.ts)
    band: { h: 407, icon: 'ConfirmationNumberRounded', label: 'Event registration', sub: 'Register for an event and get your QR ticket in LINE' },
    tiles: [
      ['BadgeRounded', 'GTG staff', 'Link your Agency Care account'],
      ['HandshakeRounded', 'Agency partner', 'Link with your AG- code'],
    ],
  },
};

function html(key, m) {
  const top = m.band?.h ?? 0;
  const gh = m.h - top; // the grid's height, below the band
  const cw = Math.floor(m.w / m.cols);
  const rh = Math.floor(gh / m.rows);
  const band = m.band ? `
    <div class="band" style="height:${top}px">
      <div class="badge bandbadge">
        <svg viewBox="0 0 24 24" class="glyph bandglyph"><g fill="url(#g)">${icon(m.band.icon)}</g></svg>
      </div>
      <div class="text bandtext">
        <div class="label">${m.band.label}</div>
        <div class="sub">${m.band.sub}</div>
      </div>
    </div>` : '';
  const tiles = m.tiles.map(([ic, label, sub], i) => {
    const c = i % m.cols, r = Math.floor(i / m.cols);
    const x = c * cw, y = top + r * rh;
    const w = c === m.cols - 1 ? m.w - x : cw, h = r === m.rows - 1 ? m.h - y : rh;
    return `
    <div class="tile" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">
      <div class="badge">
        <svg viewBox="0 0 24 24" class="glyph"><g fill="url(#g)">${icon(ic)}</g></svg>
      </div>
      <div class="text">
        <div class="label">${label}</div>
        <div class="sub">${sub}</div>
      </div>
    </div>`;
  }).join('');

  // hairline grid between tiles (drawn separately so tiles stay pure tap areas)
  const lines = [];
  for (let c = 1; c < m.cols; c++) lines.push(`<div class="vline" style="left:${c * cw - 1}px;top:${top + 70}px"></div>`);
  for (let r = 1; r < m.rows; r++) lines.push(`<div class="hline" style="top:${top + r * rh - 1}px"></div>`);
  if (top) lines.push(`<div class="hline" style="top:${top - 1}px"></div>`);

  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:${m.w}px;height:${m.h}px;overflow:hidden;background:#070B18}
  body{font-family:"Segoe UI Variable Display","Segoe UI Variable","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
  .canvas{position:relative;width:${m.w}px;height:${m.h}px;
    background:
      radial-gradient(1400px 900px at 12% -10%, rgba(47,107,240,.22), transparent 60%),
      radial-gradient(1200px 800px at 105% 110%, rgba(52,226,122,.14), transparent 60%),
      #070B18}
  .tile{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:${m.compact ? 34 : 54}px}
  .badge{flex:none;display:grid;place-items:center;border-radius:50%;
    width:${m.compact ? 250 : 300}px;height:${m.compact ? 250 : 300}px;
    background:radial-gradient(circle at 30% 25%, rgba(255,255,255,.10), rgba(255,255,255,.03) 60%);
    box-shadow:inset 0 0 0 3px rgba(255,255,255,.08)}
  .glyph{width:${m.compact ? 142 : 172}px;height:${m.compact ? 142 : 172}px}
  .label{color:#F4F7FB;font-weight:700;letter-spacing:-1px;line-height:1.05;white-space:nowrap;font-size:${m.compact ? 104 : 112}px}
  .sub{color:#8FA0BA;font-weight:500;white-space:nowrap;margin-top:${m.compact ? 16 : 22}px;font-size:${m.compact ? 56 : 58}px;line-height:1.15}
  .band{position:absolute;left:0;top:0;width:${m.w}px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:64px;
    background:linear-gradient(90deg, rgba(62,229,140,.10), rgba(31,209,196,.07) 45%, rgba(58,116,245,.12))}
  .bandbadge{width:220px;height:220px}
  .bandglyph{width:128px;height:128px}
  .bandtext{text-align:left}
  .vline,.hline{position:absolute;background:rgba(255,255,255,.075)}
  .vline{top:70px;bottom:70px;width:2px}
  .hline{left:70px;right:70px;height:2px}
  </style></head><body>
  <svg width="0" height="0" style="position:absolute"><defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3EE58C"/><stop offset=".5" stop-color="#1FD1C4"/><stop offset="1" stop-color="#3A74F5"/>
    </linearGradient></defs></svg>
  <div class="canvas">${band}${lines.join('')}${tiles}</div>
  </body></html>`;
}

const work = mkdtempSync(join(tmpdir(), 'richmenu-'));
const only = process.argv.slice(3);
for (const [key, m] of Object.entries(MENUS)) {
  if (only.length && !only.includes(key)) continue;
  const file = join(work, `${key}.html`);
  writeFileSync(file, html(key, m));
  const out = join(here, `${key}.png`);
  execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--window-size=${m.w},${m.h}`, `--screenshot=${out}`, pathToFileURL(file).href,
  ], { stdio: 'ignore' });
  const bytes = statSync(out).size;
  const buf = readFileSync(out);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  console.log(`${key}.png  ${w}x${h}  ${Math.round(bytes / 1024)} KB${w !== m.w || h !== m.h ? '  <-- WRONG SIZE' : ''}${bytes > 1024 * 1024 ? '  <-- OVER 1 MB' : ''}`);
}
