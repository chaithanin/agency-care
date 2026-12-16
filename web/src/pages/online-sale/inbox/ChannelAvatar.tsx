import { Avatar, Badge } from '@mui/material';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import FacebookRoundedIcon from '@mui/icons-material/FacebookRounded';
import InstagramIcon from '@mui/icons-material/Instagram';
import ChatBubbleRoundedIcon from '@mui/icons-material/ChatBubbleRounded';
import MailOutlineRoundedIcon from '@mui/icons-material/MailOutlineRounded';
import MusicNoteRoundedIcon from '@mui/icons-material/MusicNoteRounded';
import TelegramIcon from '@mui/icons-material/Telegram';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import { initialsOf } from '../../../components/PersonChip';
import { CHANNEL_NAME, type Channel } from '../../../utils/inbox';

/**
 * Each channel's own colour, only on its icon: it says where a chat is from, nothing else does. WeChat
 * (2026-12-15) has no icon of its own in the set; its two speech bubbles in its green stand for it.
 */
const COLOUR: Record<Channel, string> = {
  whatsapp: '#128C4A', facebook: '#1877F2', instagram: '#C13584', line: '#05A647', tiktok: '#EE1D52', telegram: '#1E88C9', wechat: '#07A852', webchat: '#4F46E5', other: '#6B7280', email: '#475569',
};
const ICON = {
  whatsapp: WhatsAppIcon, facebook: FacebookRoundedIcon, instagram: InstagramIcon, line: ChatBubbleRoundedIcon, tiktok: MusicNoteRoundedIcon, telegram: TelegramIcon, wechat: ForumRoundedIcon,
  webchat: LanguageRoundedIcon, other: ChatBubbleRoundedIcon, email: MailOutlineRoundedIcon,
} as const;

export function ChannelIcon({ channel, size = 18 }: { channel: Channel; size?: number }) {
  const Icon = ICON[channel] ?? ChatBubbleRoundedIcon;
  return <Icon sx={{ fontSize: size, color: COLOUR[channel] }} titleAccess={CHANNEL_NAME[channel]} />;
}

/** The person, with the channel they write on. Their picture is the channel's; without it, initials. */
export default function ChannelAvatar({ name, channel, pictureUrl, size = 40 }: { name: string; channel: Channel; pictureUrl?: string | null; size?: number }) {
  const Icon = ICON[channel] ?? ChatBubbleRoundedIcon;
  return (
    <Badge overlap="circular" anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      badgeContent={(
        <Avatar sx={{ width: 18, height: 18, bgcolor: COLOUR[channel], border: '2px solid', borderColor: 'background.paper' }}>
          <Icon sx={{ fontSize: 11, color: '#fff' }} titleAccess={CHANNEL_NAME[channel]} />
        </Avatar>
      )}>
      <Avatar src={pictureUrl ?? undefined} alt="" imgProps={{ referrerPolicy: 'no-referrer' }} sx={{ width: size, height: size, fontSize: size * 0.36, fontWeight: 700 }}>
        {initialsOf(name.replace(/^\+/, ''))}
      </Avatar>
    </Badge>
  );
}
