import { useEffect, useState } from 'react';
import { Alert, Box, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import { MakeTaskButton, MessageTaskChip, MessageTaskDialog } from './MessageTask';
import { toast } from './toast';
import type { MessageTask, TaskMessage } from '../utils/messageTask';

/**
 * Online Sale phase 1 (owner, 2026-11-27): the customer's WhatsApp conversation on the customer
 * page, read-only. Replying stays in the WhatsApp Inbox (and only within Meta's 24-hour window).
 */
interface Msg { id: string; direction: 'in' | 'out'; type: string; text: string | null; sentAt: string; status: string | null; task?: MessageTask | null }

export default function CustomerWhatsAppTab({ customerId, customerName }: { customerId: string; customerName?: string | null }) {
  const who = customerName || 'the customer';
  const [taskFrom, setTaskFrom] = useState<TaskMessage | null>(null);
  const [rows, setRows] = useState<Msg[] | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api.get<Msg[]>(`/customer-leads/${customerId}/whatsapp`).then((r) => setRows(r.data ?? [])).catch((e) => setError(errMsg(e)));
  };
  useEffect(() => { setRows(null); load(); }, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <LoadError what="the WhatsApp conversation" error={error} onRetry={load} />;
  if (!rows) return <CircularProgress size={24} />;
  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2 }}>
        Messages with this customer on the company WhatsApp number. Replies are sent from the WhatsApp Inbox; any message can be made into a task here.
      </Alert>
      {!rows.length ? <EmptyState title="No WhatsApp messages" message="This customer has not written to the company WhatsApp number." /> : (
        <Stack spacing={1} sx={{ maxWidth: 720 }}>
          {rows.map((m) => (
            <Box key={m.id} sx={{ display: 'flex', justifyContent: m.direction === 'out' ? 'flex-end' : 'flex-start' }}>
              <Paper variant="outlined" sx={{ p: 1.25, maxWidth: '80%', bgcolor: m.direction === 'out' ? 'action.selected' : 'background.paper' }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text ?? `[${m.type}]`}</Typography>
                <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
                  <Typography variant="caption">
                    {m.direction === 'out' ? 'Sent' : 'Received'} {formatDateTime(m.sentAt)}{m.status ? ` · ${m.status}` : ''}
                  </Typography>
                  {m.task ? <MessageTaskChip task={m.task} /> : (
                    <MakeTaskButton from={m.direction === 'out' ? 'us' : who} onClick={() => setTaskFrom({
                      postTo: `/customer-leads/${customerId}/whatsapp/${m.id}/task`, text: m.text ?? `[${m.type}]`,
                      from: m.direction === 'out' ? `us to ${who}` : `${who} (WhatsApp)`, at: formatDateTime(m.sentAt), customerLeadId: customerId,
                    })} />
                  )}
                </Stack>
              </Paper>
            </Box>
          ))}
        </Stack>
      )}
      <MessageTaskDialog message={taskFrom} onClose={() => { setTaskFrom(null); load(); }} onSaved={() => toast.success('Task added')} />
    </Box>
  );
}
