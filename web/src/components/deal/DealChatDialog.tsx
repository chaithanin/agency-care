import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, Dialog, IconButton, ListItemIcon, ListItemText, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { api, errMsg } from '../../api/client';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import type { Setup } from '../../utils/inbox';
import { chatLine, chatName, firstChat, inboxChatLink, inboxSearchLink, leadChatsUrl, type LeadChats } from '../../utils/dealChat';
import ChatPane from '../../pages/online-sale/inbox/ChatPane';
import { ChannelIcon } from '../../pages/online-sale/inbox/ChannelAvatar';
import { useInboxRefresh } from '../../pages/online-sale/inbox/useInboxRefresh';

/**
 * The small chat window of a deal (owner, 2026-12-09, request 52: "a button that opens a small chat window
 * with the customer on their channel"). It is the Unified Inbox's own chat, with its own box to answer, so
 * a reply goes out exactly as it does from the Inbox; the Inbox's rules decide who may open it. With more
 * than one chat a picker sits on top; with none, the Inbox can be searched for the customer's number.
 */
export default function DealChatDialog({ leadId, name, initial, onClose }: {
  leadId: string; name: string;
  /** What the button read already: shown at once, and read again once the Inbox has caught up. */
  initial: LeadChats | null;
  onClose: () => void;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [list, setList] = useState<LeadChats | null>(initial);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState<Setup | null>(null);
  const [setupError, setSetupError] = useState('');
  const [chosen, setChosen] = useState<string | null>(initial ? firstChat(initial.chats) : null);
  const [tick, setTick] = useState(0);
  const asked = useRef(0);

  const load = useCallback(() => {
    const mine = ++asked.current; // a slow answer to an older question is dropped
    api.get<LeadChats>(leadChatsUrl(leadId))
      .then((r) => { if (mine === asked.current) { setList(r.data); setError(''); } })
      .catch((e) => { if (mine === asked.current) setError(errMsg(e)); });
  }, [leadId]);
  // the Inbox's setup also brings in respond.io's newest chats: asked once for each opening, and the chats after it
  const loadSetup = useCallback(() => {
    setSetupError('');
    return api.get<Setup>('/online-sale/inbox/setup').then((r) => setSetup(r.data)).catch((e) => setSetupError(errMsg(e)));
  }, []);
  useEffect(() => { void loadSetup().finally(load); }, [loadSetup, load]);

  // a chat that went away (deleted, moved to another customer) gives its place to the next one
  useEffect(() => {
    if (list) setChosen((c) => (c && list.chats.some((x) => x.id === c) ? c : firstChat(list.chats)));
  }, [list]);

  const refresh = useCallback(() => { load(); setTick((t) => t + 1); }, [load]);
  useInboxRefresh(refresh);

  const chats = list?.chats ?? [];
  const open = chats.find((c) => c.id === chosen) ?? null;

  let body: JSX.Element;
  if (!list) {
    body = error
      ? <Box p={2}><LoadError what="the chats" error={error} onRetry={load} compact /></Box>
      : <Stack gap={1.5} p={2} aria-label="Loading the chats"><Skeleton variant="rounded" height={56} /><Skeleton variant="rounded" width="60%" height={44} /><Skeleton variant="rounded" width="45%" height={44} sx={{ ml: 'auto' }} /></Stack>;
  } else if (!chats.length) {
    body = (
      <Box sx={{ m: 'auto' }}>
        <EmptyState icon={<ForumOutlinedIcon />} title="No chat with this customer yet"
          message="Their chats on WhatsApp, Facebook, Instagram, LINE and respond.io appear here once the Inbox knows they are this customer's. Look for them in the Inbox by their number.">
          <Button variant="contained" startIcon={<OpenInNewRoundedIcon />} component="a" href={inboxSearchLink(list.customer)} target="_blank" rel="noopener">Open Inbox</Button>
        </EmptyState>
      </Box>
    );
  } else if (setupError) {
    body = <Box p={2}><LoadError what="the inbox" error={setupError} onRetry={() => void loadSetup()} compact /></Box>;
  } else if (!setup || !open) {
    body = <Stack gap={1.5} p={2} aria-label="Loading the chat"><Skeleton variant="rounded" height={56} /><Skeleton variant="rounded" width="60%" height={44} /></Stack>;
  } else {
    body = (
      <ChatPane key={open.id} id={open.id} messageId={null} setup={setup} tick={tick} compact
        onChanged={load} onLabelsChanged={() => void loadSetup()} onGone={() => { setChosen(null); load(); }} />
    );
  }

  return (
    <Dialog open onClose={onClose} fullScreen={phone} aria-labelledby="deal-chat-title"
      PaperProps={{ sx: { display: 'flex', flexDirection: 'column', overflow: 'hidden', ...(phone ? {} : { width: 460, maxWidth: 'calc(100% - 32px)', height: '70vh', minHeight: 440, m: 2 }) } }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ pl: 2, pr: 1, py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
        <ForumRoundedIcon color="primary" fontSize="small" />
        <Typography id="deal-chat-title" component="h2" fontWeight={800} noWrap sx={{ flex: 1, minWidth: 0 }}>Chat with {list?.customer.name || name}</Typography>
        {open && (
          <Button size="small" endIcon={<OpenInNewRoundedIcon fontSize="small" />} component="a" href={inboxChatLink(open.id)} target="_blank" rel="noopener" sx={{ flexShrink: 0, textTransform: 'none' }}>
            Open in Inbox
          </Button>
        )}
        <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close"><CloseRoundedIcon /></IconButton></Tooltip>
      </Stack>
      {chats.length > 1 && (
        <Box sx={{ px: 1.5, py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
          <TextField select size="small" fullWidth label={`${chats.length} chats`} value={chosen ?? ''} onChange={(e) => setChosen(e.target.value)}
            SelectProps={{
              renderValue: () => (open ? (
                <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0 }}>
                  <ChannelIcon channel={open.channel} />
                  <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>{chatName(open)} · {chatLine(open)}</Typography>
                </Stack>
              ) : ''),
            }}>
            {chats.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                <ListItemIcon sx={{ minWidth: 32 }}><ChannelIcon channel={c.channel} size={20} /></ListItemIcon>
                <ListItemText primary={chatName(c)} secondary={chatLine(c)} primaryTypographyProps={{ noWrap: true }} />
              </MenuItem>
            ))}
          </TextField>
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{body}</Box>
    </Dialog>
  );
}
