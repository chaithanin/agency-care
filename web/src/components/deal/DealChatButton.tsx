import { useEffect, useState } from 'react';
import { Box, Button, Tooltip } from '@mui/material';
import ChatBubbleOutlineRoundedIcon from '@mui/icons-material/ChatBubbleOutlineRounded';
import { api } from '../../api/client';
import { CHANNEL_NAME } from '../../utils/inbox';
import { buttonChannels, leadChatsUrl, type LeadChats } from '../../utils/dealChat';
import { ChannelIcon } from '../../pages/online-sale/inbox/ChannelAvatar';
import DealChatDialog from './DealChatDialog';

/**
 * Chat, beside the customer's name in the deal window (owner, 2026-12-09, request 52), with the logos of
 * the channels they write on. The deal window shows it only to people who use the Unified Inbox; a
 * customer the server will not show (not in their sight) gets no button at all.
 */
export default function DealChatButton({ leadId, name }: { leadId: string; name: string }) {
  const [list, setList] = useState<LeadChats | null>(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setList(null);
    setHidden(false);
    api.get<LeadChats>(leadChatsUrl(leadId))
      .then((r) => { if (live) setList(r.data); })
      // refused or not theirs: no button. Anything else (a slow network): the button, and the window says what went wrong
      .catch((e) => { if (live && [403, 404].includes(e?.response?.status)) setHidden(true); });
    return () => { live = false; };
  }, [leadId]);

  if (hidden) return null;
  const channels = buttonChannels(list?.chats ?? []);
  const title = !list ? 'Chat with the customer'
    : channels.length ? `Chat with the customer on ${channels.map((c) => CHANNEL_NAME[c]).join(', ')}` : 'No chat with this customer yet';

  return (
    <>
      <Tooltip title={title}>
        <Button size="small" variant="outlined" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={title}
          startIcon={channels.length
            ? <Box component="span" sx={{ display: 'inline-flex', gap: 0.25 }} aria-hidden>{channels.map((c) => <ChannelIcon key={c} channel={c} size={16} />)}</Box>
            : <ChatBubbleOutlineRoundedIcon fontSize="small" />}
          sx={{ textTransform: 'none', fontWeight: 700, py: 0.25, minWidth: 0 }}>
          Chat
        </Button>
      </Tooltip>
      {open && <DealChatDialog leadId={leadId} name={name} initial={list} onClose={() => setOpen(false)} />}
    </>
  );
}
