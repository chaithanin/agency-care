import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, Link, List, ListItemButton, ListItemText, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import LoadError from '../components/LoadError';
import { MakeTaskButton, MessageTaskChip, MessageTaskDialog } from '../components/MessageTask';
import { toast } from '../components/toast';
import type { MessageTask, TaskMessage } from '../utils/messageTask';
import { formatDateTime } from '../utils/format';

/**
 * Marketing Center → WhatsApp Inbox (2026-11-26, Meta Ads Management Center phase 2).
 *
 * Messages to the WhatsApp number enabled on Settings → Meta. A new sender is an unassigned Online
 * Lead; a known phone joins its customer. Replies are allowed only within WhatsApp's 24 hours, and
 * only once the server switch is on — it stays off until the owner has chosen the number.
 */
interface Conversation {
  waId: string; customer: { id: string; name: string | null; assigned: boolean } | null;
  lastAt: string; lastText: string | null; lastDirection: string; canReply: boolean; messages: number;
}
interface Thread {
  waId: string; repliesEnabled: boolean; canReply: boolean;
  messages: { id: string; direction: string; type: string; text: string | null; sentAt: string; status: string | null; task?: MessageTask | null }[];
}

export default function WhatsAppInboxPage() {
  const [list, setList] = useState<{ repliesEnabled: boolean; conversations: Conversation[] } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [taskFrom, setTaskFrom] = useState<TaskMessage | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<{ repliesEnabled: boolean; conversations: Conversation[] }>('/integrations/meta/whatsapp')
      .then((r) => setList(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  const loadThread = useCallback((waId: string) => {
    api.get<Thread>(`/integrations/meta/whatsapp/${waId}`).then((r) => setThread(r.data)).catch((e) => toast.error(errMsg(e)));
  }, []);
  useEffect(() => { setThread(null); if (open) loadThread(open); }, [open, loadThread]);

  const send = async () => {
    if (!open || !text.trim()) return;
    setSending(true);
    try {
      await api.post(`/integrations/meta/whatsapp/${open}/reply`, { text });
      setText('');
      loadThread(open);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setSending(false); }
  };

  const current = list?.conversations.find((c) => c.waId === open) ?? null;
  const who = current?.customer?.name ?? `+${open}`;
  const replyBlock = !thread ? null
    : !thread.repliesEnabled ? 'Replies are switched off until the WhatsApp number is chosen.'
      : !thread.canReply ? 'More than 24 hours since their last message. WhatsApp allows only an approved template now.'
        : null;

  return (
    <Box>
      <Typography variant="h5" fontWeight={700}>WhatsApp Inbox</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Messages to the number enabled on <Link component={RouterLink} to="/settings/integrations/meta">Settings → Meta</Link>.
        A new sender becomes an unassigned Online Lead; a known phone joins its customer.
      </Typography>
      {error && <LoadError what="the WhatsApp inbox" error={error} onRetry={load} />}
      {!list && !error && <CircularProgress size={24} />}
      {list && !list.conversations.length && (
        <Alert severity="info">No messages yet. They arrive once a WhatsApp number is enabled on Settings → Meta and Meta’s webhook is set up.</Alert>
      )}
      {list && !!list.conversations.length && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}>
            <Paper variant="outlined">
              <List dense disablePadding>
                {list.conversations.map((c) => (
                  <ListItemButton key={c.waId} selected={c.waId === open} onClick={() => setOpen(c.waId)}>
                    <ListItemText
                      primary={<Stack direction="row" gap={1} alignItems="center"><span>{c.customer?.name ?? `+${c.waId}`}</span>{!c.customer?.assigned && <Chip size="small" label="unassigned" variant="outlined" />}</Stack>}
                      secondary={`${c.lastDirection === 'out' ? 'You: ' : ''}${c.lastText ?? ''} · ${formatDateTime(c.lastAt)}`}
                      secondaryTypographyProps={{ noWrap: true }}
                    />
                  </ListItemButton>
                ))}
              </List>
            </Paper>
          </Grid>
          <Grid item xs={12} md={8} sx={{ minWidth: 0 }}>
            {!open && <Typography variant="body2" color="text.secondary">Choose a conversation.</Typography>}
            {open && (
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
                  <Typography fontWeight={700}>{current?.customer?.name ?? `+${open}`}</Typography>
                  <Typography variant="caption" color="text.secondary">+{open}</Typography>
                  {current?.customer && <Link component={RouterLink} to={`/customers/${current.customer.id}`} variant="body2">Open customer</Link>}
                </Stack>
                {!thread && <CircularProgress size={20} />}
                <Stack spacing={1} sx={{ maxHeight: 420, overflowY: 'auto', mb: 2 }}>
                  {thread?.messages.map((m) => (
                    <Box key={m.id} sx={{ alignSelf: m.direction === 'out' ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
                      <Box sx={{ px: 1.5, py: 1, borderRadius: 2, bgcolor: m.direction === 'out' ? 'primary.main' : 'action.hover', color: m.direction === 'out' ? 'primary.contrastText' : 'text.primary', wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>
                        {m.text ?? `[${m.type}]`}
                      </Box>
                      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
                        <Typography variant="caption">{formatDateTime(m.sentAt)}{m.direction === 'out' && m.status ? ` · ${m.status}` : ''}</Typography>
                        {m.task ? <MessageTaskChip task={m.task} /> : (
                          <MakeTaskButton from={m.direction === 'out' ? 'us' : who} onClick={() => setTaskFrom({
                            postTo: `/integrations/meta/whatsapp/messages/${m.id}/task`, text: m.text ?? `[${m.type}]`,
                            from: m.direction === 'out' ? `us to ${who}` : `${who} (WhatsApp)`, at: formatDateTime(m.sentAt), customerLeadId: current?.customer?.id,
                          })} />
                        )}
                      </Stack>
                    </Box>
                  ))}
                </Stack>
                {replyBlock ? <Alert severity="info">{replyBlock}</Alert> : (
                  <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                    <TextField size="small" fullWidth multiline maxRows={4} placeholder="Reply on WhatsApp" value={text} onChange={(e) => setText(e.target.value)} inputProps={{ maxLength: 4096 }} />
                    <Button variant="contained" disabled={sending || !text.trim()} onClick={send}>{sending ? 'Sending…' : 'Send'}</Button>
                  </Stack>
                )}
              </Paper>
            )}
          </Grid>
        </Grid>
      )}
      <MessageTaskDialog message={taskFrom} onClose={() => { setTaskFrom(null); if (open) loadThread(open); }} onSaved={() => toast.success('Task added')} />
    </Box>
  );
}
