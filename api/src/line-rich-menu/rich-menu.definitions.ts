/**
 * LINE OA rich menus — definitions and rules (pure, no I/O).
 *
 * Three audiences share one OA (@104soqjt):
 *   staff   — an Employee has linked this LINE user → shortcuts into the app
 *   agency  — an Agency has linked this LINE user (AG-XXXXXX code) → answered inside LINE,
 *             because agencies have no app login
 *   default — everyone else → how to link, as staff or as an agency
 *
 * `default` is the OA-wide default menu; `staff` and `agency` are linked per user.
 * Images live in api/assets/rich-menu/<audience>.png (see build.mjs there).
 */

export type Audience = 'staff' | 'agency' | 'default';
export const AUDIENCES: Audience[] = ['staff', 'agency', 'default'];

export type MenuAction =
  | { type: 'uri'; label: string; path: string }
  | { type: 'postback'; label: string; data: string; displayText: string };

export interface MenuDefinition {
  audience: Audience;
  name: string;
  chatBarText: string;
  size: { width: 2500; height: number };
  cols: number;
  rows: number;
  /**
   * Optional full-width band across the top, this many px tall. Its action is actions[0]; the grid
   * fills the height below it.
   */
  topBand?: number;
  /** The band's action first (if any), then the grid row-major: left→right, top→bottom. */
  actions: MenuAction[];
}

/**
 * A real LINE user id: "U" followed by 32 hex characters.
 *
 * LINE validates the WHOLE bulk link/unlink request, so one blank or malformed id makes it
 * reject every id in that batch ("userIds May not be empty"). Employee/Agency rows can hold a
 * blank or hand-typed value, so ids are filtered before anything is sent.
 */
const LINE_USER_ID = /^U[0-9a-f]{32}$/i;

export function isLineUserId(id: unknown): id is string {
  return typeof id === 'string' && LINE_USER_ID.test(id.trim());
}

/** Split ids into the ones LINE will accept and the ones to skip (and report). */
export function partitionLineUserIds(ids: (string | null | undefined)[]): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of ids) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (isLineUserId(id)) valid.push(id);
    else if (raw !== null && raw !== undefined) invalid.push(String(raw));
  }
  return { valid: [...new Set(valid)], invalid };
}

/** Postback actions the webhook understands (data = `action=<key>`). */
export const POSTBACK = {
  agencyPromotions: 'agency_promotions',
  agencyUnits: 'agency_units',
  agencyContact: 'agency_contact',
  agencyHelp: 'agency_help',
  agencyLinkHelp: 'agency_link_help',
  /**
   * Answered by the Events module (api/src/events/line.handler.ts, only while EVENTS_ENABLED=1): it
   * replies with the open events, each link signed for THIS LINE user so the registration is tied to
   * the LINE account and the QR ticket can be sent there.
   */
  eventsList: 'cems_events',
} as const;

const pb = (label: string, action: string, displayText: string): MenuAction =>
  ({ type: 'postback', label, data: `action=${action}`, displayText });

export const MENUS: Record<Audience, MenuDefinition> = {
  staff: {
    audience: 'staff',
    name: 'Agency Care · Staff',
    chatBarText: 'Agency Care',
    size: { width: 2500, height: 1686 },
    cols: 3,
    rows: 2,
    actions: [
      { type: 'uri', label: 'My Day', path: '/my-day' },
      { type: 'uri', label: 'Tasks', path: '/tasks' },
      { type: 'uri', label: 'Approvals', path: '/approvals' },
      { type: 'uri', label: 'Price List', path: '/price-list' },
      { type: 'uri', label: 'Promotions', path: '/promotions' },
      { type: 'uri', label: 'News', path: '/news' },
    ],
  },
  agency: {
    audience: 'agency',
    name: 'Agency Care · Agency partner',
    chatBarText: 'Menu',
    size: { width: 2500, height: 1686 },
    cols: 2,
    rows: 2,
    actions: [
      pb('My Promotions', POSTBACK.agencyPromotions, 'My promotions'),
      pb('Available Units', POSTBACK.agencyUnits, 'Available units'),
      pb('Contact My Sales', POSTBACK.agencyContact, 'Please contact me'),
      pb('Help', POSTBACK.agencyHelp, 'Help'),
    ],
  },
  default: {
    audience: 'default',
    name: 'Agency Care · Get started',
    chatBarText: 'Get started',
    // 2026-12-12 (user): a band across the top "for registering for the event". The two link
    // tiles below keep their old 1250×843 size.
    size: { width: 2500, height: 1250 },
    topBand: 407,
    cols: 2,
    rows: 1,
    actions: [
      pb('Event registration', POSTBACK.eventsList, 'Register for an event'),
      { type: 'uri', label: 'Link staff account', path: '/line-connection' },
      pb('Link as agency', POSTBACK.agencyLinkHelp, 'I am an agency partner'),
    ],
  },
};

