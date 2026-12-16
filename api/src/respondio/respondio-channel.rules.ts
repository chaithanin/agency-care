import { normaliseKey } from '../integrations/mango-re/deal-match.rules';

/**
 * respond.io's channels in Agency Care's words (2026-12-08). The workspace has 37: Messenger and
 * Instagram for each project, LINE, TikTok, WhatsApp, website chat, and Outlook / Microsoft 365 and
 * Gmail mailboxes. No I/O.
 *
 * The API names the kind in `source`. `facebook`, `instagram`, `line`, `outlook` and `other_email` were
 * seen on the real workspace; the others are not documented, so a word is looked for and not an exact
 * name ("whatsapp_cloud", "tiktok_business", "website_chat", "microsoft_365", "gmail").
 */
interface Kind { key: string; words: RegExp; label: string; /** What `onlineChannel` holds: a known key, or plain text for one that has none. */ onlineChannel: string }
const KINDS: Kind[] = [
  { key: 'whatsapp', words: /whatsapp|360dialog/, label: 'WhatsApp', onlineChannel: 'whatsapp' },
  { key: 'instagram', words: /instagram/, label: 'Instagram', onlineChannel: 'instagram' },
  { key: 'facebook', words: /facebook|messenger/, label: 'Facebook Messenger', onlineChannel: 'facebook' },
  // a whole word: "online" is not LINE
  { key: 'line', words: /(^|[^a-z])line([^a-z]|$)/, label: 'LINE', onlineChannel: 'line_official' },
  { key: 'tiktok', words: /tik ?tok/, label: 'TikTok', onlineChannel: 'tiktok' },
  { key: 'telegram', words: /telegram/, label: 'Telegram', onlineChannel: 'telegram' },
  // 2026-12-15: respond.io can hold a WeChat account too. Agency Care has no key for it, so the name is kept as text
  { key: 'wechat', words: /we ?chat|weixin/, label: 'WeChat', onlineChannel: 'WeChat' },
  { key: 'webchat', words: /web ?chat|website|web[ _-]|(^|[^a-z])web$/, label: 'Website chat', onlineChannel: 'Website chat' },
  { key: 'email', words: /mail|outlook|microsoft|office ?365|exchange/, label: 'Email', onlineChannel: 'Email' },
];

export function kindOfSource(source: string | null | undefined): Kind | null {
  const s = (source ?? '').toLowerCase();
  return KINDS.find((k) => k.words.test(s)) ?? null;
}

/** By the kind; a custom channel has none, so then by what people called it. */
const kindOf = (source: string | null | undefined, name: string | null | undefined) => kindOfSource(source) ?? kindOfSource(name);

/** `email`, `facebook`, …; null when neither the kind nor the name says. */
export const kindOfChannel = (source: string | null | undefined, name?: string | null): string | null => kindOf(source, name)?.key ?? null;

/** One of Agency Care's online channels. Website chat and e-mail have no key of their own and are kept as text, like a typed "Other". */
export const channelOfSource = (source: string | null | undefined, name?: string | null): string => kindOf(source, name)?.onlineChannel ?? 'other';

/** What the customer's `source` says: the channel's name, with its kind in front when the name does not tell. */
export function sourceText(source: string | null | undefined, name: string | null | undefined): string | null {
  const label = kindOf(source, name)?.label ?? null;
  const n = name?.trim();
  if (!n) return label ?? source?.trim() ?? null;
  return !label || kindOfSource(n)?.label === label ? n : `${label}: ${n}`;
}

/** The projects a customer can be interested in: the list of the pickers (web/src/api/projects.ts; a test keeps the two the same). */
export const INTERESTED_PROJECTS = [
  'City Garden Pattaya', 'City Garden Pratumnak', 'City Garden Tower', 'City Garden Tropicana', 'Harmonia', 'Harmonia City Garden', 'Impress Villa',
  'Love It', 'Lumina Luxury Pool Villa', 'Marina Golden Bay', 'Olympus City Garden', 'Paradise Ocean View', 'The Cloud',
];
const PLATFORM_WORDS = /\b(facebook|messenger|fb|instagram|ig|line|oa|official|account|whatsapp|business|platform|api|tik ?tok|messaging|website|web|chat|e-?mail|gmail|outlook|microsoft|365|page)\b/gi;

/**
 * "Facebook Messenger (Harmonia City Garden)" is about that project. Only a whole name counts, in
 * capitals or not, and only when the channel names ONE project: "Harmonia City Garden Pattaya" or two
 * projects in one name say nothing.
 */
export function projectOfChannel(name: string | null | undefined, projects: readonly string[] = INTERESTED_PROJECTS): string | null {
  if (!name) return null;
  const parts = [name, ...[...name.matchAll(/[([]([^)\]]+)[)\]]/g)].map((m) => m[1]), ...name.split(/[|:/,()[\]]| [-–—] /)];
  const keys = new Set(parts.flatMap((p) => [p, p.replace(PLATFORM_WORDS, ' ')]).map(normaliseKey).filter(Boolean));
  const found = projects.filter((p) => keys.has(normaliseKey(p)));
  return found.length === 1 ? found[0] : null;
}
