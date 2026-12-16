import { toUrl } from './agencyLinks';

/**
 * An agency's chat channels - LINE (its group, else its Official Account, else its LINE id),
 * WhatsApp (its group, else its number) and WeChat - each with what to open (owner, 2026-12-15:
 * "Activity Plan: a column for the agency's chat channel, LINE group, WhatsApp, WeChat, with its
 * logo and link"). Pure, so the rule can be tested; AgencyChatLinks draws it.
 *
 * The values are whatever was typed on the agency form, so each is made into a link by the one
 * rule the agency page uses (utils/agencyLinks `toUrl`: only http(s) is ever linked). The group
 * chat link is ONE field for LINE or WhatsApp, so its address says which it is; a group link that
 * is neither still shows, as a group chat.
 *
 * A WeChat id has no web address that opens a chat, so it is shown and copied rather than linked;
 * a WeChat link (a QR or invite page) is linked like any other.
 */
export type ChatChannel = 'line' | 'whatsapp' | 'wechat' | 'group';

export interface AgencyChat {
  channel: ChatChannel;
  /** "LINE group", "WhatsApp", "WeChat" - for the tooltip and the screen reader. */
  label: string;
  /** What was stored. */
  value: string;
  /** Where a click goes; null when the value is not a link (a WeChat id), which is copied instead. */
  url: string | null;
}

export interface AgencyChatFields {
  groupChatLink?: string | null;
  lineOa?: string | null;
  lineId?: string | null;
  whatsapp?: string | null;
  wechat?: string | null;
}

const host = (url: string): string => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
};
const under = (h: string, domain: string) => h === domain || h.endsWith(`.${domain}`);

/** Which app a group chat link belongs to, from its address. */
export function groupChannel(url: string | null): ChatChannel {
  const h = url ? host(url) : '';
  if (under(h, 'line.me') || under(h, 'lin.ee')) return 'line';
  if (under(h, 'whatsapp.com') || under(h, 'wa.me')) return 'whatsapp';
  if (under(h, 'wechat.com') || under(h, 'weixin.qq.com')) return 'wechat';
  return 'group';
}

/** A WhatsApp number as a chat link: its digits on wa.me. A typed link is kept; too few digits is no link. */
export function whatsappUrl(raw: string | null | undefined): string | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return toUrl('website', v);
  const digits = v.replace(/\D/g, '');
  return digits.length >= 6 ? `https://wa.me/${digits}` : null;
}

const filled = (v: string | null | undefined) => String(v ?? '').trim();

/** The agency's chat channels, LINE then WhatsApp then WeChat, then a group chat of another app. */
export function agencyChats(a: AgencyChatFields | null | undefined): AgencyChat[] {
  if (!a) return [];
  const out: AgencyChat[] = [];
  const groupValue = filled(a.groupChatLink);
  const groupUrl = groupValue ? toUrl('groupChat', groupValue) : null;
  const group = groupValue ? groupChannel(groupUrl) : null;

  // LINE: the group the agency is in, else its Official Account, else a person's LINE id
  if (group === 'line') out.push({ channel: 'line', label: 'LINE group', value: groupValue, url: groupUrl });
  else if (filled(a.lineOa)) out.push({ channel: 'line', label: 'LINE OA', value: filled(a.lineOa), url: toUrl('lineOa', a.lineOa) });
  else if (filled(a.lineId)) out.push({ channel: 'line', label: 'LINE', value: filled(a.lineId), url: toUrl('lineId', a.lineId) });

  // WhatsApp: the group, else the number
  if (group === 'whatsapp') out.push({ channel: 'whatsapp', label: 'WhatsApp group', value: groupValue, url: groupUrl });
  else if (filled(a.whatsapp)) out.push({ channel: 'whatsapp', label: 'WhatsApp', value: filled(a.whatsapp), url: whatsappUrl(a.whatsapp) });

  // WeChat: the group, else the agency's WeChat - a link when it is one, else an id to copy
  if (group === 'wechat') out.push({ channel: 'wechat', label: 'WeChat group', value: groupValue, url: groupUrl });
  else if (filled(a.wechat)) {
    const v = filled(a.wechat);
    out.push({ channel: 'wechat', label: 'WeChat', value: v, url: /^https?:\/\//i.test(v) ? toUrl('website', v) : null });
  }

  // a group chat on something else: still the agency's chat, shown as a group chat
  if (group === 'group') out.push({ channel: 'group', label: 'Group chat', value: groupValue, url: groupUrl });
  return out;
}