/** Which menu a LINE user should see. Staff wins if the same LINE user is linked both ways. */
export function audienceFor(link: { employeeLinked: boolean; agencyLinked: boolean }): Audience {
  if (link.employeeLinked) return 'staff';
  if (link.agencyLinked) return 'agency';
  return 'default';
}

export interface Bounds { x: number; y: number; width: number; height: number }

/**
 * The tap areas, in the order of `actions`: the top band (if any) across the full width, then an even
 * grid below it. The last column/row absorbs rounding, so the areas cover every pixel.
 */
export function gridBounds(def: Pick<MenuDefinition, 'size' | 'cols' | 'rows' | 'topBand'>): Bounds[] {
  const out: Bounds[] = [];
  const top = def.topBand ?? 0;
  if (top) out.push({ x: 0, y: 0, width: def.size.width, height: top });
  const height = def.size.height - top;
  const cw = Math.floor(def.size.width / def.cols);
  const rh = Math.floor(height / def.rows);
  for (let r = 0; r < def.rows; r++) {
    for (let c = 0; c < def.cols; c++) {
      out.push({
        x: c * cw,
        y: top + r * rh,
        width: c === def.cols - 1 ? def.size.width - c * cw : cw,
        height: r === def.rows - 1 ? height - r * rh : rh,
      });
    }
  }
  return out;
}

/**
 * App links open in the phone's own browser (`openExternalBrowser=1`), where the user is
 * normally already signed in to Agency Care, rather than LINE's in-app browser.
 */
export function appUri(appUrl: string, path: string): string {
  const base = appUrl.replace(/\/+$/, '');
  const sep = path.includes('?') ? '&' : '?';
  return `${base}${path}${sep}openExternalBrowser=1`;
}

/** The exact JSON body for POST /v2/bot/richmenu. */
export function buildRichMenuBody(def: MenuDefinition, appUrl: string) {
  const bounds = gridBounds(def);
  return {
    size: def.size,
    selected: true,
    name: def.name,
    chatBarText: def.chatBarText,
    areas: def.actions.map((a, i) => ({
      bounds: bounds[i],
      action: a.type === 'uri'
        ? { type: 'uri', label: a.label, uri: appUri(appUrl, a.path) }
        : { type: 'postback', label: a.label, data: a.data, displayText: a.displayText },
    })),
  };
}

/** LINE's documented limits, checked before anything is sent. Returns the problems found. */
export function validateDefinition(def: MenuDefinition): string[] {
  const errs: string[] = [];
  const areas = def.cols * def.rows + (def.topBand ? 1 : 0);
  if (def.actions.length !== areas) errs.push(`${def.audience}: ${def.actions.length} actions for ${areas} areas`);
  // LINE's image rules: 800–2500 px wide, at least 250 px tall, width/height at least 1.45
  const { width, height } = def.size;
  if (width < 800 || width > 2500 || height < 250 || width / height < 1.45) errs.push(`${def.audience}: ${width}×${height} is outside LINE's image limits`);
  if (def.topBand !== undefined && (def.topBand <= 0 || def.topBand >= height)) errs.push(`${def.audience}: top band must be inside the menu`);
  if (def.name.length > 300) errs.push(`${def.audience}: name longer than 300`);
  if (def.chatBarText.length > 14) errs.push(`${def.audience}: chatBarText longer than 14`);
  if (def.actions.length > 20) errs.push(`${def.audience}: more than 20 areas`);
  for (const a of def.actions) {
    if (a.label.length > 20) errs.push(`${def.audience}: label "${a.label}" longer than 20`);
    if (a.type === 'postback') {
      if (a.data.length > 300) errs.push(`${def.audience}: postback data longer than 300`);
      if (a.displayText.length > 300) errs.push(`${def.audience}: displayText longer than 300`);
    }
    if (a.type === 'uri' && !a.path.startsWith('/')) errs.push(`${def.audience}: path "${a.path}" must start with /`);
  }
  return errs;
}

/**
 * Reconcile plan: given who should see which menu and what LINE currently has linked per user,
 * return the minimum set of link / unlink calls. `default` users are unlinked (the OA default
 * menu then shows); per-user links only exist for staff and agency.
 */
