import { Box, Tooltip, Typography } from '@mui/material';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import ChatRoundedIcon from '@mui/icons-material/ChatRounded';
import DirectionsWalkRoundedIcon from '@mui/icons-material/DirectionsWalkRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import MailOutlineRoundedIcon from '@mui/icons-material/MailOutlineRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import SmsRoundedIcon from '@mui/icons-material/SmsRounded';
import { ChannelIcon } from '../pages/online-sale/inbox/ChannelAvatar';
import type { Channel } from '../utils/inbox';

/**
 * Where a customer or an agency came from, or what a call or a text was made on, as an icon
 * (2026-12-10: "add the lead source, social media icon"). The social channels use the Unified
 * Inbox's own icons and colours, so Facebook looks the same on every page.
 *
 * The keys are what the server sends: `contactSource` / `platformKey` in
 * api/src/manager-report/manager-report.rules.ts, and a customer's `onlineChannel` / `leadType`.
 * A key this list does not know still shows, as a chat bubble with its own words; nothing at all
 * reads "Not recorded".
 */
const SOCIAL: Record<string, { channel: Channel; label: string }> = {
  facebook: { channel: 'facebook', label: 'Facebook' },
  messenger: { channel: 'facebook', label: 'Messenger' },
  instagram: { channel: 'instagram', label: 'Instagram' },
  line: { channel: 'line', label: 'LINE' },
  line_official: { channel: 'line', label: 'LINE Official' },
  whatsapp: { channel: 'whatsapp', label: 'WhatsApp' },
  tiktok: { channel: 'tiktok', label: 'TikTok' },
  telegram: { channel: 'telegram', label: 'Telegram' },
  // a customer from respond.io's WeChat keeps the channel's name as its onlineChannel (2026-12-15)
  wechat: { channel: 'wechat', label: 'WeChat' },
};
const OTHER: Record<string, { Icon: typeof PhoneRoundedIcon; label: string; color: string }> = {
  agency: { Icon: ApartmentRoundedIcon, label: 'Agency', color: '#2563eb' },
  walk_in: { Icon: DirectionsWalkRoundedIcon, label: 'Walk-in', color: '#16a34a' },
  walkin: { Icon: DirectionsWalkRoundedIcon, label: 'Walk-in', color: '#16a34a' },
  call: { Icon: PhoneRoundedIcon, label: 'Phone call', color: '#7c3aed' },
  direct_call: { Icon: PhoneRoundedIcon, label: 'Phone call', color: '#7c3aed' },
  mobile: { Icon: PhoneRoundedIcon, label: 'Mobile', color: '#7c3aed' },
  sms: { Icon: SmsRoundedIcon, label: 'SMS', color: '#0891b2' },
  online: { Icon: LanguageRoundedIcon, label: 'Online', color: '#db2777' },
  google_ads: { Icon: LanguageRoundedIcon, label: 'Google Ads (Website)', color: '#ca8a04' },
  website: { Icon: LanguageRoundedIcon, label: 'Website', color: '#ca8a04' },
  email: { Icon: MailOutlineRoundedIcon, label: 'Email', color: '#475569' },
};

/** The words for a source key, for a search box and a tooltip. Empty when nothing was recorded. */
export function leadSourceLabel(source: string | null | undefined): string {
  const k = (source ?? '').trim().toLowerCase();
  if (!k) return '';
  return SOCIAL[k]?.label ?? OTHER[k]?.label ?? k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export default function LeadSourceIcon({ source, size = 20, title, showLabel = false }: {
  source: string | null | undefined;
  size?: number;
  /** What the icon stands for here, e.g. "Called on". Said before the source in the tooltip. */
  title?: string;
  /** The words beside the icon, for a column that has room. */
  showLabel?: boolean;
}) {
  const k = (source ?? '').trim().toLowerCase();
  if (!k) return <Typography component="span" variant="body2" color="text.disabled">Not recorded</Typography>;
  const label = leadSourceLabel(k);
  const social = SOCIAL[k];
  const other = OTHER[k];
  const Icon = other?.Icon ?? ChatRoundedIcon;
  const icon = social
    ? <ChannelIcon channel={social.channel} size={size} />
    : <Icon sx={{ fontSize: size, color: other?.color ?? 'text.secondary' }} titleAccess={label} />;
  return (
    <Tooltip title={title ? `${title} ${label}` : label}>
      <Box component="span" aria-label={label} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, verticalAlign: 'middle' }}>
        {icon}
        {showLabel && <Typography component="span" variant="body2">{label}</Typography>}
      </Box>
    </Tooltip>
  );
}
