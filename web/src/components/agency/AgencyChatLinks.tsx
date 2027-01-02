import { Box, IconButton, SvgIcon, Tooltip, Typography, type SvgIconProps } from '@mui/material';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import { ChannelIcon } from '../../pages/online-sale/inbox/ChannelAvatar';
import { agencyChats, type AgencyChat, type AgencyChatFields } from '../../utils/agencyChat';
import { toast } from '../toast';
import { useCanExport } from '../../auth/exportAccess';

/** WeChat's colour, as the Employees page shows WeChat Work. */
const WECHAT_GREEN = '#07C160';

/** WeChat's two speech bubbles. MUI has no WeChat icon; the other channels use the Unified Inbox's. */
export function WeChatIcon(props: SvgIconProps) {
  return (
    <SvgIcon {...props} viewBox="0 0 24 24">
      <path fillRule="evenodd" d="M9.5 2.8C5.36 2.8 2 5.58 2 9c0 1.97 1.1 3.72 2.83 4.86L4.2 16l2.5-1.3c.88.25 1.82.38 2.8.38l.79-.03a5.6 5.6 0 0 1-.19-1.55c0-3.37 3.2-6.1 7.15-6.1.26 0 .52.01.77.04C17.3 4.75 13.76 2.8 9.5 2.8zM7 6.65a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9zm5 0a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9z" />
      <path fillRule="evenodd" d="M17.25 8.6c-3.45 0-6.25 2.3-6.25 5.15s2.8 5.15 6.25 5.15c.74 0 1.45-.1 2.1-.3l2.05 1.1-.5-1.75C22.2 17 23 15.6 23 14.05 23 11.2 20.2 8.6 17.25 8.6zm-2.05 3.5a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6zm4.1 0a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z" />
    </SvgIcon>
  );
}

function ChatLogo({ chat, size }: { chat: AgencyChat; size: number }) {
  if (chat.channel === 'line' || chat.channel === 'whatsapp') return <ChannelIcon channel={chat.channel} size={size} />;
  if (chat.channel === 'wechat') return <WeChatIcon sx={{ fontSize: size, color: WECHAT_GREEN }} titleAccess="WeChat" />;
  return <ForumRoundedIcon sx={{ fontSize: size, color: 'text.secondary' }} titleAccess="Group chat" />;
}

/** Something that is not a link (a WeChat id): copied, so it can be pasted into the app. */
function copy(chat: AgencyChat) {
  if (!navigator.clipboard) { toast.info(`${chat.label}: ${chat.value}`); return; }
  navigator.clipboard.writeText(chat.value)
    .then(() => toast.success(`${chat.label} "${chat.value}" copied - paste it in the app to start the chat`))
    .catch(() => toast.info(`${chat.label}: ${chat.value}`));
}

/**
 * An agency's chat channels as their logos, each opening the chat (owner, 2026-12-15, Activity
 * Plan). Which channels, and where each goes: utils/agencyChat.ts. A dash when it has none.
 */
export default function AgencyChatLinks({ agency, size = 20 }: { agency: AgencyChatFields | null | undefined; size?: number }) {
  const chats = agencyChats(agency);
  // Copying the id is taking data out: only an export account gets the copy button; everyone else
  // still sees the logo, and the id in its tooltip.
  const canExport = useCanExport();
  if (!chats.length) return <Typography variant="caption" color="text.disabled">—</Typography>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25 }} onClick={(e) => e.stopPropagation()}>
      {chats.map((c) => (
        <Tooltip key={`${c.channel}:${c.label}`} title={c.url || !canExport ? `${c.label}: ${c.value}` : `${c.label}: ${c.value} - click to copy`}>
          {c.url ? (
            <IconButton size="small" aria-label={`Open ${c.label}`} component="a" href={c.url} target="_blank" rel="noopener noreferrer" sx={{ p: 0.4 }}>
              <ChatLogo chat={c} size={size} />
            </IconButton>
          ) : canExport ? (
            <IconButton size="small" aria-label={`Copy ${c.label}`} onClick={() => copy(c)} sx={{ p: 0.4 }}>
              <ChatLogo chat={c} size={size} />
            </IconButton>
          ) : (
            <Box component="span" aria-label={`${c.label}: ${c.value}`} sx={{ p: 0.4, display: 'inline-flex' }}>
              <ChatLogo chat={c} size={size} />
            </Box>
          )}
        </Tooltip>
      ))}
    </Box>
  );
}