export function planLinks(
  desired: Map<string, Audience>,
  current: Map<string, { audience: Audience; richMenuId: string }>,
  published: Partial<Record<Audience, string>>,
): { link: { lineUserId: string; audience: Audience; richMenuId: string }[]; unlink: string[] } {
  const link: { lineUserId: string; audience: Audience; richMenuId: string }[] = [];
  const unlink: string[] = [];
  for (const [lineUserId, audience] of desired) {
    if (audience === 'default') continue;
    const menuId = published[audience];
    if (!menuId) continue; // that menu isn't published yet — nothing to link to
    const cur = current.get(lineUserId);
    if (!cur || cur.richMenuId !== menuId) link.push({ lineUserId, audience, richMenuId: menuId });
  }
  for (const [lineUserId, cur] of current) {
    const want = desired.get(lineUserId) ?? 'default';
    if (want === 'default' || !published[want]) unlink.push(lineUserId);
    else if (cur.audience !== want && !link.some((l) => l.lineUserId === lineUserId)) {
      link.push({ lineUserId, audience: want, richMenuId: published[want]! });
    }
  }
  return { link, unlink };
}

// ── agency bot replies (text only, English — the OA's language) ─────────────────────

const fmtDay = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

export function agencyPromotionsText(
  agencyName: string,
  promos: { title: string; subtitle?: string | null; startDate: Date; endDate: Date; contactPerson?: string | null; contactPhone?: string | null }[],
): string {
  if (!promos.length) {
    return `🏷️ ${agencyName}\n\nThere are no active promotions for your agency right now. Tap "Contact My Sales" and we'll let you know about the next one.`;
  }
  const lines = promos.slice(0, 5).map((p, i) => {
    const contact = p.contactPerson || p.contactPhone ? `\n   Contact: ${[p.contactPerson, p.contactPhone].filter(Boolean).join(' · ')}` : '';
    return `${i + 1}. ${p.title}${p.subtitle ? ` — ${p.subtitle}` : ''}\n   ${fmtDay(p.startDate)} – ${fmtDay(p.endDate)}${contact}`;
  });
  const more = promos.length > 5 ? `\n\n+${promos.length - 5} more — ask your sales contact for the full list.` : '';
  return `🏷️ Active promotions for ${agencyName}\n\n${lines.join('\n\n')}${more}`;
}

export function availableUnitsText(rows: { project: string; available: number; hotDeals: number }[]): string {
  const withStock = rows.filter((r) => r.available > 0).sort((a, b) => b.available - a.available);
  if (!withStock.length) {
    return '🏢 No units are available right now. Tap "Contact My Sales" and we will tell you when new units open.';
  }
  const total = withStock.reduce((s, r) => s + r.available, 0);
  const lines = withStock.slice(0, 12).map((r) => `• ${r.project}: ${r.available} available${r.hotDeals ? ` (🔥 ${r.hotDeals} hot deal${r.hotDeals === 1 ? '' : 's'})` : ''}`);
  const more = withStock.length > 12 ? `\n• …and ${withStock.length - 12} more projects` : '';
  return `🏢 Available units — ${total} in ${withStock.length} project${withStock.length === 1 ? '' : 's'}\n\n${lines.join('\n')}${more}\n\nFor prices and a unit list, tap "Contact My Sales".`;
}

export function salesContactText(agencyName: string, sellers: { name: string; phone?: string | null }[], notified: boolean): string {
  if (!sellers.length) {
    return `📞 Thanks, ${agencyName}. Your account doesn't have a sales contact assigned yet — our team has been told and will reach out.`;
  }
  const list = sellers.map((s) => `• ${s.name}${s.phone ? ` — ${s.phone}` : ''}`).join('\n');
  const tail = notified
    ? 'We have let them know you asked to be contacted.'
    : 'We already told them a moment ago — they will be in touch soon.';
  return `📞 Your GTG sales contact${sellers.length === 1 ? '' : 's'}\n\n${list}\n\n${tail}`;
}

export const AGENCY_HELP_TEXT =
  '🤝 Agency Care for agency partners\n\n' +
  '• My Promotions — offers currently active for your agency\n' +
  '• Available Units — live count of units open for sale, by project\n' +
  '• Contact My Sales — your GTG sales contact, and we tell them you asked\n\n' +
  'Price lists and new promotions are also sent to you here automatically.';

export const AGENCY_LINK_HELP_TEXT =
  '🤝 Link your agency\n\n' +
  '1. Ask your GTG sales contact for your link code.\n' +
  '2. Send the code here as a message — it looks like AG-1A2B3C.\n\n' +
  'Once linked, you will get price lists and promotions here, and this menu will change to your agency menu.';

/** Don't let repeated taps on "Contact My Sales" spam the seller: one alert per agency per window. */
export function shouldAlertSeller(lastAlertAt: number | undefined, now: number, cooldownMs = 60 * 60 * 1000): boolean {
  return lastAlertAt === undefined || now - lastAlertAt >= cooldownMs;
}
