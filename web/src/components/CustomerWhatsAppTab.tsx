import { useEffect, useState } from 'react';
import { Alert, Box, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import LoadError from './LoadError';
import EmptyState from './EmptyState';

/**
 * Online Sale phase 1 (owner, 2026-11-27): the customer's WhatsApp conversation on the customer
 * page, read-only. Replying stays in the WhatsApp Inbox (and only within Meta's 24-hour window).
 */
interface Msg { id: string; direction: 'in' | 'out'; type: string; text: string | null; sentAt: string; status: string | null }

export default function CustomerWhatsAppTab({ customerId }: { customerId: string }) {
  const [rows, setRows] = useState<Msg[] | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError(''); setRows(null);
    api.get<Msg[]>(`/customer-leads/${customerId}/whatsapp`).then((r) => setRows(r.data ?? [])).catch((e) => setError(errMsg(e)));
  };
  useEffect(load, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <LoadError what="the WhatsApp conversation" error={error} onRetry={load} />;
  if (!rows) return <CircularProgress size={24} />;
  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2 }}>
        Messages with this customer on the company WhatsApp number, read-only. Replies are sent from the WhatsApp Inbox.
      </Alert>
      {!rows.length ? <EmptyState title="No WhatsApp messages" message="This customer has not written to the company WhatsApp number." /> : (
        <Stack spacing={1} sx={{ maxWidth: 720 }}>
          {rows.map((m) => (
            <Box key={m.id} sx={{ display: 'flex', justifyContent: m.direction === 'out' ? 'flex-end' : 'flex-start' }}>
              <Paper variant="outlined" sx={{ p: 1.25, maxWidth: '80%', bgcolor: m.direction === 'out' ? 'action.selected' : 'background.paper' }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text ?? `[${m.type}]`}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {m.direction === 'out' ? 'Sent' : 'Received'} {formatDateTime(m.sentAt)}{m.status ? ` · ${m.status}` : ''}
                </Typography>
              </Paper>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
